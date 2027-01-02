// One process per worktree. Only its direct children and verified container
// belong to this session. Credentials live in memory and private browser state.
import { createServer } from 'node:net'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cloneDatabase, provision, verifyDatabase } from './database.mjs'
import { builtPorts, checkWeb, launch } from './services.mjs'
import { reservePort } from './runtime.mjs'
import { dir, release, save, socket } from './lease.mjs'
import { seed } from './seed.mjs'
import { allocateDevice, verifyDevice } from './devices.mjs'
import { configureDevice, ensureApiRoutes } from './mobile.mjs'
import { stageNativeInvite } from './native-join.mjs'
import { signInOwner } from './owner-sign-in.mjs'

let db, api, web, storage, timer, device
const services = {}
const options = JSON.parse(process.argv[2])
const startedAt = Date.now()
const stats = { timings: {} }
const lifetime = options.minutes * 60000
let phase = 'starting'
let lastActivity
let generation = 0
let stopping
let launchOptions
let operation

function status() {
  if (phase === 'stopped') return { phase }
  return {
    phase,
    ...stats,
    fixture: options.fixture,
    generation,
    api: api?.url,
    origin: web?.url,
    device: device && {
      platform: device.platform,
      id: device.id,
      image: device.image,
      appInstalled: !!options.app,
    },
    web: options.apiOnly ? undefined : web?.url,
    worker: !!services.worker,
    storage,
    phoneStorage: storage && launchOptions.account?.phone ? join(dir, 'storage-phone.json') : undefined,
    databasePort: db?.port,
    expiresAt: lastActivity && new Date(lastActivity + lifetime).toISOString(),
  }
}
function arm() {
  lastActivity = Date.now()
  clearTimeout(timer)
  timer = setTimeout(() => shutdown(), lifetime)
}
async function stop(...names) {
  await Promise.all(
    names.map(async (name) => {
      await services[name]?.stop()
      delete services[name]
    }),
  )
}
async function reset() {
  phase = generation ? 'resetting' : 'starting'
  clearTimeout(timer)
  await stop('worker', 'api')
  rmSync(join(dir, 'storage.json'), { force: true })
  rmSync(join(dir, 'storage-phone.json'), { force: true })
  storage = undefined
  await cloneDatabase(db)
  storage = await launch(launchOptions)
  if (stopping) return
  if (device?.platform === 'android') await ensureApiRoutes(device, api.port)
  generation++
  if (generation === 1) stats.timings.startupMs = Date.now() - startedAt
  phase = 'ready'
  arm()
}

function shutdown() {
  if (!stopping)
    stopping = (async () => {
      phase = 'stopping'
      clearTimeout(timer)
      server.close()
      // Let an in-flight create return its exact ID before trying to remove it.
      await operation?.catch(() => {})
      await stop('worker', 'api', 'web', 'model')
      api?.release()
      web?.release()
      try {
        await release(db, device)
      } finally {
        setTimeout(() => process.exit(), 200).unref()
      }
    })()
  return stopping
}

const server = createServer((client) => {
  client.setTimeout(10000, () => client.destroy())
  client.on('error', () => client.destroy())
  client.once('data', async (data) => {
    client.setTimeout(0)
    try {
      const action = data.toString()
      let repaired
      if (phase === 'ready' && device && ['status', 'keep', 'reset'].includes(action))
        await verifyDevice(device)
      if (action === 'status') {
        if (phase === 'ready') await verifyDatabase(db)
      } else {
        if (phase !== 'ready') throw Error('Environment is ' + phase)
        if (action === 'invite' || action === 'sign-in') {
          if (device?.owner !== db.owner) throw Error('Missing device for the current QA lease')
          phase = 'staging'
          operation = (async () => {
            await verifyDatabase(db)
            if (action === 'invite') await stageNativeInvite(device, launchOptions.account, api.port)
            else await signInOwner({ ...launchOptions, device })
          })()
          try {
            await operation
            if (stopping) throw Error('Native fixture setup interrupted')
            arm()
          } finally {
            if (!stopping) phase = 'ready'
          }
        } else if (action === 'reset') {
          operation = reset()
          try {
            await operation
          } catch (error) {
            await shutdown()
            throw error
          }
        } else if (action === 'down') {
          await shutdown()
          phase = 'stopped'
        } else if (action === 'keep') {
          if (launchOptions.account?.inviteToken)
            throw Error('Run pnpm wm env invite and join on the leased device before capture')
          if (device?.platform === 'android') repaired = await ensureApiRoutes(device, api.port)
          if (phase !== 'ready') throw Error('Environment is ' + phase)
          arm()
        } else throw Error('Unknown environment action')
      }
      client.end(JSON.stringify({ ...status(), repaired, ownerSignedIn: action === 'sign-in' || undefined }))
    } catch (error) {
      client.end(JSON.stringify({ error: error.message }))
    }
  })
})

async function main() {
  save()
  server.listen(socket)
  await once(server, 'listening')
  if (options.warm) {
    const prepare = (args) =>
      execFileSync('pnpm', args, { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600000 })
    if (options.install) prepare(['install', '--frozen-lockfile', '--prefer-offline'])
    prepare(['build:lib'])
  }
  if (!options.apiOnly) checkWeb(options.built ? 'production' : undefined)
  const ports = options.built ? builtPorts() : {}
  api = await reservePort(options.apiPort ?? ports.api)
  web = await reservePort(ports.web)
  const env = await provision((record) => {
    db = record
    save(db)
  }, options.postgres)
  if (stopping) return
  Object.assign(env, { APP_URL: web.url, BETTER_AUTH_URL: api.url, PORT: String(api.port) })
  async function bootDevice() {
    const boot = Date.now()
    device = await allocateDevice(options.device, db.owner, (record) => {
      device = record
      save(db, device)
    })
    await configureDevice(device, api.port, options.app)
    stats.timings.deviceMs = Date.now() - boot
  }
  const prepare = () => seed(db, env, options, stats)
  let account
  if (options.device === 'ios' && options.fixture === 'anon' && !options.warm) {
    // Installation only needs the reserved API port. Join both operations
    // even on failure so shutdown cannot race a late device or seed write.
    const [data, simulator] = await Promise.allSettled([prepare(), bootDevice()])
    if (data.status === 'rejected') throw data.reason
    if (simulator.status === 'rejected') throw simulator.reason
    account = data.value
  } else {
    account = await prepare()
    if (stopping || options.warm) return
    if (options.device) await bootDevice()
  }
  if (stopping) return
  if (device && account) {
    // Never expose credentials in argv or status.
    const { email, password } = account.native ?? account
    stats.nativeLoginFile = join(dir, 'native-login.json')
    writeFileSync(stats.nativeLoginFile, JSON.stringify({ email, password }), { flag: 'wx', mode: 0o600 })
  }
  launchOptions = {
    ...options,
    db,
    api,
    web,
    env,
    account,
    dir,
    services,
    unexpectedExit: (role) => {
      console.error(role + ' stopped unexpectedly')
      void shutdown()
    },
  }
  await reset()
}

if (!process.send) throw Error('Start with pnpm wm env up')
process.on('SIGTERM', () => shutdown())
process.on('SIGINT', () => shutdown())
try {
  operation = main()
  await operation
  if (options.warm && !stopping) {
    await shutdown()
    if (process.connected) process.send({ phase: 'stopped', ...stats })
  } else if (process.connected) process.send(stopping ? { error: 'Startup interrupted' } : status())
  else await shutdown()
} catch (error) {
  console.error(error)
  await shutdown()
  if (process.connected) process.send({ error: error.message })
}
