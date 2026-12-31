// Native PostgreSQL for runners without Docker. The data and admin socket live
// inside the private workspace lease. Never accept a data path, PID or URL.
import { execFile } from 'node:child_process'
import { appendFileSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { dir, host, reservePort, runtimeEnv } from './runtime.mjs'

const execute = promisify(execFile)
const data = join(dir, 'pg')
const pidFile = join(data, 'postmaster.pid')

function privateDirectory(path) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Expected a private QA Postgres directory')
  return realpathSync(path)
}

function run(cmd, args, env = runtimeEnv()) {
  return execute(cmd, args, { env, timeout: 90000 })
}

// Only management tools use the private Unix socket. The API connects over
// password-authenticated TCP on loopback, exactly as with the Docker provider.
export function nativeEnv(db) {
  return { ...runtimeEnv(), PGHOST: privateDirectory(data), PGPORT: String(db.port), PGUSER: 'postgres' }
}

export function nativeCommand(db, cmd, args) {
  return run(cmd, args, nativeEnv(db))
}

export async function verifyNative(db) {
  privateDirectory(dir)
  const path = privateDirectory(data)
  const info = lstatSync(pidFile)
  if (!info.isFile() || info.uid !== process.getuid()) throw Error('Invalid Postgres PID file')
  const [pid, directory, started, port] = readFileSync(pidFile, 'utf8').split('\n')
  if (
    !/^[a-f0-9-]{36}$/.test(db.owner) ||
    db.id !== 'qa-' + db.owner ||
    directory !== path ||
    port !== db.port ||
    !/^[1-9]\d{3,4}$/.test(port) ||
    !/^[1-9]\d*$/.test(pid) ||
    (db.pid && (db.pid !== pid || db.started !== started))
  )
    throw Error('Native Postgres identity changed')

  const { stdout } = await nativeCommand(db, 'psql', [
    '-XAtw',
    '-d',
    'postgres',
    '-c',
    "SELECT current_setting('cluster_name'), current_setting('data_directory'), current_setting('listen_addresses'), current_setting('port')",
  ])
  if (stdout.trim() !== [db.id, path, host, port].join('|')) throw Error('Wrong native Postgres server')
  return port
}

export async function createNative(record, owner, password) {
  privateDirectory(dir)
  const { stdout } = await run('postgres', ['--version'])
  if (!/^postgres \(PostgreSQL\) 18\./.test(stdout)) throw Error('Put PostgreSQL 18 tools on PATH')
  const pwfile = join(dir, 'init-password')
  writeFileSync(pwfile, password + '\n', { flag: 'wx', mode: 0o600 })
  try {
    await run('initdb', [
      '-D',
      data,
      '-U',
      'postgres',
      '--locale=C',
      '--encoding=UTF8',
      '--auth-host=scram-sha-256',
      '--auth-local=trust',
      '--pwfile=' + pwfile,
    ])
  } finally {
    rmSync(pwfile, { force: true })
  }

  const path = privateDirectory(data)
  if (Buffer.byteLength(join(path, '.s.PGSQL.65535')) > 103) throw Error('QA Postgres socket path too long')
  const { port, release } = await reservePort()
  const db = {
    provider: 'native',
    owner,
    id: 'qa-' + owner,
    port: String(port),
    image: 'native-' + stdout.trim(),
  }
  try {
    // The server changes directory to PGDATA before opening its socket.
    appendFileSync(
      join(path, 'postgresql.conf'),
      "\ncluster_name = '" +
        db.id +
        "'\nport = " +
        port +
        "\nlisten_addresses = '" +
        host +
        "'\nunix_socket_directories = '.'\n",
    )
    record(db)
  } finally {
    release()
  }
  await run('pg_ctl', ['-D', path, '-l', join(dir, 'postgres.log'), '-w', 'start'])
  const [pid, , started] = readFileSync(pidFile, 'utf8').split('\n')
  Object.assign(db, { pid, started })
  record(db)
  await verifyNative(db)
  await nativeCommand(db, 'createdb', ['wm_seed'])
  return db.port
}

export async function stopNative(db) {
  if (!lstatSync(pidFile, { throwIfNoEntry: false })) return
  await verifyNative(db)
  await run('pg_ctl', ['-D', privateDirectory(data), '-m', 'fast', '-w', 'stop'])
  return true
}
