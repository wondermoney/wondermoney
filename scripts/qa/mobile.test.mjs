import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { appPath, targetFlags } from './mobile.mjs'

test('Atlas selects only the managed device and only passes a web port for web targets', () => {
  const info = { phase: 'ready', device: { platform: 'ios', id: 'owned-simulator' } }
  assert.deepEqual(targetFlags(info, 'ios'), ['--profile', 'ios', '--json', '--ios', 'owned-simulator'])
  assert.throws(() => targetFlags(info, 'ios,android'), /managed device/)
  assert.throws(() => targetFlags({ phase: 'ready' }, 'ios'), /managed device/)
  assert.throws(() => targetFlags(info, 'phone'), /web environment/)
  info.web = 'http://127.0.0.1:49123'
  info.device = { platform: 'android', id: 'emulator-5554' }
  assert.deepEqual(targetFlags(info, 'desktop,android'), [
    '--profile',
    'desktop,android',
    '--json',
    '--web-port',
    '49123',
    '--android',
    'emulator-5554',
  ])
  assert.throws(() => targetFlags(info, 'booted'), /managed device/)
  assert.throws(() => targetFlags({ ...info, phase: 'starting' }, 'android'), /environment/)
})

test('only explicit local test builds matching the platform can be installed', (t) => {
  const dir = mkdtempSync('/tmp/qa-app-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ios = join(dir, 'Local.app')
  const apk = join(dir, 'Local.apk')
  mkdirSync(ios)
  writeFileSync(apk, '')
  assert.equal(appPath('ios', ios), ios)
  assert.equal(appPath('android', apk), apk)
  assert.equal(appPath('ios'), undefined)
  assert.throws(() => appPath(undefined, ios))
  assert.throws(() => appPath('ios', apk))
  assert.throws(() => appPath('android', ios))
  assert.throws(() => appPath('tv'))
})
