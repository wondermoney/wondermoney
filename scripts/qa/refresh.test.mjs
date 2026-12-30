import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dueProfiles, shareRun, shards, stacks, tasksFor } from './refresh.mjs'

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
  targets: targets.map(([profile, fixture]) => ({ profile, fixture })),
})

test('groups the due profiles of a journey by fixture', () => {
  const journeys = [
    journey('plan', ['desktop', 'owner'], ['phone', 'owner']),
    journey('first-run', ['desktop', 'startdesk'], ['phone', 'startphone']),
    journey('debt', ['desktop', 'owner'], ['phone', 'owner']),
  ]
  assert.deepEqual(tasksFor(journeys, new Set(['plan/phone', 'first-run/desktop'])), [
    { fixture: 'owner', journeys: ['plan'], profiles: ['phone'] },
    { fixture: 'startdesk', journeys: ['first-run'], profiles: ['desktop'] },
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

test('uses more runners only for larger updates and never drops a task', () => {
  const tasks = Array.from({ length: 77 }, (_, i) => i)
  assert.deepEqual(shards([], 4), [])
  assert.deepEqual(shards(tasks.slice(0, 5), 4), [[0, 1, 2, 3, 4]])
  assert.equal(shards(tasks.slice(0, 9), 4).length, 2)
  const all = shards(tasks, 4)
  assert.equal(all.length, 4)
  assert.deepEqual(all.flat(), tasks)
  assert(Math.max(...all.map((s) => s.length)) - Math.min(...all.map((s) => s.length)) <= 1)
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
  const both = [{ fixture: 'wizard', journeys: ['add', 'pay'], profiles: ['desktop'] }]
  assert.deepEqual(tasksFor(pair), both)
  // The first one has to run again even if only the second is outdated.
  assert.deepEqual(tasksFor(pair, new Set(['pay/desktop'])), both)
  assert.deepEqual(tasksFor(pair, new Set(['add/desktop'])), [
    { fixture: 'wizard', journeys: ['add'], profiles: ['desktop'] },
  ])
})
