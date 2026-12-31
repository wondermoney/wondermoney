import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { adb, allocateDevice, androidToolPath, removeDevice, systemImage, verifyDevice } from './devices.mjs'
import { configureDevice, ensureApiRoutes } from './mobile.mjs'
import { stageNativeInvite } from './native-join.mjs'

// Hermetic tool shims. Never launch simctl or an SDK on the test host.
function tools(t) {
  const home = mkdtempSync(join(tmpdir(), 'qa-device-'))
  const sdk = join(home, 'sdk')
  const root = join(home, '.wondermoney', 'qa')
  const original = { ...process.env }
  const env = {
    HOME: home,
    PATH: home + ':/usr/bin:/bin',
    ANDROID_HOME: sdk,
    ANDROID_SERIAL: 'personal',
    ADB_SERVER_SOCKET: 'tcp:remote:5037',
  }
  Object.assign(process.env, env)
  delete process.env.WM_QA_ANDROID_IMAGE
  delete process.env.WM_QA_IOS_RUNTIME
  t.after(() => {
    for (const key of [...Object.keys(env), 'WM_QA_ANDROID_IMAGE', 'WM_QA_IOS_RUNTIME']) {
      if (original[key] === undefined) delete process.env[key]
      else process.env[key] = original[key]
    }
    rmSync(home, { recursive: true, force: true })
  })
  assert.equal(homedir(), home)
  function stub(path, script) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '#!/bin/sh\nset -eu\n' + script, { mode: 0o700 })
  }
  return { home, sdk, root, stub, log: () => readFileSync(join(home, 'commands'), 'utf8') }
}

test('invalid owners and selectors can never address a real device', async () => {
  const owner = randomUUID()
  for (const bad of [
    { platform: 'web', owner, id: null },
    { platform: 'ios', owner: '../escape', id: null },
    { platform: 'ios', owner, id: 'booted' },
    { platform: 'android', owner, id: 'personal' },
    { platform: 'android', owner, id: 'emulator-5555' },
    { platform: 'android', owner, id: 'emulator-7778' },
    { platform: 'android', owner, id: 'emulator-5554', pid: -1 },
  ]) {
    await assert.rejects(removeDevice(bad), /Invalid/)
    await assert.rejects(verifyDevice(bad), /Invalid/)
  }
})

test('iOS records before creation and boot, verifies both identities and recovers pending creates', async (t) => {
  const { home, stub, log } = tools(t)
  const owner = randomUUID()
  const id = randomUUID()
  const name = 'wm-qa-' + owner
  const devices = join(home, 'devices')
  const list = (...entries) => writeFileSync(devices, JSON.stringify({ devices: { ios: entries } }))
  list()
  stub(
    join(home, 'xcrun'),
    `
    echo "$*" >> "$HOME/commands"
    case "$2" in
      list)
        if [ "$3" = runtimes ]; then
          echo '{"runtimes":[{"name":"iOS 26","version":"26","identifier":"ios26","isAvailable":true,"supportedDeviceTypes":[{"productFamily":"iPhone","identifier":"iphone"}]}]}'
        else cat "$HOME/devices"; fi ;;
      create)
        test "$3" = '${name}'
        echo '{"devices":{"ios":[{"name":"${name}","udid":"${id}","state":"Booted"}]}}' > "$HOME/devices"
        echo '${id}' ;;
      delete) echo '{"devices":{}}' > "$HOME/devices" ;;
    esac
  `,
  )
  const updates = []
  const device = await allocateDevice('ios', owner, (d) => {
    assert.doesNotMatch(log(), d.id ? /simctl boot/ : /simctl create/)
    updates.push(d)
  })
  assert.deepEqual(updates, [
    { platform: 'ios', owner, id: null },
    { platform: 'ios', owner, id },
  ])
  assert.match(log(), new RegExp('simctl bootstatus ' + id + ' -b'))
  assert(await verifyDevice(device))
  await assert.rejects(allocateDevice('ios', owner, assert.fail), /already exists/)
  list({ name: 'personal', udid: id })
  await assert.rejects(verifyDevice(device), /identity changed/)
  await assert.rejects(removeDevice(device), /identity changed/)
  list({ name, udid: id }, { name, udid: randomUUID() })
  await assert.rejects(removeDevice(updates[0]), /identity changed/)
  assert.doesNotMatch(log(), /shutdown|delete/)
  list({ name, udid: id, state: 'Booted' })
  await removeDevice(updates[0])
  await removeDevice(device)
  assert.deepEqual(
    log()
      .split('\n')
      .filter((cmd) => /shutdown|delete/.test(cmd)),
    ['simctl shutdown ' + id, 'simctl delete ' + id],
  )
})

test('a pinned iOS runtime selects exactly that installed version or fails before creation', async (t) => {
  const { home, stub, log } = tools(t)
  const runtimes = ['18.5', '26.5'].map((version) => ({
    name: 'iOS ' + version,
    version,
    identifier: 'ios' + version,
    isAvailable: true,
    supportedDeviceTypes: [{ productFamily: 'iPhone', identifier: 'iphone' }],
  }))
  stub(
    join(home, 'xcrun'),
    `
    echo "$*" >> "$HOME/commands"
    case "$3" in
      runtimes) echo '${JSON.stringify({ runtimes })}' ;;
      devices) echo '{"devices":{}}' ;;
      *) exit 1 ;;
    esac
  `,
  )
  process.env.WM_QA_IOS_RUNTIME = '18.6'
  await assert.rejects(allocateDevice('ios', randomUUID(), assert.fail), /WM_QA_IOS_RUNTIME/)
  assert.doesNotMatch(log(), /simctl create/)
  process.env.WM_QA_IOS_RUNTIME = '18.5'
  await assert.rejects(
    allocateDevice('ios', randomUUID(), () => {}),
    /simctl create/,
  )
  assert.match(log(), /simctl create .* iphone ios18\.5/)
  delete process.env.WM_QA_IOS_RUNTIME
  await assert.rejects(
    allocateDevice('ios', randomUUID(), () => {}),
    /simctl create/,
  )
  assert.match(log(), /simctl create .* iphone ios26\.5/)
})

const abi = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64'

function androidTools(t) {
  const fixture = tools(t)
  const { sdk, stub } = fixture
  function install(api, tag, arch = abi) {
    const image = join(sdk, 'system-images', 'android-' + api, tag, arch)
    mkdirSync(image, { recursive: true })
    writeFileSync(join(image, 'system.img'), '')
  }
  install(36, 'google_apis_playstore')
  install(35, 'google_apis')
  stub(
    join(sdk, 'cmdline-tools/latest/bin/avdmanager'),
    `
    read answer
    test "$answer" = no
    test "$ANDROID_AVD_HOME" = "$HOME/.wondermoney/qa/$4"
    test "$5" = -k
    test -z "\${WM_QA_ANDROID_IMAGE-}"
    echo "$6" > "$ANDROID_AVD_HOME/image"
    echo "$4" > "$ANDROID_AVD_HOME/name"
  `,
  )
  stub(
    join(sdk, 'emulator/emulator'),
    `
    while [ -d "$ANDROID_AVD_HOME" ] && [ ! -f "$ANDROID_AVD_HOME/stop" ]; do sleep 0.1; done
  `,
  )
  stub(
    join(sdk, 'platform-tools/adb'),
    `
    test "$1" = -s
    test -z "\${ANDROID_SERIAL-}\${ADB_SERVER_SOCKET-}"
    dir="$HOME/.wondermoney/qa/$2.lock"
    echo "$*" >> "$HOME/commands"
    case "$3 $4" in
      'emu avd') cat "$dir/name"; echo OK ;;
      'shell getprop') echo 1 ;;
      'shell -T') test "$5" != ""; cat > "$dir/private-input" ;;
      'reverse --list') if test -f "$dir/routes"; then cat "$dir/routes"; fi ;;
      'reverse --no-rebind') if test ! -f "$dir/drop"; then echo "host-9 $5 $6" >> "$dir/routes"; fi ;;
      'emu kill') touch "$dir/stop" ;;
    esac
  `,
  )
  return { ...fixture, install }
}

test('Apple Silicon prefers the tested Google APIs image when present and honors an explicit pin', (t) => {
  const { sdk, install } = androidTools(t)
  const apple = { platform: 'darwin', arch: 'arm64' }
  const current = 'system-images;android-36;google_apis_playstore;arm64-v8a'
  install(36, 'google_apis_playstore', 'arm64-v8a')
  install(33, 'google_apis_playstore', 'arm64-v8a')
  install(33, 'google_apis', 'x86_64')
  assert.equal(systemImage(sdk, apple), current)
  install(33, 'google_apis', 'arm64-v8a')
  assert.equal(systemImage(sdk, apple), 'system-images;android-33;google_apis;arm64-v8a')
  assert.equal(systemImage(sdk, { platform: 'linux', arch: 'arm64' }), current)
  install(36, 'default', 'x86_64')
  assert.match(systemImage(sdk, { platform: 'darwin', arch: 'x64' }), /android-36;.*;x86_64$/)
  process.env.WM_QA_ANDROID_IMAGE = current
  assert.equal(systemImage(sdk, apple), current)
  process.env.WM_QA_ANDROID_IMAGE = 'system-images;android-34;google_apis;arm64-v8a'
  assert.throws(() => systemImage(sdk, apple), /WM_QA_ANDROID_IMAGE/)
})

test('Android falls back to the newest numeric API and records the image used for the lease', async (t) => {
  const { root, install } = androidTools(t)
  install(9, 'google_apis')
  install(37, 'android-tv')
  const older = 'system-images;android-35;google_apis;' + abi
  const selected = async () => {
    const device = await allocateDevice('android', randomUUID(), () => {})
    try {
      assert.equal(device.image, readFileSync(join(root, device.id + '.lock', 'image'), 'utf8').trim())
      return device.image
    } finally {
      await removeDevice(device)
    }
  }
  assert.equal(await selected(), 'system-images;android-36;google_apis_playstore;' + abi)
  process.env.WM_QA_ANDROID_IMAGE = older
  assert.equal(await selected(), older)
})

test('an invalid Android image fails before creating an AVD, without falling back', async (t) => {
  const { root, install } = androidTools(t)
  const other = abi === 'arm64-v8a' ? 'x86_64' : 'arm64-v8a'
  install(35, 'google_apis', other)
  install(36, 'android-tv')
  for (const image of [
    '',
    '../android-35',
    'system-images;android-34;google_apis;' + abi,
    'system-images;android-36;android-tv;' + abi,
    'system-images;android-35;google_apis;' + other,
  ]) {
    process.env.WM_QA_ANDROID_IMAGE = image
    await assert.rejects(allocateDevice('android', randomUUID(), assert.fail), /WM_QA_ANDROID_IMAGE/)
    assert(!existsSync(root))
  }
})

function invite(platform) {
  return {
    fixture: 'join' + platform,
    email: 'test-' + randomUUID() + '@wonder.money',
    inviteToken: 'a'.repeat(64),
  }
}

test('a native invite can reach only the app cache of its own verified simulator', async (t) => {
  const { home, stub, log } = tools(t)
  const device = { platform: 'ios', id: randomUUID(), owner: randomUUID() }
  const account = invite('ios')
  const data = join(
    home,
    'Library/Developer/CoreSimulator/Devices',
    device.id,
    'data/Containers/Data/Application',
    randomUUID(),
  )
  const cache = join(data, 'Library/Caches')
  const path = join(cache, 'wm-qa-invite.json')
  mkdirSync(cache, { recursive: true })
  const list = JSON.stringify({
    devices: { ios: [{ name: 'wm-qa-' + device.owner, udid: device.id, state: 'Booted' }] },
  })
  stub(
    join(home, 'xcrun'),
    `
    echo "$*" >> "$HOME/commands"
    case "$2" in
      list) echo '${list}' ;;
      get_app_container) test "$3 $4 $5" = "${device.id} money.wonder.app data"; echo "${data}" ;;
    esac
  `,
  )
  await assert.rejects(stageNativeInvite({ ...device, owner: randomUUID() }, account, 49152), /identity/)
  const payload = { origin: 'http://127.0.0.1:49152', platform: 'ios', token: account.inviteToken }
  await stageNativeInvite(device, account, 49152)
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(path)), payload)
  assert(!log().includes(payload.token))
  assert.equal(account.inviteToken, undefined)
  await assert.rejects(stageNativeInvite(device, account, 49152), /fresh native/)
  await assert.rejects(stageNativeInvite(device, invite('ios'), 49152), /EEXIST/)
  rmSync(cache, { recursive: true })
  symlinkSync(home, cache)
  await assert.rejects(stageNativeInvite(device, invite('ios'), 49152), /cache/)
  assert(!existsSync(join(home, 'wm-qa-invite.json')))
})

test('Android delivers invitations only on stdin to run-as on the matching owned emulator', async (t) => {
  const { root, log } = androidTools(t)
  const device = await allocateDevice('android', randomUUID(), () => {})
  const account = invite('android')
  const token = account.inviteToken
  const file = join(root, device.id + '.lock', 'private-input')
  const routes = join(root, device.id + '.lock', 'routes')
  try {
    for (const bad of [
      invite('ios'),
      { ...account, email: 'someone@example.test' },
      { ...account, fixture: 'owner' },
    ])
      await assert.rejects(stageNativeInvite(device, bad, 49152), /fresh native/)
    writeFileSync(routes, 'host-9 tcp:3001 tcp:52000\n')
    await assert.rejects(stageNativeInvite(device, account, 49152), /Conflicting/)
    assert(!existsSync(file))
    writeFileSync(routes, '')
    await stageNativeInvite(device, account, 49152)
    assert.match(readFileSync(routes, 'utf8'), /tcp:3001 tcp:49152/)
    assert.deepEqual(JSON.parse(readFileSync(file)), {
      platform: 'android',
      origin: 'http://127.0.0.1:3001',
      token,
    })
    assert(log().includes('-s ' + device.id + ' shell -T run-as money.wonder.app'))
    assert(!log().includes(token))
    assert(!log().includes(account.email))
  } finally {
    await removeDevice(device)
  }
})

test('Android restores lost QA API routes only on its own emulator, preserving other mappings', async (t) => {
  const { root, log, sdk } = androidTools(t)
  assert.equal(androidToolPath().split(':')[0], join(sdk, 'platform-tools'))
  const device = await allocateDevice('android', randomUUID(), () => {})
  const home = join(root, 'wm-qa-' + device.owner)
  const routes = join(home, 'routes')
  const metro = 'host-9 tcp:8081 tcp:8200\n'
  try {
    writeFileSync(routes, metro)
    await configureDevice(device, 51999)
    assert.equal(
      readFileSync(routes, 'utf8'),
      metro + 'host-9 tcp:51999 tcp:51999\nhost-9 tcp:3001 tcp:51999\n',
    )
    assert.equal(await ensureApiRoutes(device, 51999), false)
    writeFileSync(routes, 'host-9 tcp:51999 tcp:51999\n')
    assert.equal(await ensureApiRoutes(device, 51999), true)
    assert.equal(log().split('--no-rebind').length - 1, 3)
    writeFileSync(routes, 'host-9 tcp:3001 tcp:52000\n')
    await assert.rejects(ensureApiRoutes(device, 51999), /Conflicting/)
    assert.equal(readFileSync(routes, 'utf8'), 'host-9 tcp:3001 tcp:52000\n')
    writeFileSync(routes, '')
    writeFileSync(join(home, 'drop'), '')
    await assert.rejects(ensureApiRoutes(device, 51999), /lost its local API mapping/)
    assert(
      log()
        .trim()
        .split('\n')
        .every((line) => line.startsWith('-s ' + device.id + ' ')),
    )
  } finally {
    await removeDevice(device)
  }
})

test('Android reserves across worktrees and never acts on a reassigned emulator', async (t) => {
  const { root, log } = androidTools(t)
  const owner = randomUUID()
  const home = join(root, 'wm-qa-' + owner)
  let collision, saved
  const device = await allocateDevice('android', owner, (d) => {
    saved = JSON.parse(JSON.stringify(d))
    if (d.id && !collision) {
      collision = join(root, d.id + '.lock')
      symlinkSync('another-worktree', collision)
    }
  })
  assert.deepEqual(saved, device)
  assert.match(device.id, /^emulator-\d+$/)
  assert(await verifyDevice(device))
  const reservation = join(root, device.id + '.lock')
  rmSync(reservation)
  symlinkSync('another-worktree', reservation)
  await assert.rejects(verifyDevice(saved), /reservation/)
  await assert.rejects(removeDevice(saved), /reservation/)
  rmSync(reservation)
  symlinkSync(home, reservation)
  await assert.rejects(removeDevice({ ...saved, id: null }), /serial changed/)
  writeFileSync(join(home, 'name'), 'personal\n')
  await assert.rejects(verifyDevice(saved), /identity changed/)
  await assert.rejects(adb(saved, 'install', 'test.apk'), /identity changed/)
  await assert.rejects(removeDevice(saved), /identity changed/)
  assert.doesNotMatch(log(), /install|kill/)
  writeFileSync(join(home, 'name'), 'wm-qa-' + owner + '\n')
  await removeDevice(saved)
  await removeDevice(saved)
  assert(!existsSync(home))
  assert.equal(readlinkSync(collision), 'another-worktree')
  assert.equal(
    log()
      .split('\n')
      .filter((cmd) => cmd.endsWith('emu kill')).length,
    1,
  )
  for (const cmd of log().trim().split('\n')) assert(cmd.startsWith('-s ' + device.id + ' '))
})

test('interrupted Android setup removes only its private directory and rejects symlinks', async (t) => {
  const { sdk, root, stub } = androidTools(t)
  const owner = randomUUID()
  stub(join(sdk, 'cmdline-tools/latest/bin/avdmanager'), 'read answer; exit 1')
  let pending
  await assert.rejects(
    allocateDevice('android', owner, (d) => {
      pending = d
    }),
    /Command failed/,
  )
  assert.deepEqual(pending, { platform: 'android', owner, id: null })
  const path = join(root, 'wm-qa-' + owner)
  await removeDevice(pending)
  assert(!existsSync(path))
  symlinkSync(sdk, path)
  await assert.rejects(removeDevice(pending), /private QA directory/)
  assert(existsSync(sdk))
})

test('a failed lease write leaves no AVD and a pre-existing directory is never adopted', async (t) => {
  const { root } = androidTools(t)
  const owner = randomUUID()
  const home = join(root, 'wm-qa-' + owner)
  await assert.rejects(
    allocateDevice('android', owner, () => {
      throw Error('lease unavailable')
    }),
    /lease unavailable/,
  )
  assert(!existsSync(home))
  mkdirSync(home, { mode: 0o700 })
  await assert.rejects(allocateDevice('android', owner, assert.fail), { code: 'EEXIST' })
  assert(existsSync(home))
})
