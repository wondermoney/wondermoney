// Only GitHub job metadata is needed here. Never read a workflow's logs or artifacts.
import { execFileSync } from 'node:child_process'

const repo = 'wondermoney/wondermoney'
const ios = 'capture / Native smoke (ios)'
const android = 'capture / Native smoke (android)'
const unassigned = (job) =>
  job.name === ios &&
  job.status === 'completed' &&
  job.conclusion === 'cancelled' &&
  job.labels?.length === 1 &&
  job.labels[0] === 'macos-26' &&
  job.runner_id === 0 &&
  job.runner_name === '' &&
  job.steps?.length === 0

const get = (path) => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8' }))

export function jobsForRun(run, read = get) {
  if (!Number.isSafeInteger(run) || run <= 0) throw Error('Invalid run')
  const { jobs, total_count } = read(`actions/runs/${run}/jobs?per_page=100`)
  if (jobs.length !== total_count) throw Error('Incomplete jobs list')
  return jobs
}

export function nativeBatch(jobs) {
  const devices = jobs.filter((j) => (j.name === ios || j.name === android) && j.conclusion !== 'skipped')
  if (!devices.length) return
  if (devices.some((j) => j.conclusion !== 'success' && !unassigned(j))) return 'failed'
  return devices.some(unassigned) ? 'unassigned' : 'passed'
}

export function summary({ batches = [] }) {
  if (!batches.length) return 'No native device batches recorded yet.'
  const count = (status) => batches.filter((b) => b.status === status).length
  const n = batches.length
  const passed = count('passed')
  const rate = Math.round((1000 * passed) / n) / 10
  const last = batches.at(-1)
  return [
    '### Native QA reliability',
    '',
    `Latest device batch [${last.run}](https://github.com/${repo}/actions/runs/${last.run}) · ${last.status}`,
    '',
    `${passed}/${n} passed (${rate}%) · ${count('failed')} failed · ${count('unassigned')} unassigned`,
    '',
    'Target 95% over 20 device batches. Empty plans are excluded. Reruns replace the original result.',
  ].join('\n')
}

// Return a job ID only. Only the separate workflow can request a rerun.
export function retryJob(run, event, read = get) {
  if (!['push', 'schedule', 'workflow_dispatch'].includes(event)) return
  const jobs = jobsForRun(run, read)
  const blocked = jobs.filter((job) => !['success', 'skipped'].includes(job.conclusion))
  const [job] = blocked
  if (
    blocked.length !== 1 ||
    !unassigned(job) ||
    job.run_id !== run ||
    job.run_attempt !== 1 ||
    !Number.isSafeInteger(job.id) ||
    job.id <= 0
  )
    return
  const notes = read(`check-runs/${job.id}/annotations`)
  if (
    !notes.some(
      (note) =>
        note.annotation_level === 'failure' &&
        note.message === 'The job was not acquired by Runner of type hosted even after multiple attempts',
    )
  )
    return

  // A newer batch already covers the missing changes. Check for it last so
  // an old rerun cannot take its place in the concurrency queue.
  const [latest] = read(
    `actions/workflows/native-atlas.yml/runs?branch=develop&event=${event}&per_page=1`,
  ).workflow_runs
  if (
    latest?.id === run &&
    latest.event === event &&
    latest.run_attempt === 1 &&
    latest.status === 'completed' &&
    latest.conclusion === 'failure' &&
    latest.path === '.github/workflows/native-atlas.yml' &&
    latest.head_branch === 'develop' &&
    latest.repository?.full_name === repo &&
    latest.head_repository?.full_name === repo
  )
    return job.id
}

if (import.meta.main) {
  const job = retryJob(Number(process.env.SOURCE_RUN), process.env.SOURCE_EVENT)
  if (job) console.log(job)
}
