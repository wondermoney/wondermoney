import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'
import {
  advance,
  catalogKeys,
  decide,
  findIssue,
  readResults,
  render,
  shortError,
  stateArtifact,
} from './failure-issue.mjs'

const repo = 'owner/repo'
const suite = 'web'
const known = new Set(['plan/desktop', 'plan/phone', 'debt/desktop'])
const fail = (key, error = 'capture failed') => ({ ...split(key), ok: false, error })
const pass = (key) => ({ ...split(key), ok: true })
const split = (key) => ({ journey: key.split('/')[0], profile: key.split('/')[1] })

/** Plays runs against one pretend issue, as the workflow does. */
function play(runs) {
  let state
  let issue
  const log = []
  for (const [index, results] of runs.entries()) {
    const sure = state !== undefined
    state = advance(state, { suite, run: index + 1, results, known })
    const todo = decide({ issue, state, suite, repo, sure })
    log.push(Object.keys(todo).join('+'))
    if (todo.create) issue = { number: 1, state: 'open', body: todo.create.body }
    if (todo.body) issue.body = todo.body
    if (todo.close) issue = undefined
  }
  return { log, state, issue }
}

test('opens on the second failure in a row, edits quietly and closes once everything passes', () => {
  const { log } = play([
    [fail('plan/desktop'), pass('debt/desktop')],
    [fail('plan/desktop')],
    [fail('plan/desktop')],
    [fail('plan/desktop'), fail('debt/desktop')],
    [fail('plan/desktop'), fail('debt/desktop')],
    [pass('plan/desktop'), fail('debt/desktop')],
    [pass('debt/desktop')],
    [pass('debt/desktop')],
  ])
  assert.deepEqual(log, ['', 'create', 'body', 'body', 'body+comment', 'body+comment', 'comment+close', ''])
})

test('a journey that fails, passes and fails again is not reported', () => {
  const { log } = play([
    [fail('plan/phone')],
    [pass('plan/phone')],
    [fail('plan/phone')],
    [pass('plan/phone')],
  ])
  assert.deepEqual(log, ['', '', '', ''])
})

test('a run that did not capture a journey neither counts nor clears it', () => {
  const { log, state } = play([
    [fail('plan/desktop')],
    [],
    [pass('debt/desktop')],
    [fail('plan/desktop')],
    [],
  ])
  assert.deepEqual(log, ['', '', '', 'create', ''])
  assert.deepEqual(state.failures['plan/desktop'], { first: 1, last: 4, runs: 2, error: 'capture failed' })
})

test('running the same or an older run again does not count as another run', () => {
  const once = advance(undefined, { suite, run: 7, results: [fail('plan/desktop')], known })
  const again = advance(once, { suite, run: 7, results: [fail('plan/desktop')], known })
  assert.equal(again.failures['plan/desktop'].runs, 1)
  assert.deepEqual(advance(once, { suite, run: 6, results: [pass('plan/desktop')], known }), once)
  assert.deepEqual(advance(once, { suite, run: 7, results: [pass('plan/desktop')], known }).failures, {})
})

test('a run that fails without naming a journey counts against the setup', () => {
  const broken = (state, run, results = []) => advance(state, { suite, run, results, failed: true, known })
  const twice = broken(broken(undefined, 1), 2)
  assert.match(decide({ state: twice, suite, repo }).create.body, /\| setup \| web \|/)
  // A named failure means the setup worked.
  assert.deepEqual(Object.keys(broken(twice, 3, [fail('plan/desktop')]).failures), ['plan/desktop'])
  // One runner that cannot start its stack is enough.
  const mixed = [fail('setup/web', 'owner stack did not start'), pass('setup/web'), pass('plan/desktop')]
  assert.deepEqual(Object.keys(broken(undefined, 1, mixed).failures), ['setup/web'])
  assert.deepEqual(Object.keys(broken(undefined, 1, mixed.toReversed()).failures), ['setup/web'])
})

test('a missing Mac neither creates nor clears a setup incident and still counts Android results', () => {
  const native = { suite: 'native', known: new Set(['sign-in/android']) }
  const first = advance(undefined, {
    ...native,
    run: 1,
    results: [fail('setup/native'), fail('sign-in/android')],
  })
  const batch = { ...native, run: 2, results: [pass('sign-in/android')], batch: 'unassigned' }
  for (const failed of [false, true]) {
    const state = advance(first, { ...batch, failed })
    assert.deepEqual(state.failures, { 'setup/native': first.failures['setup/native'] })
    assert.deepEqual(advance(undefined, { ...batch, failed }).failures, {})
  }
})

test('forgets a journey the catalog no longer has, and never learns one it did not have', () => {
  const state = advance(undefined, {
    suite,
    run: 1,
    results: [fail('plan/desktop'), fail('made-up/web')],
    known,
  })
  assert.deepEqual(Object.keys(state.failures), ['plan/desktop'])
  const later = advance(state, { suite, run: 2, results: [], known: new Set() })
  assert.deepEqual(later.failures, {})
})

test('does not close the issue when nothing is known about earlier runs', () => {
  const issue = { body: render({ run: 1, failures: {} }, suite, repo) }
  const state = advance(undefined, { suite, run: 9, results: [pass('debt/desktop')], known })
  assert.deepEqual(decide({ issue, state, suite, repo, sure: false }), {})
  assert.equal(decide({ issue, state, suite, repo }).close, true)
})

test('only trusts its own open issue', () => {
  const body = render({ run: 1, failures: {} }, suite, repo)
  const own = {
    number: 5,
    state: 'open',
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body,
  }
  const others = [
    { ...own, user: { login: 'someone', type: 'User' } },
    { ...own, user: { login: 'github-actions[bot]', type: 'User' } },
    { ...own, state: 'closed' },
    { ...own, pull_request: {} },
    { ...own, body: 'Quoting ' + body },
    { ...own, body: null },
  ]
  assert.equal(findIssue(others, suite), undefined)
  assert.equal(findIssue([...others, own], suite), own)
  assert.equal(findIssue([own], 'native'), undefined)
})

test('only trusts a state that a develop run of this repository kept', () => {
  const run = { id: 1, head_branch: 'develop', head_repository_id: 1, repository_id: 1 }
  const fork = { id: 9, workflow_run: { ...run, head_repository_id: 2 } }
  const branch = { id: 8, workflow_run: { ...run, head_branch: 'other' } }
  const old = { id: 7, expired: true, workflow_run: run }
  assert.equal(stateArtifact([fork, branch, old]), undefined)
  assert.equal(stateArtifact([{ id: 2, workflow_run: run }, fork, { id: 3, workflow_run: run }]).id, 3)
})

test('takes only known wordings out of the error Atlas prints', () => {
  const wrapped = (error) =>
    JSON.stringify({
      error: 'Trazo run failed. ' + JSON.stringify({ runDir: '/home/someone/.atlas/runs', error }, null, 2),
    })
  for (const [error, short] of [
    [
      'Action 1, tap "See all": Timeout 15000ms exceeded.\n  <div>page content</div>',
      'Action 1, tap "See all": Timeout 15000ms exceeded',
    ],
    [
      'Landed on the wrong screen: "Continue" is missing.',
      'Landed on the wrong screen: "Continue" is missing',
    ],
    ['The screen did not change after this step; a tap may', 'The screen did not change after this step'],
    ['Action 2, type secret: Timeout 15000ms exceeded.', 'capture failed'],
    ['connect ECONNREFUSED 10.0.0.1', 'capture failed'],
  ])
    assert.equal(shortError(wrapped(error)), short)
})

test('puts no mention, link, path or markup in the issue', () => {
  const error = '`x` | @someone see https://evil.test/a <img> [a](b)\n/home/runner/work ' + 'y'.repeat(300)
  const state = [1, 2].reduce(
    (s, run) => advance(s, { suite, run, results: [fail('plan/desktop', error)], known }),
    undefined,
  )
  const row = decide({ state, suite, repo })
    .create.body.split('\n')
    .find((line) => line.startsWith('| plan'))
  const code = /\| `([^`|]*)` \|$/.exec(row)[1]
  assert.doesNotMatch(code, /[@<>[\]/\n]/)
  assert(code.length <= 140)
  assert.equal(row.match(/https:\/\//g).length, 2)
})

test('reads the results of every runner and the journeys of the real catalog', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-results-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(readResults(join(dir, 'none')), [])
  writeFileSync(join(dir, '0.json'), JSON.stringify([pass('plan/phone')]))
  writeFileSync(join(dir, '1.json'), JSON.stringify([fail('debt/desktop')]))
  assert.equal(readResults(dir).length, 2)

  const catalog = catalogKeys(readFileSync('.atlas/inventory/matrix.tsv', 'utf8'))
  for (const key of ['sign-in/ios', 'native-recovery/android', 'plan/desktop']) assert(catalog.has(key), key)
  for (const key of catalog) assert.match(key, /^(?!setup\/)[a-z0-9-]+\/(desktop|phone|ios|android)$/)
})

const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'))

test('only the reporting job can write issues, and it only runs for develop', () => {
  for (const [name, own] of [
    ['atlas-captures', 'web'],
    ['native-atlas', 'native'],
  ]) {
    const { permissions, jobs } = workflow(name)
    assert.equal(permissions.issues, undefined)
    const writers = Object.entries(jobs).filter(([, job]) => job.permissions?.issues)
    assert.deepEqual(
      writers.map(([id]) => id),
      ['failures'],
    )
    const [[, job]] = writers
    assert.equal(job.with.suite, own)
    assert.match(job.if, /!cancelled\(\)/)
    assert.match(job.if, /!contains\(needs\.\*\.result, 'cancelled'\)/)
    assert.match(job.if, /github\.repository == 'wondermoney\/wondermoney'/)
    assert.match(job.if, /github\.event_name != 'pull_request'/)
    assert.match(job.if, /github\.ref == 'refs\/heads\/develop'/)
  }
  const { permissions, jobs } = workflow('_failure-issue')
  assert.deepEqual(permissions, {})
  assert.deepEqual(jobs.report.permissions, { actions: 'read', contents: 'read', issues: 'write' })
  const checkout = jobs.report.steps.find((step) => step.uses?.startsWith('actions/checkout'))
  assert.equal(checkout.with.ref, undefined)
  assert.equal(checkout.with['persist-credentials'], false)
})
