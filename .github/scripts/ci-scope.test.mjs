import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const script = fileURLToPath(new URL('ci-scope.mjs', import.meta.url))
const root = fileURLToPath(new URL('../../', import.meta.url))
const { jobs } = parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'))
const REPOSITORY = 'wondermoney/wondermoney'
const FLAGS = ['api', 'api_unit', 'api_db', 'api_extras', 'web', 'mobile', 'docs', 'lint_rest', 'test_rest', 'build_rest', 'selfhost', 'chart', 'journeys']

// A real Git repository with this workspace's manifests, so the packages and their dependencies
// are the current ones. It is independent of the caller's Git settings and Actions credentials,
// and its `gh` prints the CI runs a test names.
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'ci-scope-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'repo')
  const bin = join(home, 'bin')
  mkdirSync(cwd)
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n[ -n "$RUNS" ] || exit 1\nprintf "%s\\n" "$*" >> "$HOME/gh-calls"\nprintf "%s" "$RUNS"\n', { mode: 0o755 })
  const env = {
    PATH: bin + delimiter + process.env.PATH,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_REPOSITORY: REPOSITORY,
    HEAD_REPOSITORY: REPOSITORY,
    GITHUB_OUTPUT: join(home, 'outputs'),
    GITHUB_STEP_SUMMARY: join(home, 'summary'),
  }
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  function write(path, content = `${Math.random()}\n`) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), content)
  }
  function commit(...files) {
    for (const path of files) write(path)
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', 'fixture')
  }
  git('init', '-q', '-b', 'develop')
  git('config', 'user.name', 'CI')
  git('config', 'user.email', 'ci@example.invalid')
  for (const group of ['apps', 'packages'])
    for (const dir of readdirSync(join(root, group))) {
      const file = `${group}/${dir}/package.json`
      try {
        write(file, readFileSync(join(root, file)))
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error
      }
    }
  commit()
  return {
    cwd,
    commit,
    git,
    calls: () => readFileSync(join(home, 'gh-calls'), 'utf8'),
    scope(event = 'pull_request', extra = {}) {
      writeFileSync(env.GITHUB_OUTPUT, '')
      execFileSync(process.execPath, [script], { cwd, env: { ...env, GITHUB_EVENT_NAME: event, ...extra } })
      const lines = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n')
      return Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    },
  }
}

const on = (result) => FLAGS.filter((name) => result[name] === 'true')
const filtered = (value) => value.split(' ').filter(Boolean).map((filter) => filter.replace('--filter=@wondermoney/', ''))
const FULL = FLAGS.filter((name) => !['selfhost', 'chart'].includes(name))

test('documentation starts no workspace job, on a pull request or in the merge queue', (t) => {
  const { commit, scope } = fixture(t)
  commit('CONTRIBUTING.md', 'docs/french-terms.md', '.claude/skills/release/SKILL.md', 'docs/analytics/imports.sql', 'LICENSE')
  for (const event of ['pull_request', 'merge_group']) assert.deepEqual(on(scope(event)), [], event)
})

test('a docs site change checks the docs site and nothing of the API', (t) => {
  const { commit, scope } = fixture(t)
  commit('apps/docs/content/docs/en/index.mdx')
  for (const event of ['pull_request', 'merge_group']) {
    const result = scope(event)
    assert.deepEqual(on(result), ['docs', 'lint_rest', 'test_rest', 'build_rest'], event)
    assert.deepEqual(filtered(result.filters), ['docs'])
  }
})

test('QA tooling runs the catalog job only, and does not widen an app change', (t) => {
  const { commit, git, scope } = fixture(t)
  commit('scripts/qa/new test.test.mjs', '.atlas/modules/orders/flows/view.yaml')
  assert.deepEqual(on(scope()), ['journeys'])
  git('rm', '-q', '.atlas/modules/orders/flows/view.yaml')
  commit()
  assert.deepEqual(on(scope()), ['journeys'])
  commit('.atlas/modules/orders/flows/view.yaml', 'apps/mobile/src/ui.tsx', 'docs/analytics/imports.sql')
  const result = scope()
  assert.deepEqual(on(result), ['mobile', 'lint_rest', 'journeys'])
  assert.deepEqual(filtered(result.filters), ['mobile'])
})

test('a library selects every package that depends on it', (t) => {
  const { commit, scope } = fixture(t)
  commit('packages/shared/lib/index.ts')
  assert.deepEqual(filtered(scope().filters), ['api', 'landing', 'mobile', 'shared', 'web'])
  commit('packages/react-email/src/templates/a.tsx')
  assert.deepEqual(filtered(scope().filters), ['api', 'react-email'])
  commit('packages/indexnow/index.ts')
  assert.deepEqual(filtered(scope().filters), ['docs', 'indexnow', 'landing'])
})

test('the database tests run in the merge queue, and on pull requests from forks', (t) => {
  const { commit, scope } = fixture(t)
  commit('apps/api/src/server.ts')
  assert.deepEqual(on(scope()), ['api', 'api_unit', 'api_extras', 'build_rest', 'journeys'])
  assert.equal(scope('merge_group').api_db, 'true')
  assert.equal(scope('pull_request', { HEAD_REPOSITORY: 'someone/wondermoney' }).api_db, 'true')
  assert.equal(scope('pull_request', { HEAD_REPOSITORY: '' }).api_db, 'true')
})

test('a new screen name alone runs no database tests, and still checks the API', (t) => {
  const { commit, git, scope } = fixture(t)
  const list = 'packages/shared/lib/analytics/feature-screens.ts'
  commit(list, 'apps/mobile/src/screen.tsx', 'docs/analytics-events.md')
  // Fails when the list moves, as the rule names its path.
  assert.match(readFileSync(join(root, list), 'utf8'), /export const featureScreens/)
  for (const [event, extra] of [['pull_request'], ['merge_group'], ['pull_request', { HEAD_REPOSITORY: 'someone/wondermoney' }]]) {
    const result = scope(event, extra)
    assert.deepEqual([result.api, result.api_unit, result.api_db], ['true', 'true', 'false'], event)
    assert.deepEqual(filtered(result.filters), ['api', 'landing', 'mobile', 'shared', 'web'])
  }
  // Any other path that reaches the API brings them back, whichever comes first.
  for (const other of ['apps/api/src/server.ts', 'packages/shared/lib/analytics/catalogue.ts', 'packages/shared/lib/zod.ts', 'pnpm-lock.yaml']) {
    commit(list, other)
    assert.equal(scope('merge_group').api_db, 'true', other)
  }
  git('mv', list, 'packages/shared/lib/analytics/screens.ts')
  commit()
  assert.equal(scope('merge_group').api_db, 'true')
  assert.equal(scope('schedule').api_db, 'true')
})

test('the oracles run whenever the API, packages/shared or the lockfile changes', (t) => {
  const { commit, scope } = fixture(t)
  for (const path of ['apps/api/src/utils/money.ts', 'packages/shared/lib/import/amount.ts', 'pnpm-lock.yaml']) {
    commit(path)
    for (const event of ['pull_request', 'merge_group']) assert.equal(scope(event).api, 'true', `${path} ${event}`)
  }
  const { run, ...step } = jobs.api.steps.find(({ name }) => name === 'Oracles')
  assert.deepEqual(step, { name: 'Oracles', if: "needs.changes.outputs.api == 'true'" })
  // An oracle file that no config includes would never run.
  const configs = { 'apps/api': ['src', /^pnpm run test:oracles/m], 'packages/shared': ['tests', /^pnpm --filter @wondermoney\/shared run test:oracles/m] }
  const files = execFileSync('git', ['ls-files', '*.oracle.ts'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
  for (const [dir, [folder, command]] of Object.entries(configs)) {
    assert.ok(files.some((file) => file.startsWith(`${dir}/${folder}/`)), dir)
    assert.ok(readFileSync(join(root, dir, 'vitest.oracle.config.ts'), 'utf8').includes(`include: ['${folder}/**/*.oracle.ts']`), dir)
    assert.match(run, command)
  }
  assert.deepEqual(files.filter((file) => !Object.entries(configs).some(([dir, [folder]]) => file.startsWith(`${dir}/${folder}/`))), [])
})

test('files that another package reads run that check', (t) => {
  const { commit, scope } = fixture(t)
  commit('docs/user-journeys.md')
  assert.deepEqual(on(scope()), ['api_unit'])
  commit('render.yaml', 'server.json', 'integrations/chatgpt-plugin/mcp.json')
  assert.deepEqual(on(scope()), ['api_extras'])
  commit('docs/analytics-events.md')
  let result = scope()
  assert.deepEqual(on(result), ['test_rest'])
  assert.deepEqual([result.filters, ...filtered(result.test_filters)], ['', 'shared'])
  commit('apps/web/app/settings/page.tsx')
  result = scope()
  assert.deepEqual(on(result), ['web', 'lint_rest', 'test_rest', 'journeys'])
  assert.deepEqual([filtered(result.filters), filtered(result.test_filters)], [['web'], ['docs', 'web']])
  commit('apps/api/src/database/seeders/CurrencySeeder.ts')
  result = scope()
  assert.deepEqual([result.api, result.mobile, ...filtered(result.filters)], ['true', 'true', 'api', 'mobile'])
})

test('Markdown that is content counts, a guide does not', (t) => {
  const { commit, scope } = fixture(t)
  commit('apps/landing/src/content/glossary/en/budget.md')
  assert.deepEqual(filtered(scope().filters), ['landing'])
  commit('apps/landing/AGENTS.md', 'apps/docs/content/docs/AGENTS.md', 'packages/shared/README.md', 'apps/landing/DESIGN.md')
  assert.equal(scope().filters, '')
  assert.equal(scope().lint_rest, 'false')
})

test('the image jobs follow their own files, moves included', (t) => {
  const { commit, git, scope } = fixture(t)
  commit('apps/api/deploy/selfhost/install.sh', 'charts/app/values.yaml')
  // The catalog job reads everything under apps/api/, Markdown included.
  assert.deepEqual(on(scope()), ['selfhost', 'chart', 'journeys'])
  git('rm', '-q', 'apps/api/deploy/selfhost/install.sh', 'charts/app/values.yaml')
  commit('scripts/qa/install.sh')
  assert.deepEqual(on(scope()), ['selfhost', 'chart', 'journeys'])
  commit('apps/api/deploy/selfhost/README.md', 'charts/app/README.md')
  assert.deepEqual(on(scope()), ['journeys'])
})

test('shared configuration and unknown paths are a full run', (t) => {
  const { commit, scope } = fixture(t)
  for (const path of [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'turbo.json',
    '.nvmrc',
    '.github/workflows/ci.yml',
    '.github/scripts/ci-scope.mjs',
    '.github/actions/setup-workspace/action.yml',
    'scripts/new-tool.mjs',
    'scripts/qa-other/tool.mjs',
    '.atlas-old/tool.mjs',
    'packages/new/index.ts',
    'unknown\n.atlas/file',
  ]) {
    commit('docs/note.md', path)
    const result = scope()
    assert.deepEqual([result.full, result.filters, on(result)], ['true', '', FULL], path)
  }
  commit('.github/workflows/release-pr.yml', '.github/scripts/leak-check.sh', '.github/dependabot.yml')
  assert.deepEqual(on(scope()), [])
})

test('a missing base, an empty diff and other events are a full run', (t) => {
  const { commit, scope } = fixture(t)
  assert.deepEqual(on(scope()), FULL)
  commit()
  assert.deepEqual(on(scope()), FULL)
  commit('docs/note.md')
  for (const event of ['schedule', 'workflow_dispatch', 'push']) assert.equal(scope(event).full, 'true', event)
  assert.deepEqual(on(scope('schedule')), FLAGS)
  assert.deepEqual(['schedule', 'workflow_dispatch', 'push', 'pull_request', 'merge_group'].map((event) => scope(event).deep), ['true', 'true', 'false', 'false', 'false'])
  assert.deepEqual(on(scope('workflow_dispatch', { RUN_CHART: 'true' })), [...FULL.slice(0, -1), 'chart', 'journeys'])
})

const run = (event, headBranch, conclusion = 'success') => ({ event, headBranch, conclusion, url: 'https://example.invalid/run' })
const runs = (...list) => JSON.stringify(list)

test('a develop push repeats nothing the merge queue passed on the same commit', (t) => {
  const { commit, git, calls, scope } = fixture(t)
  commit('apps/api/src/server.ts')
  const push = { GITHUB_REF: 'refs/heads/develop', GITHUB_SHA: git('rev-parse', 'HEAD') }
  assert.deepEqual(on(scope('push', { ...push, RUNS: runs(run('merge_group', 'gh-readonly-queue/develop/pr-1')) })), [])
  assert.match(calls(), new RegExp(`--commit ${push.GITHUB_SHA}`))
  for (const list of [[], [run('merge_group', 'q', 'failure')], [run('merge_group', 'q', '')], [run('pull_request', 'develop')]])
    assert.deepEqual(on(scope('push', { ...push, RUNS: runs(...list) })), FULL)
  // When the runs cannot be read, check.
  assert.deepEqual(on(scope('push', push)), FULL)
})

test('a release repeats nothing that passed on develop, if its tree is the same', (t) => {
  const { commit, git, calls, scope } = fixture(t)
  git('branch', 'main')
  commit('apps/api/src/server.ts')
  const develop = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  git('merge', '-q', '--no-ff', '-m', 'release', 'develop')
  const main = { GITHUB_REF: 'refs/heads/main', GITHUB_SHA: git('rev-parse', 'HEAD') }
  for (const passed of [run('merge_group', 'q'), run('push', 'develop'), run('schedule', 'develop')])
    assert.deepEqual(on(scope('push', { ...main, RUNS: runs(passed) })), [])
  assert.match(calls(), new RegExp(`--commit ${develop}`))
  for (const other of [run('pull_request', 'develop'), run('push', 'fix/other')]) assert.deepEqual(on(scope('push', { ...main, RUNS: runs(other) })), FULL)
  writeFileSync(join(git('rev-parse', '--show-toplevel'), 'extra.txt'), 'only on main\n')
  git('add', '-A')
  git('commit', '-q', '--amend', '--no-edit')
  assert.deepEqual(on(scope('push', { ...main, RUNS: runs(run('push', 'develop')) })), FULL)
})

test('ci.yml passes on every output and gates every job on one the script writes', (t) => {
  const { commit, scope } = fixture(t)
  commit('docs/note.md')
  const written = Object.keys(scope())
  assert.deepEqual(jobs.changes.outputs, Object.fromEntries(written.map((name) => [name, `\${{ steps.scope.outputs.${name} }}`])))
  const used = [...JSON.stringify(jobs).matchAll(/needs\.changes\.outputs\.(\w+)/g)].map(([, name]) => name)
  assert.deepEqual([...new Set(used)].sort(), written.sort())
})
