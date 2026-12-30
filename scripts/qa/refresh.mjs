// Keep the shared Atlas captures of the web app current. CI runs this after merges to
// develop (.github/workflows/atlas-captures.yml). See the README for running it by hand.
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const web = 'desktop,phone'
const usage = `node scripts/qa/refresh.mjs plan [--all] [--shards 4]
node scripts/qa/refresh.mjs capture --tasks JSON`

/** One task per journey and fixture. `due` holds journey/profile pairs, or everything if unset.
 * A journey that continues from another one shares its task, so nothing resets in between. */
export function tasksFor(journeys, due) {
  const previous = new Map(
    journeys.map((j) => [j.id, /^After ([a-z-]+) on this profile\b/.exec(j.precondition)?.[1]]),
  )
  const chain = (id) => (id ? [...chain(previous.get(id)), id] : [])
  const tasks = new Map()
  for (const { id, targets } of journeys)
    for (const { profile, fixture } of targets) {
      if (due && !due.has(id + '/' + profile)) continue
      const key = fixture + '\t' + id
      if (!tasks.has(key)) tasks.set(key, { fixture, journeys: chain(id), profiles: [] })
      tasks.get(key).profiles.push(profile)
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

/** Split into even runs of neighbours. Small updates stay on one runner. */
export function shards(tasks, limit, minimum = 8) {
  const count = Math.min(limit, Math.ceil(tasks.length / minimum))
  return Array.from({ length: count }, (_, i) =>
    tasks.slice(Math.round((i * tasks.length) / count), Math.round(((i + 1) * tasks.length) / count)),
  )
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

const attempt = (name, run) => {
  try {
    run()
    return true
  } catch (error) {
    console.error(name + ' failed: ' + error.message)
    return false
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

const label = ({ journeys, profiles }) => journeys.join('+') + '/' + profiles.join(',')

export function shareRun(run, call = atlas) {
  const missing = missingControls(call('compare', '--run', run))
  if (missing.length) {
    const details = missing.map((c) => `${c.journey}/${c.profile} ${c.screen} missing ${c.missing.join(', ')}`)
    throw Error(details.join(' | '))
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

async function run(group) {
  const [{ fixture }] = group
  const failed = []
  let ready = attempt(fixture + ' startup', () => wm('up', '--fixture', fixture))
  for (const [i, task] of group.entries()) {
    const started = Date.now()
    // Some journeys save data. Give each one the original seed.
    if (ready && i && !attempt(fixture + ' reset', () => wm('reset'))) {
      await stop()
      ready = attempt(fixture + ' restart', () => wm('up', '--fixture', fixture))
    }
    const done = ready && task.journeys.every((id) => attempt(id, () => captureJourney(id, task.profiles)))
    if (!done) failed.push(task)
    console.log((done ? 'ok     ' : 'failed ') + label(task), Math.round((Date.now() - started) / 1000) + 's')
  }
  await stop()
  return failed
}

async function capture(tasks) {
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim())
    throw Error('Commit your changes first. Only captures of a commit can be shared.')
  const pass = async (list) => {
    const failed = []
    for (const group of stacks(list)) failed.push(...(await run(group)))
    return failed
  }
  let failed = await pass(tasks)
  if (failed.length) {
    console.log('Trying ' + failed.length + ' again on a fresh stack')
    failed = await pass(failed)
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
    },
  })
  if (positionals.length === 1 && positionals[0] === 'plan') console.log(JSON.stringify(plan(values)))
  else if (positionals.length === 1 && positionals[0] === 'capture' && values.tasks)
    await capture(JSON.parse(values.tasks))
  else throw Error(usage)
}
