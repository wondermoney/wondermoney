import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nativeCache } from './native-cache.mjs'

const secret = () => randomBytes(32).toString('hex')
const ios = 'v1-ios-' + secret()
const android = 'v1-android-' + secret()

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'wm-cache-test-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const base = join(temp, 'wm-native-base')
  mkdirSync(join(base, 'WonderMoney.app'), { recursive: true })
  writeFileSync(join(base, 'WonderMoney.app/WonderMoney'), 'simulator binary', { mode: 0o755 })
  writeFileSync(join(base, 'WonderMoney.apk'), 'emulator binary')
  writeFileSync(join(base, 'assets.sha256'), 'asset manifest')
  writeFileSync(join(base, 'unexpected'), 'unrelated file')
  return { temp, base, file: join(temp, 'wm-native.enc') }
}

test('only the selected platform and its asset inventory survive a private cache round trip', async (t) => {
  for (const scope of [ios, android]) {
    const { temp, base, file } = fixture(t)
    const key = secret()
    await nativeCache('save', scope, temp, key)
    rmSync(base, { recursive: true })
    assert(!readFileSync(file).includes('binary'))
    await nativeCache('restore', scope, temp, key)
    assert.deepEqual(readdirSync(base).sort(), [
      scope === ios ? 'WonderMoney.app' : 'WonderMoney.apk',
      'assets.sha256',
    ])
    if (scope === ios) {
      const executable = join(base, 'WonderMoney.app/WonderMoney')
      assert.equal(readFileSync(executable, 'utf8'), 'simulator binary')
      assert(statSync(executable).mode & 0o100)
    } else assert.equal(readFileSync(join(base, 'WonderMoney.apk'), 'utf8'), 'emulator binary')
    assert.equal(readFileSync(join(base, 'assets.sha256'), 'utf8'), 'asset manifest')
  }
})

test('rejects wrong or rotated keys, mismatched native inputs and corrupt archives before extraction', async (t) => {
  const { temp, base, file } = fixture(t)
  const key = secret()
  await nativeCache('save', ios, temp, key)
  rmSync(base, { recursive: true })
  await assert.rejects(nativeCache('restore', ios, temp, secret()))
  await assert.rejects(nativeCache('restore', android, temp, key))
  await assert.rejects(nativeCache('restore', 'v1-ios-' + secret(), temp, key))
  const data = readFileSync(file)
  data[15] ^= 1
  writeFileSync(file, data)
  await assert.rejects(nativeCache('restore', ios, temp, key))
  assert(!existsSync(base))
  assert.deepEqual(readdirSync(temp), ['wm-native.enc'])
})
