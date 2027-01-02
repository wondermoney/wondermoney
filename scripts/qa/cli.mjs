import { fork, execFileSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { runtimeEnv } from './database.mjs'
import { androidToolPath } from './devices.mjs'
import { claim, collectPending, dir, prepare, recover, socket } from './lease.mjs'
import { checkFixtureWorker, fixtureNames, warmupStorage } from './fixtures.mjs'
import { appPath, captureAndroid, captureTargets, targetFlags, waitForIOS } from './mobile.mjs'

const usage = `pnpm wm env up [--fixture NAME] [--worker] [--api-only] [--postgres docker|native] [--api-port PORT] [--minutes 120] [--cold] [--built] [--device ios|android] [--app PATH]
pnpm wm env warm [--postgres docker|native] [--install] [--cold]
pnpm wm env fixtures [--journey ID]
pnpm wm env status | reset | sign-in | invite | down
pnpm wm env capture --journey budget-change [--profile desktop,phone]`

async function up(options) {
  claim()
  const file = openSync(join(dir, 'services.log'), 'wx', 0o600)
  const child = fork(new URL('./supervisor.mjs', import.meta.url), [JSON.stringify(options)], {
    detached: true,
    env: {
      ...runtimeEnv(),
      ...sdkEnv(),
      WM_QA_ANDROID_IMAGE: options.device === 'android' ? process.env.WM_QA_ANDROID_IMAGE : undefined,
      WM_QA_IOS_RUNTIME: options.device === 'ios' ? process.env.WM_QA_IOS_RUNTIME : undefined,
    },
    execArgv: [],
    stdio: ['ignore', file, file, 'ipc'],
  })
  closeSync(file)
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(Error('Supervisor exited. Run pnpm wm env down.')))
    child.once('message', (message) => {
      child.unref()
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
  const storage = warmupStorage(info)
  if (storage) {
    const state = JSON.parse(readFileSync(storage, 'utf8'))
    headers.cookie = state.cookies
      .filter((c) => c.path === '/')
      .map((c) => c.name + '=' + c.value)
      .join('; ')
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

function sdkEnv() {
  const { ANDROID_HOME, ANDROID_SDK_ROOT, JAVA_HOME } = process.env
  return { ANDROID_HOME, ANDROID_SDK_ROOT, JAVA_HOME }
}

async function capture(info, journey, profile = 'desktop,phone') {
  const { parse } = await import('yaml')
  if (!journey) throw Error(usage)
  const flags = targetFlags(info, profile)
  const catalog = JSON.parse(
    execFileSync('atlas', ['catalog', '--journey', journey, '--profile', profile, '--json']),
  )
  const targets = captureTargets(catalog.journeys, journey, profile, info.fixture)
  // Keep doctor and capture in the same store as the caller's runs and baseline.
  const tooling = { ...runtimeEnv(), ...sdkEnv(), ATLAS_HOME: process.env.ATLAS_HOME }
  if (flags.includes('--android')) tooling.PATH = androidToolPath()
  const hostedIOS = profile === 'ios' && process.env.WM_QA_WAIT_FOR_IOS === '1'
  if (hostedIOS) {
    // Ordinary Trazo tool calls have a five-minute deadline.
    tooling.MAESTRO_DRIVER_STARTUP_TIMEOUT = '240000'
    tooling.MAESTRO_OPTS = '-XX:TieredStopAtLevel=1'
  }
  const doctor = () =>
    execFileSync('atlas', ['doctor', '--live', ...flags], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: tooling,
    })
  try {
    if (hostedIOS) await waitForIOS(info, () => request('keep'), doctor)
    else doctor()
  } catch (error) {
    if (error.stdout) console.error(error.stdout.toString())
    throw error
  }
  const captureEnv = {
    ...tooling,
    NODE_OPTIONS: '--require=' + JSON.stringify(resolve('.atlas/fixtures/controls.cjs')),
    ATLAS_FIXTURE_DEVICES: info.fixture !== 'anon' ? info.device?.id : undefined,
    ATLAS_FOREGROUND: ['mfa', 'review-offer', 'joinios', 'joinandroid'].includes(info.fixture)
      ? '1'
      : undefined,
  }
  if (hostedIOS && process.env.WM_QA_IOS_LEASE) {
    if (info.fixture !== 'anon' || !info.device?.appInstalled)
      throw Error('Expected the signed-out simulator')
    captureEnv.WM_QA_IOS_LEASE = process.env.WM_QA_IOS_LEASE
    captureEnv.NODE_OPTIONS += ' --import=' + pathToFileURL(resolve('scripts/qa/native-ios.mjs')).href
  }
  if (flags.includes('--web-port')) {
    const paths = new Set(['/'])
    let customIds = false
    for (const { flow, profile } of targets) {
      if (!['desktop', 'phone'].includes(profile)) continue
      const source = readFileSync(flow, 'utf8')
      if (source.includes('atlas-')) customIds = true
      for (const { open } of parse(source).steps)
        if (typeof open === 'string' && open.startsWith('/') && !open.includes('/auth/complete'))
          paths.add(open)
    }
    for (const path of paths) await warm(info, path)
    Object.assign(captureEnv, {
      ATLAS_WEB_ORIGIN: info.web,
      WM_QA: '1',
      ATLAS_API_ORIGIN: info.api,
      ATLAS_WEB_STATE: info.storage,
      ATLAS_WEB_PHONE_STATE: info.phoneStorage,
      ATLAS_PHONE_VIEWPORT: info.phoneStorage
        ? parse(readFileSync('.atlas/config.yaml', 'utf8')).profiles.phone.viewport.join('x')
        : undefined,
      ATLAS_WEB_NATIVE_IDS: customIds ? '0' : '1',
    })
  }
  const run = () =>
    execFileSync('atlas', ['capture', '--journey', journey, ...flags], { stdio: 'inherit', env: captureEnv })
  if (flags.includes('--android')) return captureAndroid(info, () => request('keep'), run)
  run()
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      fixture: { type: 'string' },
      postgres: { type: 'string' },
      'api-port': { type: 'string' },
      worker: { type: 'boolean' },
      'api-only': { type: 'boolean' },
      cold: { type: 'boolean' },
      built: { type: 'boolean' },
      install: { type: 'boolean' },
      device: { type: 'string' },
      app: { type: 'string' },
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
    !['up', 'warm', 'fixtures', 'down', 'status', 'capture', 'reset', 'sign-in', 'invite'].includes(action)
  )
    throw Error(usage)
  const allowed = {
    up: [
      'fixture',
      'postgres',
      'api-port',
      'worker',
      'api-only',
      'minutes',
      'cold',
      'built',
      'device',
      'app',
    ],
    warm: ['postgres', 'install', 'cold'],
    fixtures: ['journey'],
    capture: ['journey', 'profile'],
  }
  if (Object.keys(values).some((key) => !allowed[action]?.includes(key))) throw Error(usage)
  if (action === 'sign-in' && (process.env.CI || process.env.GITHUB_ACTIONS))
    throw Error('Native owner sign-in is local only')
  if (action === 'fixtures') {
    const rows = readFileSync('.atlas/inventory/matrix.tsv', 'utf8')
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((row) => row.split('\t'))
      .filter((row) => row[1] !== '—') // the row that opens each module
    const manual = [...new Set(rows.map((row) => row[3]))].filter((name) => !fixtureNames.includes(name))
    const targets = values.journey
      ? rows
          .filter((row) => row[1] === values.journey)
          .map(([, journey, profile, fixture, state]) => ({
            journey,
            profile,
            fixture,
            state,
            managed: fixtureNames.includes(fixture),
          }))
      : undefined
    if (targets && !targets.length) throw Error('Unknown journey')
    return console.log(JSON.stringify({ fixtures: fixtureNames, manual, targets }, null, 2))
  }
  const postgres = values.postgres ?? 'docker'
  if (!['docker', 'native'].includes(postgres)) throw Error(usage)
  const port = values['api-port']
  if (port !== undefined && (!/^[1-9]\d{3,4}$/.test(port) || +port < 1024 || +port > 65535 || values.built))
    throw Error(usage)
  const app = appPath(values.device, values.app)
  const minutes = Number(values.minutes ?? 120)
  const fixture = values.fixture ?? 'owner'
  checkFixtureWorker(fixture, values.worker)
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440 || !fixtureNames.includes(fixture))
    throw Error(usage)
  prepare()
  const warm = action === 'warm'
  if (warm || action === 'up' || action === 'down') await collectPending()
  const result =
    warm || action === 'up'
      ? await up({
          fixture,
          postgres,
          apiPort: port === undefined ? undefined : Number(port),
          app,
          device: values.device,
          warm,
          install: values.install,
          cold: values.cold,
          built: values.built,
          apiOnly: warm || values['api-only'],
          worker: values.worker,
          minutes,
        })
      : await request(action === 'capture' ? 'keep' : action)
  if (result.error) throw Error(result.error)
  if (result.repaired) console.error('Restored the QA emulator API mapping before doctor')
  if (action === 'capture') return capture(result, values.journey, values.profile)
  if (['reset', 'sign-in', 'invite'].includes(action) && result.phase === 'stopped')
    throw Error('Start an environment first')
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
