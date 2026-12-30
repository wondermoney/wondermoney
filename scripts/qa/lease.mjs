import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { disposeDatabase } from './database.mjs'
import { removeDevice } from './devices.mjs'

const root = join(homedir(), '.wondermoney', 'qa')
export const workspace = createHash('sha256').update(process.cwd()).digest('hex').slice(0, 20)
export const dir = join(root, workspace)
export const socket = join(dir, 'control.sock')
const record = join(dir, 'lease.json')

export function save(db, device) {
  writeFileSync(record + '.tmp', JSON.stringify({ pid: process.pid, workspace, db, device }), { mode: 0o600 })
  renameSync(record + '.tmp', record)
}

export function prepare() {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (Buffer.byteLength(socket) > 100) throw Error('QA socket path is too long')
  const info = lstatSync(root)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('QA directory must be private: ' + root)
}

export function claim() {
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch (e) {
    if (e.code === 'EEXIST')
      throw Error('Workspace already reserved. Run pnpm wm env status or pnpm wm env down.')
    throw e
  }
  save()
}

export async function release(db, device) {
  if (db && !db.id) {
    // A daemon can complete a create well after its CLI timed out. A late
    // container cannot start on its own. Keep its ownership label for cleanup.
    if (!/^[a-f0-9-]{36}$/.test(db.owner)) throw Error('Invalid container owner')
    writeFileSync(join(root, workspace + '.pending.' + db.owner), '', { mode: 0o600 })
  }
  // An unavailable SDK must not leave the database running or the session on
  // disk. Retain the lease for another down if either cleanup needs a retry.
  rmSync(join(dir, 'storage.json'), { force: true })
  rmSync(join(dir, 'storage-phone.json'), { force: true })
  rmSync(join(dir, 'native-login.json'), { force: true })
  try {
    if (device) {
      if (!db?.owner || db.owner !== device.owner) throw Error('Device does not belong to this lease')
      await removeDevice(device)
    }
  } finally {
    await disposeDatabase(db)
  }
  rmSync(dir, { recursive: true, force: true })
}

export async function collectPending() {
  const prefix = workspace + '.pending.'
  for (const name of readdirSync(root).filter((name) => name.startsWith(prefix))) {
    const owner = name.slice(prefix.length)
    if ((await disposeDatabase({ owner })) || Date.now() - lstatSync(join(root, name)).mtimeMs > 86400000)
      rmSync(join(root, name), { force: true })
  }
}

// A dead supervisor cannot receive "down". Only recover a matching lease whose
// process is gone. Never signal a PID from a file, or search for a service by port.
export async function recover() {
  if (!existsSync(dir)) return
  const info = lstatSync(dir)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('Invalid lease directory')
  const lease = JSON.parse(readFileSync(record, 'utf8'))
  if (lease.workspace !== workspace || !Number.isSafeInteger(lease.pid) || lease.pid <= 0)
    throw Error('Invalid QA lease')
  try {
    process.kill(lease.pid, 0)
  } catch (e) {
    if (e.code !== 'ESRCH') throw e
    mkdirSync(join(dir, 'recovering'))
    try {
      if (JSON.parse(readFileSync(record, 'utf8')).pid !== lease.pid)
        throw Error('Lease changed during recovery')
      await release(lease.db, lease.device)
    } finally {
      rmSync(join(dir, 'recovering'), { recursive: true, force: true })
    }
    return
  }
  throw Error('Supervisor still running. Wait for startup or shutdown to finish.')
}
