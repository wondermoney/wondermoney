import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { nativeBatch, retryJob, summary } from './native-runners.mjs'
import { advance } from './failure-issue.mjs'

// Reduced from the unassigned iOS job in run 53175945261. Even though it
// has a start time, GitHub never assigned a runner or started a step.
const repo = { full_name: 'wondermoney/wondermoney' }
const run = {
  id: 33,
  run_attempt: 1,
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  path: '.github/workflows/native-atlas.yml',
  head_branch: 'develop',
  head_repository: repo,
  repository: repo,
}
const mac = {
  name: 'capture / Native smoke (ios)',
  id: 45,
  run_id: 33,
  run_attempt: 1,
  labels: ['macos-26'],
  status: 'completed',
  conclusion: 'cancelled',
  runner_id: 0,
  runner_name: '',
  steps: [],
}
const android = { name: 'capture / Native smoke (android)', status: 'completed', conclusion: 'success' }
const annotation = {
  annotation_level: 'failure',
  message: 'The job was not acquired by Runner of type hosted even after multiple attempts',
}
function replay({ latest = run, jobs = [mac, android], annotations = [annotation] } = {}) {
  const data = {
    'actions/runs/33/jobs?per_page=100': { jobs, total_count: jobs.length },
    'check-runs/45/annotations': annotations,
    'actions/workflows/native-atlas.yml/runs?branch=develop&event=push&per_page=1': {
      workflow_runs: [latest],
    },
  }
  return retryJob(33, 'push', (path) => {
    assert.ok(Object.hasOwn(data, path), path)
    return data[path]
  })
}

test('only an unassigned Mac in the latest trusted first attempt can be retried', () => {
  assert.equal(replay(), 45)
  for (const change of [
    { id: 34 },
    { event: 'pull_request' },
    { path: 'other' },
    { head_branch: 'main' },
    { head_repository: { full_name: 'other/repo' } },
    { run_attempt: 2 },
    { status: 'in_progress' },
    { conclusion: 'cancelled' },
  ])
    assert.equal(replay({ latest: { ...run, ...change } }), undefined)
  for (const change of [
    { runner_id: 9 },
    { runner_name: 'host' },
    { steps: [{}] },
    { labels: ['other'] },
    { conclusion: 'failure' },
    { run_id: 44 },
    { run_attempt: 2 },
    { id: '45' },
  ])
    assert.equal(replay({ jobs: [{ ...mac, ...change }] }), undefined)
  assert.equal(replay({ jobs: [mac, { ...android, conclusion: 'failure' }] }), undefined)
  assert.equal(replay({ annotations: [] }), undefined)
  assert.equal(replay({ annotations: [{ ...annotation, annotation_level: 'notice' }] }), undefined)
  assert.equal(replay({ annotations: [{ ...annotation, message: 'Cancelled manually' }] }), undefined)
})

test('the reliability window counts device batches, excludes empty plans and replaces a rerun', () => {
  assert.equal(nativeBatch([{ ...mac, conclusion: 'skipped' }]), undefined)
  assert.equal(nativeBatch([mac, android]), 'unassigned')
  assert.equal(nativeBatch([mac, { ...android, conclusion: 'failure' }]), 'failed')
  assert.equal(nativeBatch([android]), 'passed')
  const next = (state, run, batch) =>
    advance(state, { run, batch, suite: 'native', results: [], known: new Set() })
  let state = next(undefined, 1, 'failed')
  for (let id = 2; id <= 20; id++) state = next(state, id, 'passed')
  state = next(state, 21, 'unassigned')
  assert.match(summary(state), /19\/20.*95%/)
  assert.match(summary(state), /1 unassigned/)
  state = next(state, 21, 'passed')
  assert.match(summary(next(state, 22, undefined)), /20\/20.*100%/)
  assert.deepEqual(next(state, 19, 'failed'), state)
})

test('runner recovery uses default branch code and never takes a token from a PR or a build artifact', () => {
  const workflow = parse(readFileSync('.github/workflows/native-runner.yml', 'utf8'))
  assert.deepEqual(workflow.on, {
    workflow_run: { workflows: ['Native Atlas smoke tests'], types: ['completed'], branches: ['develop'] },
  })
  const job = workflow.jobs.retry
  assert.match(job.if, /head_repository.full_name == github.repository/)
  assert.match(job.if, /run_attempt == 1/)
  assert.deepEqual(job.permissions, { actions: 'write', checks: 'read', contents: 'read' })
  const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
  assert.equal(checkout.with.ref, '${{ github.sha }}')
  assert.equal(checkout.with['persist-credentials'], false)
  assert.equal(
    job.steps.some((step) => step.uses?.includes('artifact')),
    false,
  )
  assert.match(job.steps.at(-1).run, /actions\/jobs\/\$job\/rerun/)
})
