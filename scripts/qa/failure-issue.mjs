// Keep one open GitHub issue per capture suite while a journey keeps failing on develop.
// Called by .github/workflows/_failure-issue.yml. The README explains when it opens and closes.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { jobsForRun, nativeBatch, summary } from './native-runners.mjs'

const usage = 'node scripts/qa/failure-issue.mjs web|native --results DIR --state FILE [--failed] [--dry-run]'
const bot = 'github-actions[bot]'
const suites = {
  web: { title: 'Web captures keep failing on develop', workflow: 'atlas-captures.yml' },
  native: { title: 'Native smoke tests keep failing on develop', workflow: 'native-atlas.yml' },
}
/** Stands for whatever a run needs before it can capture a journey. */
export const setup = 'setup'

/** One line for the issue. Only known wordings pass, so no path, log or page content gets out. */
export function shortError(output) {
  // Atlas and Trazo each wrap the message in JSON.
  const text = String(output).replace(/\\+(["n])/g, (_, char) => (char === 'n' ? '\n' : '"'))
  for (const known of [
    /Action \d+, (?:tap|wait for) [^\n]{1,100}?: Timeout \d+ms exceeded/,
    /Landed on the wrong screen: [^\n]{1,80}? is missing/,
    /The screen did not change after this step/,
  ]) {
    const match = known.exec(text)
    if (match) return match[0]
  }
  return 'capture failed'
}

/** The issue puts it in a code span inside a table. Without these characters it holds no link,
 * path, mention or markup. */
const clean = (error) =>
  String(error)
    .replace(/[^\p{L}\p{N}\p{Sc} .,:;#"'()+%_-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)

/** Every journey/profile of the catalog. Nothing else can appear in the issue. */
export function catalogKeys(matrix) {
  const rows = matrix.trim().split('\n').slice(1)
  return new Set(
    rows.map((row) => row.split('\t').slice(1, 3).join('/')).filter((key) => !key.startsWith('—')),
  )
}

/** Add what one run captured to what is known. A journey it did not capture stays as it was. */
export function advance(state, { suite, run, results, failed, known, batch }) {
  const before = state ?? { run: 0, failures: {} }
  // Somebody ran an older one again.
  if (before.run > run) return before
  const own = setup + '/' + suite
  const seen = new Map()
  for (const { journey, profile, ok, error } of results) {
    const key = journey + '/' + profile
    // Several runners report the setup, and one failure is enough.
    if (ok !== true || !seen.has(key)) seen.set(key, ok === true ? undefined : clean(error) || 'failed')
  }
  const failing = [...seen.values()].some((error) => error !== undefined)
  // An unallocated Mac says nothing about setup. Keep the sibling's real results.
  if (batch !== 'unassigned') {
    if (failed && !failing) seen.set(own, 'the run failed without naming a journey')
    else if (seen.size && !seen.has(own)) seen.set(own, undefined)
  }

  const allowed = (key) => key === own || known.has(key)
  const failures = new Map(Object.entries(before.failures).filter(([key]) => allowed(key)))
  for (const [key, error] of seen) {
    if (!allowed(key)) continue
    const last = failures.get(key)
    if (error === undefined) failures.delete(key)
    else
      failures.set(key, {
        first: last?.first ?? run,
        last: run,
        // A second attempt of the same run is not a second run.
        runs: (last?.runs ?? 0) + (last?.last === run ? 0 : 1),
        error,
      })
  }
  const next = { run, failures: Object.fromEntries([...failures].sort(([a], [b]) => (a < b ? -1 : 1))) }
  if (suite === 'native') {
    const batches = before.batches ?? []
    next.batches = batch
      ? [...batches.filter((b) => b.run !== run), { run, status: batch }].slice(-20)
      : batches
  }
  return next
}

const marker = (suite) => '<!-- wondermoney-failures:' + suite + ' '
const repeated = (state) => Object.keys(state.failures).filter((key) => state.failures[key].runs > 1)
const codes = (keys) => keys.map((key) => '`' + key + '`').join(', ')

/** The issue this script opened. Anyone can copy the marker, but not the author. */
export const findIssue = (issues, suite) =>
  issues.find(
    (issue) =>
      issue.user?.login === bot &&
      issue.user.type === 'Bot' &&
      !issue.pull_request &&
      issue.state === 'open' &&
      issue.body?.startsWith(marker(suite)),
  )

export function render(state, suite, repo) {
  const link = (run) => `[${run}](https://github.com/${repo}/actions/runs/${run})`
  const keys = repeated(state)
  const once = Object.keys(state.failures).filter((key) => !keys.includes(key))
  const rows = keys.map((key) => {
    const { first, last, error } = state.failures[key]
    const [journey, profile] = key.split('/')
    return `| ${journey} | ${profile} | ${link(first)} | ${link(last)} | \`${error}\` |`
  })
  return [
    marker(suite) + keys.join(' ') + ' -->',
    `These journeys failed in two or more captures in a row in [this workflow](https://github.com/${repo}/actions/workflows/${suites[suite].workflow}) on \`develop\`.`,
    '',
    ...(rows.length
      ? [
          '| Journey | Profile | First failed run | Latest failed run | Error |',
          '| --- | --- | --- | --- | --- |',
          ...rows,
        ]
      : ['None at the moment.']),
    ...(once.length ? ['', 'Failed once so far: ' + codes(once) + '.'] : []),
    '',
    'The workflow edits this text after each run and closes the issue once everything passes. `scripts/qa/README.md` describes it.',
  ].join('\n')
}

/** What to do on GitHub, if anything. `state` is the new one, `sure` is false if no earlier one was found. */
export function decide({ issue, state, suite, repo, sure = true }) {
  const keys = repeated(state)
  if (!issue) {
    if (!keys.length) return {}
    return {
      create: { title: suites[suite].title, body: render(state, suite, repo) },
    }
  }
  const listed = issue.body.slice(marker(suite).length, issue.body.indexOf(' -->')).split(' ').filter(Boolean)
  const added = keys.filter((key) => !listed.includes(key))
  const gone = listed.filter((key) => !keys.includes(key) && /^[a-z0-9-]+\/[a-z]+$/.test(key))
  if (!Object.keys(state.failures).length) {
    if (!sure) return {}
    const run = `[run ${state.run}](https://github.com/${repo}/actions/runs/${state.run})`
    return { comment: `Everything passes again as of ${run}.`, close: true }
  }
  const body = render(state, suite, repo)
  const comment = [
    ...(added.length ? ['Now failing too: ' + codes(added) + '.'] : []),
    ...(gone.length ? ['No longer failing: ' + codes(gone) + '.'] : []),
  ].join('\n')
  return { ...(body !== issue.body && { body }), ...(comment && { comment }) }
}

/** The newest state a develop run of this repository kept. A fork can use any name, for its branch too. */
export const stateArtifact = (artifacts) =>
  artifacts
    .filter(
      ({ expired, workflow_run: run }) =>
        !expired && run?.head_branch === 'develop' && run.head_repository_id === run.repository_id,
    )
    .sort((a, b) => b.id - a.id)[0]

export function readResults(dir) {
  if (!existsSync(dir)) return []
  const files = readdirSync(dir, { recursive: true }).filter((name) => name.endsWith('.json'))
  return files.flatMap((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')))
}

const gh = (args, input) =>
  execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    input: input && JSON.stringify(input),
  })

function loadState(repo, suite) {
  const name = 'atlas-failures-' + suite
  const { artifacts } = JSON.parse(gh(['api', `repos/${repo}/actions/artifacts?name=${name}&per_page=100`]))
  const latest = stateArtifact(artifacts)
  if (!latest) return
  const dir = mkdtempSync(join(tmpdir(), name + '-'))
  gh(['run', 'download', String(latest.workflow_run.id), '--repo', repo, '--name', name, '--dir', dir])
  return JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      results: { type: 'string' },
      state: { type: 'string' },
      failed: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  })
  const [suite] = positionals
  const { GITHUB_REPOSITORY: repo = '', GITHUB_RUN_ID = '' } = process.env
  if (positionals.length !== 1 || !Object.hasOwn(suites, suite) || !values.results || !values.state)
    throw Error(usage)
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+$/.test(GITHUB_RUN_ID))
    throw Error('Set GITHUB_REPOSITORY and GITHUB_RUN_ID')

  const earlier = loadState(repo, suite)
  const reportNative = suite === 'native' && repo === 'wondermoney/wondermoney'
  const state = advance(earlier, {
    suite,
    run: Number(GITHUB_RUN_ID),
    batch: reportNative ? nativeBatch(jobsForRun(Number(GITHUB_RUN_ID))) : undefined,
    results: readResults(values.results),
    failed: values.failed,
    known: catalogKeys(readFileSync('.atlas/inventory/matrix.tsv', 'utf8')),
  })
  // First, so the next run knows about this one even if GitHub refuses the issue.
  writeFileSync(values.state, JSON.stringify(state))
  if (reportNative && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(state) + '\n')
  const issues = JSON.parse(
    gh(['api', `repos/${repo}/issues?state=open&creator=${encodeURIComponent(bot)}&per_page=100`]),
  )
  const issue = findIssue(issues, suite)
  const todo = decide({ issue, state, suite, repo, sure: earlier !== undefined })
  console.log(JSON.stringify({ issue: issue?.number, ...todo }, null, 2))
  if (values['dry-run']) return

  const send = (method, path, input) =>
    gh(['api', '-X', method, `repos/${repo}/issues${path}`, '--input', '-'], input)
  if (todo.create) send('POST', '', todo.create)
  if (todo.body) send('PATCH', '/' + issue.number, { body: todo.body })
  if (todo.comment) send('POST', `/${issue.number}/comments`, { body: todo.comment })
  if (todo.close) send('PATCH', '/' + issue.number, { state: 'closed', state_reason: 'completed' })
}

if (import.meta.main) main()
