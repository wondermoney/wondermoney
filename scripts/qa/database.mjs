// A stack owns one local Postgres instance. Never consume a configured database URL.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { createNative, stopNative, verifyNative, nativeCommand } from './native-postgres.mjs'
import { host, runtimeEnv } from './runtime.mjs'

export { host, runtimeEnv }

const label = 'money.wonder.qa'
const execute = promisify(execFile)
const secret = () => randomBytes(32).toString('hex')

export function databaseEnv(port, password) {
  return {
    ...runtimeEnv(),
    DOTENV_CONFIG_PATH: '/dev/null',
    APP_ENV: 'development',
    DB_HOST: host,
    DB_PORT: String(port),
    DB_USERNAME: 'postgres',
    DB_PASSWORD: password,
    DB_DATABASE: 'wm_seed',
    MIKRO_ORM_MIGRATIONS_SNAPSHOT: 'false',
    BETTER_AUTH_SECRET: secret(),
    EMAIL_OPT_OUT_SIGNING_SECRET: secret(),
    ADMIN_API_KEY: secret(),
    INTERNAL_SERVICE_API_KEY: secret(),
    CREDENTIAL_ENCRYPTION_KEY_V1: randomBytes(32).toString('base64'),
    SEED_ADMIN_PASSWORD: secret(),
    SEED_DEMO_PASSWORD: secret(),
    SEED_EMPTY_PASSWORD: secret(),
  }
}

async function docker(args, variables = {}) {
  const { stdout } = await execute('docker', args, {
    env: { ...runtimeEnv(), ...variables },
    encoding: 'utf8',
    timeout: 300000,
    killSignal: 'SIGKILL',
  })
  return stdout.trim()
}

async function localDocker() {
  const endpoint = await docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
  if (!endpoint.startsWith('unix://')) throw Error('Select a local Docker context with a Unix socket')
}

function verifyOwner(info, { id, owner }) {
  if (!/^[a-f0-9]{64}$/.test(id) || info.Id !== id || !owner || info.Config?.Labels?.[label] !== owner)
    throw Error('Container identity changed. Refusing to use it.')
}

export function verifyContainer(info, db) {
  verifyOwner(info, db)
  const bindings = info.NetworkSettings?.Ports?.['5432/tcp']
  if (
    !info.State?.Running ||
    bindings?.length !== 1 ||
    bindings[0].HostIp !== host ||
    !/^[1-9][0-9]{0,4}$/.test(bindings[0].HostPort) ||
    (db.port && bindings[0].HostPort !== db.port)
  ) {
    throw Error('Container identity or loopback binding changed. Refusing to use it.')
  }
  return bindings[0].HostPort
}

export async function verifyDatabase(db) {
  if (db.provider === 'native') return verifyNative(db)
  await localDocker()
  return verifyContainer(JSON.parse(await docker(['inspect', '--type', 'container', db.id]))[0], db)
}

export async function provision(record, provider = 'docker') {
  const owner = randomUUID()
  const password = secret()
  if (provider === 'native') {
    const port = await createNative(record, owner, password)
    return databaseEnv(port, password)
  }
  if (provider !== 'docker') throw Error('Unknown Postgres provider')
  await localDocker()
  const db = { owner }
  record(db)
  db.id = await docker(
    [
      'create',
      '--rm',
      '--label',
      label + '=' + owner,
      '--publish',
      host + '::5432',
      '--env',
      'POSTGRES_PASSWORD',
      '--env',
      'POSTGRES_DB=wm_seed',
      '--tmpfs',
      '/var/lib/postgresql:rw,size=1g',
      'postgres:18-alpine',
    ],
    { POSTGRES_PASSWORD: password },
  )
  record(db)
  await docker(['start', db.id])
  db.port = await verifyDatabase(db)
  db.image = await docker(['inspect', '--type', 'container', '--format', '{{.Image}}', db.id])
  if (!/^sha256:[a-f0-9]{64}$/.test(db.image)) throw Error('Cannot identify the Postgres image')
  record(db)
  for (let i = 0; i < 100; i++) {
    try {
      await docker(['exec', db.id, 'pg_isready', '-h', host, '-U', 'postgres', '-d', 'wm_seed'])
      return databaseEnv(db.port, password)
    } catch {
      await delay(250)
    }
  }
  throw Error('Postgres did not become ready')
}

export async function cloneDatabase(db) {
  await verifyDatabase(db)
  // Only reset the working copy. No service ever connects to the seeded template.
  const run = (tool, ...args) =>
    db.provider === 'native'
      ? nativeCommand(db, tool, args)
      : docker(['exec', db.id, tool, '-U', 'postgres', ...args])
  await run('dropdb', '--if-exists', '--force', 'wm_work')
  await run('createdb', '--template', 'wm_seed', 'wm_work')
}

export async function disposeDatabase(db) {
  if (!db) return
  if (db.provider === 'native') return stopNative(db)
  await localDocker()
  if (!/^[a-f0-9-]{36}$/.test(db.owner)) throw Error('Invalid container owner')
  const id = await docker(['ps', '-a', '--no-trunc', '-q', '--filter', 'label=' + label + '=' + db.owner])
  if (!id) return
  if (!/^[a-f0-9]{64}$/.test(id) || (db.id && db.id !== id)) throw Error('Container identity changed')
  const info = JSON.parse(await docker(['inspect', '--type', 'container', id]))[0]
  verifyOwner(info, { id, owner: db.owner })
  if (info.State.Running) verifyContainer(info, { ...db, id })
  await docker(['rm', '--force', id])
  return true
}
