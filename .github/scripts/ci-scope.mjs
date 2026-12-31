#!/usr/bin/env node
// Decides which jobs of ci.yml a run needs. The "Affected apps" job runs it and every other job
// is gated on its outputs, so this file is the one place that maps a changed path to work.
//
//   - Pull requests and develop's merge queue check what the change touches: HEAD^1..HEAD, as
//     both check out a merge commit whose first parent is the base. In the queue that parent is
//     the entry ahead, which has a run of its own that must pass too (the ALLGREEN strategy).
//   - A push whose commit CI has already passed checks nothing again: develop's head is the
//     commit the merge queue tested, and a release's merge commit has the tree of develop's head.
//   - Everything else is a full run: other pushes, manual runs and the nightly run.
//
// A path no rule below names is a full run, so a new kind of file is over-checked, never missed.
// The API's database tests run in the merge queue. A pull request runs them only when it comes
// from a fork or needs a full run. Coverage, the perf tier and the reports that never fail a run
// are for the nightly and manual runs (`deep`).
//
//   node .github/scripts/ci-scope.mjs     # writes to $GITHUB_OUTPUT, or prints
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const env = process.env
const event = env.GITHUB_EVENT_NAME ?? 'local'
const SCOPE = '@wondermoney/'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
const attempt = (read) => {
  try {
    return read()
  } catch {
    return undefined
  }
}

// The first rule that matches a path decides. `packages` also selects the packages that depend on
// them; `tests` runs a package's tests and nothing else; `jobs` turns on single jobs. `db: false`
// asks for no database tests, which run anyway when another path in the change needs them.
const RULES = [
  // What decides how every job runs. The lockfile, the root manifest and turbo.json reach the last
  // rule and are a full run too.
  [/^\.github\/(workflows\/ci\.yml|scripts\/(ci-scope(\.test)?\.mjs|prune-turbo-cache\.sh)|actions\/(setup-workspace|build-libs)\/)/, { full: true }],

  // The names of the apps' screens, for analytics. Every new screen adds one, and the API stores none.
  [/^packages\/shared\/lib\/analytics\/feature-screens\.ts$/, { packages: ['shared'], db: false }],

  // Files that a test of another package reads.
  [/^docs\/user-journeys\.md$/, { jobs: ['api_unit'] }],
  [/^docs\/analytics-events\.md$/, { tests: ['shared'] }],
  [/^\.github\/ISSUE_TEMPLATE\//, { tests: ['landing'] }],
  [/^apps\/landing\/public\/robots\.txt$/, { packages: ['landing'], tests: ['docs'] }],
  [/^apps\/web\/app\/.*page\.tsx$/, { packages: ['web'], tests: ['docs'] }],
  [/^apps\/web\/docker\/entrypoint\.sh$/, { packages: ['web'], jobs: ['api_extras'] }],
  [/^apps\/api\/src\/database\/seeders\/CurrencySeeder\.ts$/, { packages: ['api', 'mobile'] }],

  // Guides for people and agents. Other Markdown under apps/ is content (the site's glossary).
  [/^[^/]+\.md$|^(docs|research|\.claude|\.github|charts|deploy|integrations)\/.*\.md$/, {}],
  [/^(apps|packages)\/.*\/(AGENTS|CLAUDE|DESIGN|GLOSSARY|README)\.md$|^apps\/api\/(docs|deploy)\/.*\.md$/, {}],

  // Files with a check of their own.
  [/^apps\/api\/deploy\/selfhost\/|^\.github\/workflows\/publish-images\.yml$/, { jobs: ['selfhost'] }],
  [/^charts\/|^\.github\/scripts\/chart-kind-test\.sh$/, { jobs: ['chart'] }],
  [/^(render\.yaml|server\.json)$|^integrations\//, { jobs: ['api_extras'] }],

  // Files no job of ci.yml reads; the catalog job covers the first two (JOURNEYS below).
  [/^\.atlas\/|^scripts\/qa\//, {}],
  [/^scripts\/(agent-env|scratch-db|(lockfile-changes|verify-changed|vitest-related-count)(\.test)?)\.mjs$/, {}],
  [/^\.github\/(workflows|scripts|actions)\/|^\.github\/[^/]+$/, {}],
  [/^(\.claude|deploy|docs|research)\/|^(LICENSE|NOTICE|knip\.json|skills-lock\.json)$/, {}],
]

// The catalog job's inputs. Markdown counts here: an edit can make the generated catalog stale.
const JOURNEYS =
  /^(\.atlas\/|apps\/(web|mobile|api)\/|packages\/shared\/|scripts\/qa\/|scripts\/(lockfile-changes|verify-changed|vitest-related-count)(\.test)?\.mjs$)/

/** Every workspace package by name, with the workspace packages it depends on. */
function workspace() {
  const packages = new Map()
  for (const group of ['apps', 'packages']) {
    if (!existsSync(group)) continue
    for (const dir of readdirSync(group)) {
      const file = join(group, dir, 'package.json')
      if (!existsSync(file)) continue
      const { name, dependencies, devDependencies } = JSON.parse(readFileSync(file, 'utf8'))
      // The names reach a shell command in ci.yml.
      if (!/^@wondermoney\/[a-z0-9-]+$/.test(name)) throw new Error(`unexpected package name in ${file}`)
      const linked = Object.entries({ ...dependencies, ...devDependencies }).filter(([, version]) => version.startsWith('workspace:'))
      packages.set(name, { dir: `${group}/${dir}`, dependencies: linked.map(([dependency]) => dependency) })
    }
  }
  return packages
}

function withDependents(packages, name, found = new Set()) {
  if (found.has(name)) return found
  found.add(name)
  for (const [other, { dependencies }] of packages) if (dependencies.includes(name)) withDependents(packages, other, found)
  return found
}

/** What a list of changed paths needs: a reason for a full run, or the packages, tests and jobs. */
function classify(paths, packages) {
  const names = new Set()
  const tests = new Set()
  const jobs = new Set()
  let db = false
  for (const path of paths) {
    let rule = RULES.find(([pattern]) => pattern.test(path))?.[1]
    if (!rule) {
      const owner = [...packages].find(([, { dir }]) => path.startsWith(`${dir}/`))
      if (!owner) return { full: `${JSON.stringify(path)} can affect everything` }
      rule = { packages: [owner[0].slice(SCOPE.length)] }
    }
    if (rule.full) return { full: `${path} decides how CI runs` }
    for (const name of rule.packages ?? [])
      for (const each of withDependents(packages, SCOPE + name)) {
        names.add(each)
        if (each === `${SCOPE}api` && rule.db !== false) db = true
      }
    for (const name of rule.tests ?? []) tests.add(SCOPE + name)
    for (const job of rule.jobs ?? []) jobs.add(job)
  }
  return { names, tests, jobs, db }
}

/** The URL of a CI run that passed on a commit, among the runs `accept` takes. */
function passedRun(commit, accept) {
  const list = attempt(() =>
    execFileSync('gh', ['run', 'list', '-R', env.GITHUB_REPOSITORY, '--workflow', 'ci.yml', '--commit', commit, '--json', 'event,headBranch,conclusion,url'], { encoding: 'utf8' }),
  )
  return JSON.parse(list || '[]').find((run) => run.conclusion === 'success' && accept(run))?.url
}

/** For a push: the run that already checked this exact code, if there is one. */
function alreadyVerified() {
  if (event !== 'push') return undefined
  if (env.GITHUB_REF === 'refs/heads/develop') return passedRun(env.GITHUB_SHA, (run) => run.event === 'merge_group')
  if (env.GITHUB_REF !== 'refs/heads/main') return undefined
  const develop = attempt(() => git('rev-parse', '-q', '--verify', 'HEAD^2').trim())
  if (!develop || attempt(() => git('diff', '--quiet', develop, 'HEAD')) === undefined) return undefined
  return passedRun(develop, (run) => run.event === 'merge_group' || (run.headBranch === 'develop' && ['push', 'schedule', 'workflow_dispatch'].includes(run.event)))
}

function decide(packages) {
  const nothing = { names: new Set(), tests: new Set(), jobs: new Set(), journeys: false }
  const verified = alreadyVerified()
  if (verified) return { ...nothing, reason: `Nothing to check: this code already passed in ${verified}.` }

  // Both sides of a rename count. NUL-separated, so no file name can hide another path.
  const diff = attempt(() => git('diff', '--no-renames', '--name-only', '-z', 'HEAD^1', 'HEAD'))
  const paths = (diff ?? '').split('\0').filter(Boolean)
  // The self-hosting and chart jobs build images, so a full run too starts them only for their files.
  const jobs = new Set(paths.flatMap((path) => RULES.find(([pattern]) => pattern.test(path))?.[1].jobs ?? []))
  const everything = (why) => ({ ...nothing, full: true, db: true, reason: `Full run: ${why}.`, names: new Set(packages.keys()), jobs, journeys: true })

  if (event !== 'pull_request' && event !== 'merge_group') return everything(`a ${event} run checks everything`)
  if (diff === undefined) return everything('no base commit to compare with')
  if (paths.length === 0) return everything('no changed paths to classify')
  const change = classify(paths, packages)
  if (change.full) return everything(change.full)
  return { ...change, reason: 'Checking what the change affects.', journeys: paths.some((path) => JOURNEYS.test(path)) }
}

const packages = workspace()
const { full = false, db = false, reason, names, tests, jobs, journeys } = decide(packages)
const tested = new Set([...names, ...tests])
const has = (name) => names.has(SCOPE + name)
const anyBut = (selected, ...excluded) => [...selected].some((name) => !excluded.includes(name.slice(SCOPE.length)))
const filters = (selected) => (full ? '' : [...selected].sort().map((name) => `--filter=${name}`).join(' '))
const nightly = event === 'schedule'
const deep = nightly || event === 'workflow_dispatch'
const fork = event === 'pull_request' && env.HEAD_REPOSITORY !== env.GITHUB_REPOSITORY

const outputs = {
  // Turbo's filters for the affected packages; empty in a full run, which takes them all.
  filters: filters(names),
  test_filters: filters(tested),
  full,
  deep,
  api: has('api'),
  api_unit: has('api') || jobs.has('api_unit'),
  api_db: db && (event !== 'pull_request' || full || fork),
  api_extras: has('api') || jobs.has('api_extras'),
  web: has('web'),
  mobile: has('mobile'),
  docs: has('docs'),
  lint_rest: anyBut(names, 'api'),
  test_rest: anyBut(tested, 'api', 'mobile', 'web'),
  build_rest: anyBut(names, 'web', 'mobile', 'indexnow'),
  selfhost: jobs.has('selfhost') || nightly || env.RUN_SELFHOST === 'true',
  chart: jobs.has('chart') || nightly || env.RUN_CHART === 'true',
  journeys,
}

const selected = [...tested].map((name) => name.slice(SCOPE.length) + (names.has(name) ? '' : ' (tests only)')).sort().join(', ') || 'none'
const summary = `${reason}\nPackages: ${selected}\n`
console.log(summary)
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary)
const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`).join('')
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines)
else console.log(lines)
