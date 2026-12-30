import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const script = fileURLToPath(new URL('ci-scope.sh', import.meta.url))
const { jobs } = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'))
const apps = jobs.changes.steps.find((step) => step.id === 'apps')

// Use real Git diffs, including the old path of a rename. Keep the fixture independent
// of the caller's repository, Git hooks, signing settings and Actions credentials.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ci-scope-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'repo')
  mkdirSync(cwd)
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_OUTPUT: join(root, 'outputs'),
    GITHUB_STEP_SUMMARY: join(root, 'summary'),
  }
  const git = (...args) => execFileSync('git', args, { cwd, env })
  const message = join(root, 'commit-message')
  writeFileSync(message, 'fixture\n')
  git('init', '-q')
  git('config', 'user.name', 'CI')
  git('config', 'user.email', 'ci@example.invalid')
  function commit(...files) {
    for (const path of files) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), 'fixture\n')
    }
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-F', message)
  }
  function run(args, extra) {
    writeFileSync(env.GITHUB_OUTPUT, '')
    execFileSync('bash', args, { cwd, env: { ...env, ...extra } })
    const lines = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n')
    return Object.fromEntries(lines.map((line) => line.split('=')))
  }
  return {
    commit,
    git,
    scope: (event = 'pull_request') => run([script], { GITHUB_EVENT_NAME: event }),
    gates: (scope) => run(['-c', apps.run], { AFFECTED: scope.affected ?? '', QA_ONLY: scope.qa_only ?? '' }),
  }
}

test('QA-only pull requests run the catalog without starting any app jobs', (t) => {
  const { commit, scope, gates } = fixture(t)
  commit()
  commit('scripts/qa/cli.mjs', '.atlas/modules/orders/flows/view.yaml')
  const result = scope()
  assert.equal(result.qa_only, 'true')
  assert.equal(apps.env.QA_ONLY, '${{ steps.scope.outputs.qa_only }}')
  const flags = gates(result)
  assert.equal(flags.journeys, 'true')
  for (const name of [
    'api',
    'web',
    'mobile',
    'docs',
    'lint_rest',
    'test_rest',
    'build_rest',
    'selfhost',
    'chart',
  ])
    assert.equal(flags[name], 'false', name)
})

test('a change under either QA root qualifies, including a deletion', (t) => {
  const { commit, git, scope } = fixture(t)
  commit('.atlas/prior.yaml')
  git('rm', '.atlas/prior.yaml')
  commit()
  assert.equal(scope().qa_only, 'true')
  commit('scripts/qa/new test.test.mjs')
  assert.equal(scope().qa_only, 'true')
})

test('pushes, the merge queue, manual runs and missing or empty diffs cannot opt into QA-only CI', (t) => {
  const { commit, scope } = fixture(t)
  commit()
  assert.deepEqual(scope(), { affected: '' })
  commit()
  assert.deepEqual(scope(), { affected: '' })
  commit('scripts/qa/task.mjs')
  for (const event of ['push', 'merge_group', 'workflow_dispatch']) assert.deepEqual(scope(event), { affected: '' })
})

test('moving deployment files into QA tooling keeps all original checks', (t) => {
  const { commit, git, scope, gates } = fixture(t)
  commit('apps/api/deploy/selfhost/install.sh', 'charts/app/values.yaml')
  git('rm', 'apps/api/deploy/selfhost/install.sh', 'charts/app/values.yaml')
  commit('scripts/qa/install.sh', 'scripts/qa/values.yaml')
  assert.deepEqual(scope(), { affected: '' })
  const flags = gates(scope())
  for (const name of ['api', 'selfhost', 'chart', 'journeys']) assert.equal(flags[name], 'true', name)
})

test('app changes keep affected scope and mixed or unknown tooling changes keep full scope', (t) => {
  const { commit, scope } = fixture(t)
  commit()
  commit('apps/web/ui.tsx', 'packages/shared/index.ts')
  assert.deepEqual(scope(), { affected: '--affected' })
  for (const other of [
    'apps/api/index.ts',
    'package.json',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    'scripts/qa-other/tool.mjs',
    '.atlas-old/tool.mjs',
    'unknown\n.atlas/file',
  ]) {
    commit('scripts/qa/' + other, other)
    assert.deepEqual(scope(), { affected: '' }, other)
  }
})

test('classifier changes themselves run the catalog tests and workspace checks', (t) => {
  const { commit, scope, gates } = fixture(t)
  commit()
  commit('.github/scripts/ci-scope.sh')
  const flags = gates(scope())
  for (const name of ['journeys', 'api', 'web', 'mobile', 'docs']) assert.equal(flags[name], 'true', name)
})
