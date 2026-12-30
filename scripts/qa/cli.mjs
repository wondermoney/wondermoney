import { fork, execFileSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { runtimeEnv } from './database.mjs'
import { claim, collectPending, dir, prepare, recover, socket } from './lease.mjs'

const usage = `pnpm wm env up [--fixture owner|anon] [--worker] [--api-only] [--minutes 120]
pnpm wm env status | reset | down
pnpm wm env capture --journey budget-change [--profile desktop,phone]`

async function up(options) {
  claim()
  const file = openSync(join(dir, 'services.log'), 'wx', 0o600)
  const child = fork(new URL('./supervisor.mjs', import.meta.url), [JSON.stringify(options)], {
    detached: true,
    env: runtimeEnv(),
    execArgv: [],
    stdio: ['ignore', file, file, 'ipc'],
  })
  closeSync(file)
  child.unref()
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(Error('Supervisor exited. Run pnpm wm env down.')))
    child.once('message', (message) => {
      child.disconnect()
      resolve(message)
    })
  })
}

async function request(action) {
  if (!existsSync(dir)) return { phase: 'stopped' }
  return new Promise((resolve, reject) => {
    const client = createConnection(socket)
    let reply = ''
    client.on('connect', () => client.write(action))
    client.on('data', (data) => {
      reply += data
    })
    client.on('end', () => {
      try {
        resolve(JSON.parse(reply))
      } catch {
        reject(Error('Supervisor stopped without replying'))
      }
    })
    client.on('error', async (error) => {
      if (action === 'down' && ['ENOENT', 'ECONNREFUSED'].includes(error.code)) {
        try {
          await recover()
          resolve({ phase: 'stopped' })
        } catch (e) {
          reject(e)
        }
      } else reject(error)
    })
  })
}

// Trazo opens / before following the first step. Let Next compile those pages
// outside the browser navigation timeout. Never forward a cookie off this origin.
async function warm(info, path) {
  const headers = {}
  if (info.storage) {
    const state = JSON.parse(readFileSync(info.storage, 'utf8'))
    headers.cookie = state.cookies.map((c) => c.name + '=' + c.value).join('; ')
  }
  let url = new URL(path, info.web)
  for (let i = 0; i < 5 && url.origin === info.web; i++) {
    const res = await fetch(url, {
      headers,
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(180000),
    })
    if (res.status >= 500)
      throw Error('Next failed to prepare ' + url.pathname + ' (HTTP ' + res.status + ')')
    if (!res.headers.has('location')) return
    url = new URL(res.headers.get('location'), url)
  }
}

async function capture(info, journey, profile = 'desktop,phone') {
  if (info.phase !== 'ready' || !info.web) throw Error('Start a web environment first')
  if (!journey || !profile.split(',').every((p) => ['phone', 'desktop'].includes(p))) throw Error(usage)
  const flags = ['--profile', profile, '--web-port', new URL(info.web).port, '--json']
  const catalog = JSON.parse(
    execFileSync('atlas', ['catalog', '--journey', journey, '--profile', profile, '--json']),
  )
  const selected = catalog.journeys.find((j) => j.id === journey)
  if (!selected || !profile.split(',').every((p) => selected.targets.some((t) => t.profile === p)))
    throw Error('Missing requested web profile for ' + journey)
  if (!selected.targets.every((t) => t.fixture === info.fixture)) throw Error('Wrong fixture for ' + journey)
  execFileSync('atlas', ['doctor', '--live', ...flags], { stdio: ['ignore', 'ignore', 'inherit'] })
  const paths = new Set(['/'])
  let customIds = false
  for (const { flow } of selected.targets) {
    const source = readFileSync(flow, 'utf8')
    if (source.includes('atlas-')) customIds = true
    const first = parse(source).steps[0]?.open
    if (typeof first === 'string' && first.startsWith('/')) paths.add(first)
  }
  for (const path of paths) await warm(info, path)
  execFileSync('atlas', ['capture', '--journey', journey, ...flags], {
    stdio: 'inherit',
    env: {
      ...runtimeEnv(),
      ATLAS_WEB_ORIGIN: info.web,
      ATLAS_API_ORIGIN: info.api,
      ATLAS_WEB_STATE: info.storage,
      ATLAS_WEB_NATIVE_IDS: customIds ? '0' : '1',
      NODE_OPTIONS: '--require=' + JSON.stringify(resolve('.atlas/fixtures/controls.cjs')),
    },
  })
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      fixture: { type: 'string' },
      worker: { type: 'boolean' },
      'api-only': { type: 'boolean' },
      minutes: { type: 'string' },
      journey: { type: 'string' },
      profile: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(usage)
  const [group, action] = positionals
  if (
    group !== 'env' ||
    positionals.length !== 2 ||
    !['up', 'down', 'status', 'capture', 'reset'].includes(action)
  )
    throw Error(usage)
  const allowed = { up: ['fixture', 'worker', 'api-only', 'minutes'], capture: ['journey', 'profile'] }
  if (Object.keys(values).some((key) => !allowed[action]?.includes(key))) throw Error(usage)
  const minutes = Number(values.minutes ?? 120)
  const fixture = values.fixture ?? 'owner'
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440 || !['owner', 'anon'].includes(fixture))
    throw Error(usage)
  prepare()
  if (action === 'up' || action === 'down') await collectPending()
  const result =
    action === 'up'
      ? await up({ fixture, apiOnly: values['api-only'], worker: values.worker, minutes })
      : await request(action === 'capture' ? 'keep' : action)
  if (result.error) throw Error(result.error)
  if (action === 'capture') return capture(result, values.journey, values.profile)
  if (action === 'reset' && result.phase === 'stopped') throw Error('Start an environment first')
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
