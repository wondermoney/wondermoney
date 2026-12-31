// Only cache the immutable synthetic seed. No reviewer, API or worker has
// touched it at this point. Each restore targets a new private database.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runtimeEnv, verifyDatabase } from './database.mjs'
import { nativeEnv } from './native-postgres.mjs'

const cache = join(homedir(), '.wondermoney', 'qa-templates')
const limit = 128 * 1024 * 1024
const digest = (data) => createHash('sha256').update(data).digest()
const archiveDigest = (key, data) => createHash('sha256').update(key).update(data).digest()

export function templateKey(image, date = new Date(), cwd = process.cwd()) {
  // Seeders depend on today's date, auth code and shared libraries. Include
  // edits and untracked source even when the branch commit hasn't changed.
  const hash = createHash('sha256')
  hash.update(JSON.stringify(['wm-seed-v1', date.toISOString().slice(0, 10), image, process.version]))
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-co',
      '--exclude-standard',
      '-z',
      '--',
      'apps/api/src',
      'apps/api/*.json',
      'apps/api/*.ts',
      'apps/api/scripts',
      'packages/shared/lib',
      'packages/react-email/src',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      '.pnpmfile.cjs',
      'patches',
      'scripts/qa/database.mjs',
      'scripts/qa/native-postgres.mjs',
      'scripts/qa/seed.mjs',
      'scripts/qa/template.mjs',
    ],
    { cwd, encoding: 'utf8', env: runtimeEnv(), maxBuffer: 8 * 1024 * 1024 },
  )
  for (const name of files.split('\0').filter(Boolean).sort()) {
    const path = join(cwd, name)
    if (!existsSync(path)) continue
    if (!lstatSync(path).isFile()) throw Error('Unsupported template input: ' + name)
    hash.update(name + '\0').update(digest(readFileSync(path)))
  }
  return hash.digest('hex')
}

function safeDir() {
  mkdirSync(cache, { recursive: true, mode: 0o700 })
  const info = lstatSync(cache)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('QA template directory must be private')
  // Only collect our own old cache entries. Never follow a symlink.
  for (const name of readdirSync(cache)) {
    if (!/^[a-f0-9]{64}\.dump(\.[a-f0-9-]{36})?$/.test(name)) continue
    const path = join(cache, name)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat?.isFile() && stat.uid === process.getuid() && Date.now() - stat.mtimeMs > 86400000)
      rmSync(path, { force: true })
  }
}

async function transfer(db, write, path) {
  await verifyDatabase(db)
  const native = db.provider === 'native'
  const tool = write ? 'pg_dump' : 'pg_restore'
  const flags = write
    ? ['-U', 'postgres', '-Fc', '--no-owner', '--no-acl', 'wm_seed']
    : ['-U', 'postgres', '--single-transaction', '--no-owner', '--no-acl', '-d', 'wm_seed']
  const args = native ? flags : ['exec', ...(write ? [] : ['-i']), db.id, tool, ...flags]
  const child = spawn(native ? tool : 'docker', args, {
    env: native ? nativeEnv(db) : runtimeEnv(),
    timeout: 180000,
    killSignal: 'SIGKILL',
    stdio: write ? ['ignore', path, 'ignore'] : [path, 'ignore', 'ignore'],
  })
  const [code] = await once(child, 'close')
  if (code !== 0)
    throw Error(write ? 'QA template export failed' : 'QA template restore failed. Run up --cold to rebuild.')
}

export async function restoreSeed(db, cold, build) {
  safeDir()
  const key = templateKey(db.image)
  const target = join(cache, key + '.dump')
  if (!cold) {
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (stat) {
      if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077)
        throw Error('Unsafe QA template')
      if (stat.size > 32 && stat.size <= limit) {
        const fd = openSync(target, 'r')
        try {
          const content = Buffer.alloc(stat.size)
          if (readSync(fd, content, 0, stat.size, 0) !== stat.size) throw Error('Incomplete QA template')
          if (content.subarray(0, 32).equals(archiveDigest(key, content.subarray(32)))) {
            // Skip the checksum on the exact descriptor that was verified.
            readSync(fd, Buffer.alloc(32))
            await transfer(db, false, fd)
            return 'hit'
          }
        } finally {
          closeSync(fd)
        }
      }
    }
  }
  await build()
  if (templateKey(db.image) !== key)
    throw Error('QA inputs changed during seeding. Retry after edits finish.')
  const temp = target + '.' + randomUUID()
  const fd = openSync(temp, 'wx+', 0o600)
  try {
    writeSync(fd, Buffer.alloc(32))
    await transfer(db, true, fd)
    const size = lstatSync(temp).size
    if (size <= 32 || size > limit) throw Error('Invalid QA template size')
    writeSync(fd, archiveDigest(key, readFileSync(temp).subarray(32)), 0, 32, 0)
    renameSync(temp, target)
  } finally {
    closeSync(fd)
    rmSync(temp, { force: true })
  }
  return 'built'
}
