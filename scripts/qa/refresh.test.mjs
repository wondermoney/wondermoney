import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dueProfiles, recorder, shareRun, shards, stacks, tasksFor } from './refresh.mjs'

const review = {
  differences: 2,
  rows: [
    {
      captures: [
        { journey: 'plan', profile: 'desktop', screen: 'budgets', missing: [] },
        { journey: 'plan', profile: 'phone', screen: 'budgets', missing: ['Create budget'] },
      ],
    },
  ],
}

test('repair a missing landmark on just the affected profile, including on an otherwise current build', () => {
  const status = { captured: 2, outdated: [], uncommitted: [], missing: ['ledger/desktop'] }
  const calls = []
  const due = dueProfiles((...args) => {
    calls.push(args)
    return args[0] === 'baseline' ? status : review
  })
  assert.deepEqual(due, new Set(['ledger/desktop', 'plan/phone']))
  assert.deepEqual(calls[1], ['compare', '--shared', '--profile', 'desktop,phone'])
})

test('the first publication does not compare an empty baseline', () => {
  const due = dueProfiles((cmd) => {
    assert.equal(cmd, 'baseline')
    return { captured: 0, outdated: [], uncommitted: [], missing: ['plan/desktop'] }
  })
  assert.deepEqual(due, new Set(['plan/desktop']))
})

test('keep the prior captures when a required control is absent and allow ordinary differences', () => {
  const calls = []
  const run = (...args) => {
    calls.push(args)
    return review
  }
  assert.throws(() => shareRun('broken', run), /plan\/phone.*budgets.*Create budget/)
  assert.deepEqual(calls, [['compare', '--run', 'broken']])
  shareRun('good', (...args) => {
    calls.push(args)
    return { differences: 2, rows: [{ captures: [review.rows[0].captures[0]] }] }
  })
  assert.deepEqual(calls.slice(1), [
    ['compare', '--run', 'good'],
    ['baseline', '--run', 'good'],
  ])
})

const journey = (id, ...targets) => ({
  id,
  screens: ['start', 'end'],
  targets: targets.map(([profile, fixture]) => ({ profile, fixture })),
})

test('groups the due profiles of a journey by fixture', () => {
  const journeys = [
    journey('plan', ['desktop', 'owner'], ['phone', 'owner']),
    journey('first-run', ['desktop', 'startdesk'], ['phone', 'startphone']),
    journey('debt', ['desktop', 'owner'], ['phone', 'owner']),
  ]
  assert.deepEqual(tasksFor(journeys, new Set(['plan/phone', 'first-run/desktop'])), [
    { fixture: 'owner', journeys: ['plan'], profiles: ['phone'], shots: 2 },
    { fixture: 'startdesk', journeys: ['first-run'], profiles: ['desktop'], shots: 2 },
  ])
  assert.deepEqual(
    tasksFor(journeys).map((t) => [t.fixture, t.journeys[0], t.profiles.length]),
    [
      ['owner', 'debt', 2],
      ['owner', 'plan', 2],
      ['startdesk', 'first-run', 1],
      ['startphone', 'first-run', 1],
    ],
  )
})

test('splits by expected time, keeps small updates on one runner and never drops a task', () => {
  const task = (fixture, shots) => ({ fixture, journeys: ['any'], profiles: ['desktop'], shots })
  const same = Array.from({ length: 40 }, () => task('owner', 4))
  assert.deepEqual(shards([], 4), [])
  assert.equal(shards(same.slice(0, 5), 4).length, 1)
  assert.equal(shards(same.slice(0, 25), 4).length, 2)
  assert.deepEqual(
    shards(same, 4, 0).map((s) => s.length),
    [10, 10, 10, 10],
  )
  // Separate stacks and long journeys take more time, so their part holds fewer tasks.
  const mixed = [
    ...Array.from({ length: 20 }, (_, i) => task('own-' + i, 10)),
    ...Array.from({ length: 20 }, () => task('owner', 2)),
  ]
  const [first, second] = shards(mixed, 2)
  assert.deepEqual([...first, ...second], mixed)
  assert(first.length < second.length)
})

test('starts a new stack for each fixture and before one serves too many journeys', () => {
  const tasks = ['blank', 'owner', 'owner', 'owner', 'owner', 'owner', 'spend'].map((fixture, i) => ({
    fixture,
    i,
  }))
  const groups = stacks(tasks, 2)
  assert.deepEqual(
    groups.map((g) => g.map((t) => t.i)),
    [[0], [1, 2], [3, 4], [5], [6]],
  )
  assert.deepEqual(stacks([]), [])
})

test('runs a journey right after the one it continues from', () => {
  const pair = [
    journey('add', ['desktop', 'wizard']),
    { ...journey('pay', ['desktop', 'wizard']), precondition: 'After add on this profile. Saves a payment.' },
  ]
  const both = [{ fixture: 'wizard', journeys: ['add', 'pay'], profiles: ['desktop'], shots: 4 }]
  assert.deepEqual(tasksFor(pair), both)
  // The first one has to run again even if only the second is outdated.
  assert.deepEqual(tasksFor(pair, new Set(['pay/desktop'])), both)
  assert.deepEqual(tasksFor(pair, new Set(['add/desktop'])), [
    { fixture: 'wizard', journeys: ['add'], profiles: ['desktop'], shots: 2 },
  ])
})

test('records which profile failed, and lets a second try replace the first', () => {
  const both = ['desktop', 'phone']
  const atlas = (profile) =>
    Error(
      '{"runDir":"/home/x/trazo/' +
        profile +
        '/runs/1","error":"Landed on the wrong screen: \\"Plan\\" is missing."}',
    )
  const error = 'Landed on the wrong screen: "Plan" is missing'
  const record = recorder()
  record.pass()
  record.setupPassed()
  record.failed('plan', both, atlas('phone'))
  record.passed('debt', both)
  record.setupFailed('blank')
  record.setupPassed()
  assert.deepEqual(record.results(), [
    { journey: 'setup', profile: 'web', ok: false, error: 'blank stack did not start' },
    { journey: 'plan', profile: 'phone', ok: false, error },
    { journey: 'debt', profile: 'desktop', ok: true },
    { journey: 'debt', profile: 'phone', ok: true },
  ])
  record.pass()
  record.setupPassed()
  record.passed('plan', both)
  assert(record.results().every(({ ok }) => ok))
})

test('records the controls a capture misses', () => {
  const record = recorder()
  record.pass()
  assert.throws(
    () => shareRun('broken', () => review),
    (error) => {
      record.failed('plan', ['desktop', 'phone'], error)
      return true
    },
  )
  assert.deepEqual(record.results(), [
    { journey: 'plan', profile: 'phone', ok: false, error: 'missing on budgets: Create budget' },
  ])
})
