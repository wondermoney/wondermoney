import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import timers from 'node:timers/promises'
import { appPath, captureAndroid, captureTargets, configureDevice, targetFlags, waitForIOS } from './mobile.mjs'

test('one iOS session accepts only distinct signed-out journeys with matching targets', () => {
  const ios = { profile: 'ios', fixture: 'anon' }
  const login = { id: 'sign-in', targets: [ios] }
  const recovery = { id: 'native-recovery', targets: [ios] }
  const batch = [login, recovery]
  const ids = 'sign-in,native-recovery'
  assert.deepEqual(captureTargets(batch, ids, 'ios', 'anon'), [ios, ios])
  assert.throws(() => captureTargets([login], ids, 'ios', 'anon'), /profile/)
  assert.throws(() => captureTargets(batch, 'sign-in,sign-in', 'ios', 'anon'), /distinct/)
  for (const profile of ['android', 'desktop', 'ios,phone'])
    assert.throws(() => captureTargets(batch, ids, profile, 'anon'), /signed-out iOS/)
  assert.throws(() => captureTargets(batch, ids, 'ios', 'owner'), /signed-out iOS/)
  const home = { id: 'overview', targets: [{ ...ios, fixture: 'owner' }] }
  assert.throws(() => captureTargets([login, home], 'sign-in,overview', 'ios', 'anon'), /fixture/)
  assert.deepEqual(captureTargets([home], 'overview', 'ios', 'owner'), home.targets)
})

test('a slow simulator rechecks ownership and retries only the interrupted install or lookup', async (t) => {
  const device = { platform: 'ios', id: 'leased' }
  const app = 'Local.app'
  const waits = []
  t.mock.method(timers, 'setTimeout', async (ms) => waits.push(ms))
  for (const failed of ['install', 'get_app_container']) {
    const calls = []
    let first = true
    await configureDevice(device, 3001, app, {
      verify: (d) => {
        assert.equal(d, device)
        calls.push('verify')
      },
      simctl: async (command, id, ...args) => {
        assert.equal(id, device.id)
        assert.deepEqual(args, command === 'install' ? [app] : ['money.wonder.app', 'app'])
        calls.push(command)
        if (command === failed && first) {
          first = false
          throw Object.assign(
            Error('slow device'),
            command === 'install' ? { timedOut: true } : { stderr: '(domain=NSPOSIXErrorDomain, code=60)' },
          )
        }
      },
    })
    assert.deepEqual(
      calls,
      failed === 'install'
        ? ['verify', 'install', 'verify', 'install', 'get_app_container']
        : ['verify', 'install', 'get_app_container', 'verify', 'get_app_container'],
    )
  }
  assert.deepEqual(waits, [5000, 5000])
})

test('a bad build, a replaced simulator or a second timeout stops setup', async (t) => {
  t.mock.method(timers, 'setTimeout', async () => {})
  for (const mode of ['invalid', 'replaced', 'persistent', 'lookup after retry']) {
    let checks = 0
    const calls = []
    await assert.rejects(
      configureDevice({ platform: 'ios', id: 'leased' }, 3001, 'Local.app', {
        verify: () => {
          if (++checks > 1 && mode === 'replaced') throw Error('changed identity')
        },
        simctl: async (command) => {
          calls.push(command)
          if (mode === 'invalid') throw Error('invalid signature')
          if (mode === 'lookup after retry' && calls.length === 2) return
          throw Object.assign(Error('timeout'), { timedOut: true })
        },
      }),
      mode === 'invalid' ? /signature/ : mode === 'replaced' ? /identity/ : /timeout/,
    )
    assert.equal(checks, mode === 'invalid' ? 1 : 2)
    assert.deepEqual(
      calls,
      mode === 'lookup after retry'
        ? ['install', 'install', 'get_app_container']
        : mode === 'persistent'
          ? ['install', 'install']
          : ['install'],
    )
  }
})

test('hosted iOS waits for slow read-only probes and rechecks the same lease each time', async (t) => {
  const waits = []
  t.mock.method(timers, 'setTimeout', async (ms) => waits.push(ms))
  const info = {
    phase: 'ready',
    device: { id: 'ios-test', platform: 'ios', appInstalled: true },
    api: 'http://127.0.0.1:3001',
    generation: 1,
  }
  const failure = (ios, maestro = true) => {
    const report = { ok: false, required: { xcrun: true, maestro }, checks: { ios } }
    return Object.assign(Error('doctor failed'), { stdout: Buffer.from(JSON.stringify(report)) })
  }
  const slow = failure({ state: 'unchecked' })
  const errors = [
    slow,
    failure({ state: 'detected' }, false),
    failure({ state: 'missing', detail: 'Could not verify money.wonder.app.' }),
  ]
  let checks = 0
  const keep = () => {
    checks++
    return info
  }
  const doctor = () => {
    if (errors.length) throw errors.shift()
    return 'ready'
  }
  assert.equal(await waitForIOS(info, keep, doctor), 'ready')
  assert.equal(checks, 3)
  assert.deepEqual(waits, [15000, 30000, 45000])

  const fail = (error) => () => {
    throw error
  }
  for (const error of [Error('invalid catalog'), failure({ state: 'missing', detail: 'wrong device' })])
    await assert.rejects(waitForIOS(info, keep, fail(error)), error)
  assert.equal(checks, 3)
  await assert.rejects(
    waitForIOS(info, () => ({ ...info, generation: 2 }), fail(slow)),
    /changed/,
  )
  await assert.rejects(waitForIOS(info, keep, fail(slow)), slow)
  assert.equal(checks, 6)
})

test('Android waits for its own missing serial to reattach and fails a capture that lost routes', async (t) => {
  const waits = []
  t.mock.method(timers, 'setTimeout', async (ms) => waits.push(ms))
  const info = {
    phase: 'ready',
    device: { id: 'emulator-5654' },
    api: 'http://127.0.0.1:49152',
    generation: 1,
  }
  const absent = {
    error:
      "Command failed: adb -s emulator-5654 shell getprop sys.boot_completed\nadb: device 'emulator-5654' not found\n",
  }
  const responses = [
    info,
    absent,
    { error: 'adb: device offline' },
    { error: 'adb: device still authorizing' },
    { ...info, repaired: true },
  ]
  let runs = 0
  await assert.rejects(
    captureAndroid(
      info,
      () => responses.shift(),
      () => runs++,
    ),
    /lost during capture/,
  )
  assert.equal(runs, 1)
  assert.equal(responses.length, 0)
  assert.deepEqual(waits.splice(0), [300, 900, 1800])

  const unavailable = [absent, absent, absent, absent]
  await assert.rejects(
    captureAndroid(info, () => unavailable.shift(), assert.fail),
    { message: absent.error },
  )
  assert.equal(unavailable.length, 0)
  assert.deepEqual(waits, [300, 900, 1800])

  for (const error of [
    "adb: device 'emulator-5554' not found",
    'adb: device unauthorized',
    'Android emulator identity changed',
  ]) {
    let checks = 0
    await assert.rejects(
      captureAndroid(
        info,
        () => {
          checks++
          return { error }
        },
        assert.fail,
      ),
      { message: error },
    )
    assert.equal(checks, 1)
  }
})

test('a disconnect after doctor cannot replay a journey or hide its original failure', async () => {
  const info = {
    phase: 'ready',
    device: { id: 'emulator-5554' },
    api: 'http://127.0.0.1:49152',
    generation: 1,
  }
  const recovered = { ...info, repaired: true }
  const responses = [info, { error: 'adb: device offline' }, recovered]
  let runs = 0
  const warnings = []
  const failure = Error('Maestro failed')
  await assert.rejects(
    captureAndroid(
      info,
      () => responses.shift(),
      () => {
        runs++
        throw failure
      },
      (warning) => warnings.push(warning),
    ),
    (error) => error === failure,
  )
  assert.equal(runs, 1)
  assert.equal(responses.length, 0)
  assert.match(warnings[0], /lost during capture/)
  const changed = [info, recovered]
  await assert.rejects(
    captureAndroid(
      info,
      () => changed.shift(),
      () => runs++,
    ),
    /lost during capture/,
  )
  assert.equal(runs, 2)
  for (const invalid of [{ generation: 2 }, { phase: 'stopped' }, { api: 'different' }, { device: {} }])
    await assert.rejects(
      captureAndroid(info, () => ({ ...info, ...invalid }), assert.fail),
      /changed/,
    )
})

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
