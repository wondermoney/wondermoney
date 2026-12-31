// Public-repository caches can be downloaded by forks. Only trusted develop
// runs receive the random cache key. Authenticate before unpacking anything.
import { execFileSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const nonceBytes = 12
const tagBytes = 16

// Archive only the native base and Metro asset manifest. Never include the
// working tree, simulator state, home directory or any capture evidence.
function tar(...args) {
  execFileSync('tar', args, {
    env: { PATH: '/usr/bin:/bin', COPYFILE_DISABLE: '1' },
    stdio: 'ignore',
  })
}

export async function nativeCache(action, scope, temp, secret) {
  if (!/^v\d+-(ios|android)-[0-9a-f]{64}$/.test(scope) || !/^[0-9a-f]{64}$/.test(secret))
    throw Error('Invalid native cache configuration')
  const key = Buffer.from(secret, 'hex')
  const app = scope.includes('-ios-') ? 'WonderMoney.app' : 'WonderMoney.apk'
  const base = join(temp, 'wm-native-base')
  const sealed = join(temp, 'wm-native.enc')
  const work = mkdtempSync(join(temp, 'wm-cache-'))
  const archive = join(work, 'app.tgz')
  try {
    if (action === 'save') {
      tar('-czf', archive, '-C', base, app, 'assets.sha256')
      const nonce = randomBytes(nonceBytes)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(Buffer.from(scope))
      const file = join(work, 'sealed')
      writeFileSync(file, nonce, { mode: 0o600 })
      await pipeline(createReadStream(archive), cipher, createWriteStream(file, { flags: 'a' }))
      appendFileSync(file, cipher.getAuthTag())
      renameSync(file, sealed)
      return
    }
    if (action !== 'restore') throw Error('Unrecognized cache operation')
    const stat = lstatSync(sealed)
    if (!stat.isFile() || stat.size <= nonceBytes + tagBytes) throw Error('Invalid cache entry')
    const nonce = Buffer.alloc(nonceBytes)
    const tag = Buffer.alloc(tagBytes)
    const fd = openSync(sealed, 'r')
    try {
      readSync(fd, nonce, 0, nonce.length, 0)
      readSync(fd, tag, 0, tag.length, stat.size - tagBytes)
    } finally {
      closeSync(fd)
    }
    const decipher = createDecipheriv('aes-256-gcm', key, nonce)
    decipher.setAAD(Buffer.from(scope))
    decipher.setAuthTag(tag)
    await pipeline(
      createReadStream(sealed, { start: nonceBytes, end: stat.size - tagBytes - 1 }),
      decipher,
      createWriteStream(archive, { mode: 0o600 }),
    )
    const restored = join(work, 'restored')
    mkdirSync(restored)
    tar('-xzf', archive, '-C', restored)
    renameSync(restored, base)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [action, scope] = process.argv.slice(2)
  try {
    await nativeCache(action, scope, process.env.RUNNER_TEMP, process.env.WM_NATIVE_QA_CACHE_KEY)
  } catch {
    // Missing, expired or damaged entries must never select stale binaries.
    // Compiling from source is always safe. Keep all tool output private.
    console.warn('::warning::Native build cache unavailable. Using a fresh build.')
    process.exitCode = 1
  }
}
