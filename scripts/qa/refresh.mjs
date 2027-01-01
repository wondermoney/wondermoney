// Keep the shared Atlas captures of the web app current. CI runs this after merges to
// develop (.github/workflows/atlas-captures.yml). See the README for running it by hand.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { setup, shortError } from './failure-issue.mjs'
import { webBuild } from './services.mjs'

const web = 'desktop,phone'
const usage = `node scripts/qa/refresh.mjs plan [--all] [--shards 4]
node scripts/qa/refresh.mjs capture --tasks JSON [--results FILE]`

/** One task per journey and fixture. `due` holds journey/profile pairs, or everything if unset.
 * A journey that continues from another one shares its task, so nothing resets in between. */
export function tasksFor(journeys, due) {
  const previous = new Map(
    journeys.map((j) => [j.id, /^After ([a-z-]+) on this profile\b/.exec(j.precondition)?.[1]]),
  )
  const chain = (id) => (id ? [...chain(previous.get(id)), id] : [])
  const tasks = new Map()
  const screens = new Map(journeys.map((j) => [j.id, j.screens.length]))
  for (const { id, targets } of journeys)
    for (const { profile, fixture } of targets) {
      if (due && !due.has(id + '/' + profile)) continue
      const key = fixture + '\t' + id
      if (!tasks.has(key)) tasks.set(key, { fixture, journeys: chain(id), profiles: [], shots: 0 })
      const task = tasks.get(key)
      task.profiles.push(profile)
      for (const each of task.journeys) task.shots += screens.get(each)
    }
  // A longer chain already captures the journeys it starts with.
  const covered = (task) =>
    [...tasks.values()].some(
      (other) =>
        other.journeys.length > task.journeys.length &&
        other.fixture === task.fixture &&
        task.journeys.every((id, i) => other.journeys[i] === id) &&
        task.profiles.every((profile) => other.profiles.includes(profile)),
    )
  // Neighbours share a fixture, so a shard starts as few stacks as possible.
  return [...tasks.entries()]
    .filter(([, task]) => !covered(task))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, task]) => task)
}

// Seconds on a CI runner with the production build, fitted to a full run on 2026-12-30.
const cost = { stack: 12, journey: 9.5, shot: 2.3 }

/** Split neighbours into parts that should take about as long. Small updates stay on one runner. */
export function shards(tasks, limit, minimum = 360) {
  const split = (most) => {
    const parts = []
    let spent = 0
    for (const task of tasks) {
      const work = task.journeys.length * cost.journey + task.shots * cost.shot
      const last = parts.at(-1)
      const start = last?.at(-1).fixture === task.fixture ? 0 : cost.stack
      if (last && spent + start + work <= most) {
        last.push(task)
        spent += start + work
      } else {
        parts.push([task])
        spent = cost.stack + work
      }
    }
    return parts
  }
  // The shortest time that still fits on the allowed runners.
  let most = minimum
  while (split(most).length > limit) most += 5
  return split(most)
}

/** Group neighbours by fixture. The Next development server grows with every page it compiles
 * and died after about a dozen journeys on a CI runner, so no stack serves more than `limit`. */
export function stacks(tasks, limit = 8) {
  const groups = []
  for (const task of tasks) {
    const last = groups.at(-1)
    if (last && last[0].fixture === task.fixture && last.length < limit) last.push(task)
    else groups.push([task])
  }
  return groups
}

const atlas = (...args) => {
  try {
    return JSON.parse(
      execFileSync('atlas', [...args, '--json'], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }),
    )
  } catch (error) {
    throw Error(error.stdout?.trim() || error.message)
  }
}
const wm = (...args) => {
  try {
    execFileSync(process.execPath, ['scripts/qa/cli.mjs', 'env', ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    // Atlas explains a failed step on stdout. A successful run's output is not needed.
    throw Error([error.stdout, error.stderr].join('\n').trim().slice(-3000) || error.message)
  }
}

function missingControls(review) {
  return review.rows.flatMap((row) => row.captures.filter((capture) => capture.missing.length))
}

export function dueProfiles(call = atlas) {
  const { captured, outdated, uncommitted, missing } = call('baseline', '--profile', web)
  const due = new Set([...outdated, ...uncommitted, ...missing])
  // An older publication can contain all the images but miss required controls.
  if (captured) {
    const review = call('compare', '--shared', '--profile', web)
    for (const { journey, profile } of missingControls(review)) due.add(journey + '/' + profile)
  }
  return due
}

function plan({ all, shards: limit = '4' }) {
  if (!/^[1-9]\d?$/.test(limit)) throw Error(usage)
  const due = all ? undefined : dueProfiles()
  return shards(tasksFor(atlas('catalog', '--profile', web).journeys, due), Number(limit))
}

const attempt = (name, run, failed = () => {}) => {
  try {
    run()
    return true
  } catch (error) {
    console.error(name + ' failed: ' + error.message)
    failed(error)
    return false
  }
}

/** What each journey did in one pass, for the failure issue. A later pass replaces an earlier one. */
export function recorder() {
  const passes = []
  const add = (journey, profile, error) => {
    const pass = passes.at(-1)
    const key = journey + '/' + profile
    // Several stacks start in one pass, and one that fails is a failure.
    if (!error && pass.has(key)) return
    pass.set(key, { journey, profile, ok: !error, ...(error && { error }) })
  }
  return {
    pass: () => passes.push(new Map()),
    passed: (journey, profiles) => profiles.forEach((profile) => add(journey, profile)),
    setupPassed: () => add(setup, 'web'),
    setupFailed: (fixture) => add(setup, 'web', fixture + ' stack did not start'),
    failed(journey, profiles, error) {
      if (error.missing) {
        for (const { profile, screen, missing } of error.missing)
          add(journey, profile, 'missing on ' + screen + ': ' + missing.join(', '))
        return
      }
      // Atlas captures one profile after the other and stops at the first failure. It says which
      // only in the paths of its files. The others were not captured, or not completely.
      const named = profiles.filter((profile) => error.message.includes('/trazo/' + profile + '/'))
      for (const profile of named.length ? named : profiles) add(journey, profile, shortError(error.message))
    },
    results: () => [...new Map(passes.flatMap((pass) => [...pass])).values()],
  }
}

async function stop() {
  // A stack that is already shutting down refuses the command until it has finished.
  for (let i = 0; i < 12; i++) {
    try {
      return wm('down')
    } catch (error) {
      if (i === 11) throw error
      await delay(5000)
    }
  }
}

const built = existsSync(webBuild)
const up = (fixture) => wm('up', '--fixture', fixture, ...(built ? ['--built'] : []))
const label = ({ journeys, profiles }) => journeys.join('+') + '/' + profiles.join(',')

export function shareRun(run, call = atlas) {
  const missing = missingControls(call('compare', '--run', run))
  if (missing.length) {
    const details = missing.map(
      (c) => `${c.journey}/${c.profile} ${c.screen} missing ${c.missing.join(', ')}`,
    )
    throw Object.assign(Error(details.join(' | ')), { missing })
  }
  call('baseline', '--run', run)
}

function captureJourney(id, profiles) {
  const before = new Set(atlas('runs'))
  wm('capture', '--journey', id, '--profile', profiles.join(','))
  const added = atlas('runs').filter((run) => !before.has(run))
  if (added.length !== 1) throw Error('Expected one completed capture')
  // Share each one right away, so a later failure cannot lose it.
  shareRun(added[0])
}

async function run(group, record) {
  const [{ fixture }] = group
  const failed = []
  const begun = Date.now()
  const start = (name) =>
    attempt(
      fixture + name,
      () => up(fixture),
      () => record.setupFailed(fixture),
    )
  let ready = start(' startup')
  if (ready) record.setupPassed()
  console.log('stack  ' + fixture, Math.round((Date.now() - begun) / 1000) + 's')
  for (const [i, task] of group.entries()) {
    const started = Date.now()
    // Some journeys save data. Give each one the original seed.
    if (ready && i && !attempt(fixture + ' reset', () => wm('reset'))) {
      await stop()
      ready = start(' restart')
    }
    const ran = Date.now()
    const one = (id) => {
      const fail = (error) => record.failed(id, task.profiles, error)
      const passed = attempt(id, () => captureJourney(id, task.profiles), fail)
      if (passed) record.passed(id, task.profiles)
      return passed
    }
    const done = ready && task.journeys.every(one)
    if (!done) failed.push(task)
    const wait = Math.round((ran - started) / 1000)
    console.log(
      (done ? 'ok     ' : 'failed ') + label(task),
      Math.round((Date.now() - started) / 1000) + 's',
      '(reset ' + wait + 's)',
    )
  }
  await stop()
  return failed
}

async function capture(tasks, file) {
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim())
    throw Error('Commit your changes first. Only captures of a commit can be shared.')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (built && JSON.parse(readFileSync(webBuild, 'utf8')).commit !== head)
    throw Error(
      'The web build is not from this commit. Run node scripts/qa/build-web.mjs or delete ' + webBuild,
    )
  const record = recorder()
  const pass = async (list) => {
    record.pass()
    const failed = []
    for (const group of stacks(list, built ? Infinity : undefined)) failed.push(...(await run(group, record)))
    return failed
  }
  let failed = await pass(tasks)
  if (failed.length) {
    console.log('Trying ' + failed.length + ' again on a fresh stack')
    failed = await pass(failed)
  }
  if (file) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(record.results()))
  }
  if (failed.length) {
    console.error('::error::Not refreshed: ' + failed.map(label).join(' '))
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean' },
      shards: { type: 'string' },
      tasks: { type: 'string' },
      results: { type: 'string' },
    },
  })
  if (positionals.length === 1 && positionals[0] === 'plan') console.log(JSON.stringify(plan(values)))
  else if (positionals.length === 1 && positionals[0] === 'capture' && values.tasks)
    await capture(JSON.parse(values.tasks), values.results)
  else throw Error(usage)
}
