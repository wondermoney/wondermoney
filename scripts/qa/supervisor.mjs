// One process per worktree. Only its direct children and verified container
// belong to this session. Credentials live in memory and private browser state.
import { createServer } from 'node:net'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { cloneDatabase, provision, verifyDatabase } from './database.mjs'
import { checkWeb, launch, reservePort } from './services.mjs'
import { dir, release, save, socket } from './lease.mjs'
import { seed } from './seed.mjs'

let db, api, web, storage, timer
const services = {}
const options = JSON.parse(process.argv[2])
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
    fixture: options.fixture,
    generation,
    api: api?.url,
    origin: web?.url,
    web: options.apiOnly ? undefined : web?.url,
    worker: !!services.worker,
    storage,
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
  storage = undefined
  await cloneDatabase(db)
  storage = await launch(launchOptions)
  if (stopping) return
  generation++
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
      await stop('worker', 'api', 'web')
      api?.release()
      web?.release()
      try {
        await release(db)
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
      if (action === 'status') {
        if (phase === 'ready') await verifyDatabase(db)
      } else {
        if (phase !== 'ready') throw Error('Environment is ' + phase)
        if (action === 'reset') {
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
        } else if (action === 'keep') arm()
        else throw Error('Unknown environment action')
      }
      client.end(JSON.stringify(status()))
    } catch (error) {
      client.end(JSON.stringify({ error: error.message }))
    }
  })
})

async function main() {
  save()
  server.listen(socket)
  await once(server, 'listening')
  if (!options.apiOnly) checkWeb()
  api = await reservePort()
  web = await reservePort()
  const env = await provision((record) => {
    db = record
    save(db)
  })
  if (stopping) return
  Object.assign(env, { APP_URL: web.url, BETTER_AUTH_URL: api.url, PORT: String(api.port) })
  const account = await seed(db, env, options.fixture)
  if (stopping) return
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
  if (process.connected) process.send(stopping ? { error: 'Startup interrupted' } : status())
  else await shutdown()
} catch (error) {
  console.error(error)
  await shutdown()
  if (process.connected) process.send({ error: error.message })
}
