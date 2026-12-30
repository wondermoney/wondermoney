// Keep the shared Atlas captures of the web app current. CI runs this after merges to
// develop (.github/workflows/atlas-captures.yml). See the README for running it by hand.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const web = 'desktop,phone'
const usage = `node scripts/qa/refresh.mjs plan [--all] [--shards 4]
node scripts/qa/refresh.mjs capture --tasks JSON`

/** One task per journey and fixture. `due` holds journey/profile pairs, or everything if unset. */
export function tasksFor(journeys, due) {
  const tasks = new Map()
  for (const { id, targets } of journeys)
    for (const { profile, fixture } of targets) {
      if (due && !due.has(id + '/' + profile)) continue
      const key = fixture + '\t' + id
      if (!tasks.has(key)) tasks.set(key, { fixture, journey: id, profiles: [] })
      tasks.get(key).profiles.push(profile)
    }
  // Neighbours share a fixture, so a shard starts as few stacks as possible.
  return [...tasks.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, task]) => task)
}

/** Split into even runs of neighbours. Small updates stay on one runner. */
export function shards(tasks, limit, minimum = 8) {
  const count = Math.min(limit, Math.ceil(tasks.length / minimum))
  return Array.from({ length: count }, (_, i) =>
    tasks.slice(Math.round((i * tasks.length) / count), Math.round(((i + 1) * tasks.length) / count)),
  )
}

const atlas = (...args) =>
  JSON.parse(execFileSync('atlas', [...args, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
const wm = (...args) =>
  execFileSync(process.execPath, ['scripts/qa/cli.mjs', 'env', ...args], {
    // Progress goes to stderr. Status output includes local session paths nobody needs in a log.
    stdio: ['ignore', 'ignore', 'inherit'],
  })

function plan({ all, shards: limit = '4' }) {
  if (!/^[1-9]\d?$/.test(limit)) throw Error(usage)
  let due
  if (!all) {
    const { outdated, uncommitted, missing } = atlas('baseline', '--profile', web)
    due = new Set([...outdated, ...uncommitted, ...missing])
  }
  return shards(tasksFor(atlas('catalog', '--profile', web).journeys, due), Number(limit))
}

function capture(tasks) {
  const failed = []
  const attempt = (name, run) => {
    try {
      run()
      return true
    } catch (error) {
      console.error(name + ' failed: ' + error.message)
      return false
    }
  }
  for (const fixture of new Set(tasks.map((t) => t.fixture))) {
    const group = tasks.filter((t) => t.fixture === fixture)
    let ready = attempt(fixture + ' startup', () => wm('up', '--fixture', fixture))
    for (const [i, { journey, profiles }] of group.entries()) {
      const started = Date.now()
      // Some journeys save data. Give each one the original seed.
      if (ready && i) ready = attempt(fixture + ' reset', () => wm('reset'))
      const done =
        ready &&
        attempt(journey, () => {
          const before = new Set(atlas('runs'))
          wm('capture', '--journey', journey, '--profile', profiles.join(','))
          const added = atlas('runs').filter((id) => !before.has(id))
          if (added.length !== 1) throw Error('Expected one completed capture')
          // Share each one right away, so a later failure cannot lose it.
          atlas('baseline', '--run', added[0])
        })
      if (!done) failed.push(journey + '/' + profiles.join(','))
      console.log((done ? 'ok     ' : 'failed ') + journey, Math.round((Date.now() - started) / 1000) + 's')
    }
    attempt(fixture + ' shutdown', () => wm('down'))
  }
  if (failed.length) {
    console.error('Not refreshed: ' + failed.join(' '))
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { all: { type: 'boolean' }, shards: { type: 'string' }, tasks: { type: 'string' } },
  })
  if (positionals.length === 1 && positionals[0] === 'plan') console.log(JSON.stringify(plan(values)))
  else if (positionals.length === 1 && positionals[0] === 'capture' && values.tasks)
    capture(JSON.parse(values.tasks))
  else throw Error(usage)
}
