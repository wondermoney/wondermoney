// Device identities are generated from a fresh lease owner. Never accept a
// simulator name, AVD path, adb endpoint or PID from a caller as authority.
import { execFile, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { host, runtimeEnv } from './database.mjs'

const execute = promisify(execFile)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function deviceName({ platform, owner, id, pid }) {
  if (typeof owner !== 'string' || !uuid.test(owner) || !['ios', 'android'].includes(platform))
    throw Error('Invalid QA device owner or platform')
  if (pid !== undefined && (!Number.isSafeInteger(pid) || pid <= 0)) throw Error('Invalid emulator PID')
  if (id !== null) {
    const port = Number(/^emulator-(\d{4})$/.exec(id)?.[1])
    const valid = platform === 'ios' ? uuid.test(id) : port >= 5554 && port <= 5682 && port % 2 === 0
    if (typeof id !== 'string' || !valid) throw Error('Invalid QA device ID')
  }
  return 'wm-qa-' + owner
}

async function run(command, args, env = runtimeEnv(), timeout = 30000, input) {
  const result = execute(command, args, { env, timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 })
  if (input) result.child.stdin.end(input)
  return (await result).stdout.trim()
}

// During a cold boot even discovery and shutdown can take longer than the
// default command budget. Keep the same limit as simulator app installation.
const simctl = (...args) => run('xcrun', ['simctl', ...args], runtimeEnv(), 120000)

async function simulator(device) {
  const name = deviceName(device)
  const { devices } = JSON.parse(await simctl('list', 'devices', '--json'))
  const matches = Object.values(devices)
    .flat()
    .filter((d) => d.name === name || d.udid === device.id)
  const [match] = matches
  if (
    matches.length > 1 ||
    (match && (match.name !== name || !uuid.test(match.udid) || (device.id && device.id !== match.udid)))
  )
    throw Error('Simulator identity changed. Refusing to use it.')
  return match
}

async function createSimulator(pending, record) {
  const { runtimes } = JSON.parse(await simctl('list', 'runtimes', '--json'))
  const version = process.env.WM_QA_IOS_RUNTIME
  const runtime = runtimes
    .filter((r) => r.isAvailable && r.name.startsWith('iOS ') && r.supportedDeviceTypes?.some(isPhone))
    .filter((r) => version === undefined || r.name === 'iOS ' + version)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0]
  if (!runtime && version !== undefined) throw Error('The requested WM_QA_IOS_RUNTIME is unavailable')
  if (!runtime) throw Error('Install an iOS simulator runtime with iPhone support in Xcode')
  const phone = runtime.supportedDeviceTypes.find(isPhone)
  if (await simulator(pending)) throw Error('QA simulator name already exists')
  // simctl may finish creating the device before we can persist its UDID.
  record(pending)
  const id = await simctl('create', deviceName(pending), phone.identifier, runtime.identifier)
  const device = { ...pending, id }
  deviceName(device)
  record(device)
  if (!(await simulator(device))) throw Error('New simulator disappeared')
  await simctl('boot', id)
  // A fresh runtime can spend several minutes migrating system data on hosted Macs.
  await run('xcrun', ['simctl', 'bootstatus', id, '-b'], runtimeEnv(), 360000)
  return device
}

function isPhone(type) {
  return type.productFamily === 'iPhone'
}

const avdParent = () => join(homedir(), '.wondermoney', 'qa')
const avdHome = (device) => join(avdParent(), deviceName(device))
const lock = (device) => join(avdParent(), device.id + '.lock')
const serialFile = (device) => join(avdHome(device), '.serial')

function ownsPort(device) {
  try {
    return readlinkSync(lock(device)) === avdHome(device)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

function privateDirectory(path) {
  const info = lstatSync(path)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('Expected a private QA directory at ' + path)
}

function checkAvdHome(device) {
  privateDirectory(avdParent())
  privateDirectory(avdHome(device))
  const serial = serialFile(device)
  if (existsSync(serial) && readFileSync(serial, 'utf8') !== device.id)
    throw Error('Android emulator serial changed. Refusing to use it.')
}

function sdk() {
  const configured = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  const root =
    configured ||
    [
      join(homedir(), 'Library', 'Android', 'sdk'),
      join(homedir(), 'Android', 'Sdk'),
      '/opt/homebrew/share/android-commandlinetools',
    ].find((dir) => existsSync(join(dir, 'emulator', 'emulator')))
  if (!root || !existsSync(join(root, 'emulator', 'emulator')))
    throw Error('Set ANDROID_HOME to a local SDK with the Android emulator installed')
  return root
}

// Use the supervisor's SDK selection for both Atlas doctor and capture.
// In particular, do not switch to a different PATH adb between commands.
export function androidToolPath() {
  const tools = join(sdk(), 'platform-tools')
  return existsSync(join(tools, 'adb')) ? tools + ':' + process.env.PATH : process.env.PATH
}

export function systemImage(root, { platform, arch } = process) {
  const images = join(root, 'system-images')
  const abi = arch === 'arm64' ? 'arm64-v8a' : 'x86_64'
  const requested = process.env.WM_QA_ANDROID_IMAGE
  // On Apple Silicon the API 35 and 36 guests dropped adb reverse routes even
  // during raw screencap. Prefer the verified phone image for local QA only.
  if (
    requested === undefined &&
    platform === 'darwin' &&
    arch === 'arm64' &&
    existsSync(join(images, 'android-33', 'google_apis', abi, 'system.img'))
  )
    return 'system-images;android-33;google_apis;' + abi
  const apis = existsSync(images) ? readdirSync(images).filter((api) => /^android-\d+$/.test(api)) : []
  for (const api of apis.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
    for (const tag of ['google_apis', 'google_apis_playstore', 'default']) {
      const image = ['system-images', api, tag, abi].join(';')
      if (requested !== undefined && requested !== image) continue
      if (existsSync(join(images, api, tag, abi, 'system.img'))) return image
    }
  }
  if (requested !== undefined)
    throw Error(`WM_QA_ANDROID_IMAGE must match an installed ${abi} phone image under ${images}`)
  throw Error('Install an Android phone system image for ' + abi + ' under ' + images)
}

async function emulatorCommand(device, ...args) {
  deviceName(device)
  if (device.platform !== 'android' || !device.id || !ownsPort(device))
    throw Error('Missing Android emulator reservation')
  checkAvdHome(device)
  const path = join(sdk(), 'platform-tools', 'adb')
  return run(
    existsSync(path) ? path : 'adb',
    ['-s', device.id, ...args],
    runtimeEnv(),
    args[0] === 'install' ? 120000 : 5000,
  )
}

// Recheck immediately before each external operation, including installation
// and port reversals. Android serials are reused when an emulator exits.
export async function adb(device, ...args) {
  await checkEmulator(device)
  return emulatorCommand(device, ...args)
}

async function free(port) {
  const server = createServer((socket) => socket.destroy())
  try {
    server.listen(port, host)
    await once(server, 'listening')
    return true
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    return false
  } finally {
    if (server.listening) server.close()
  }
}

async function reserveEmulator(pending, record) {
  // Serialize competing worktrees until the emulator binds both sockets.
  // A non-QA process can still win the race, so also verify the AVD name.
  const start = randomInt(65)
  for (let offset = 0; offset < 65; offset++) {
    const port = 5554 + 2 * ((start + offset) % 65)
    if (!(await free(port)) || !(await free(port + 1))) continue
    const device = { ...pending, id: 'emulator-' + port }
    record(device)
    try {
      symlinkSync(avdHome(device), lock(device))
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      continue
    }
    writeFileSync(serialFile(device), device.id, { flag: 'wx', mode: 0o600 })
    return device
  }
  throw Error('No free Android emulator port pair')
}

async function checkEmulator(device, starting = false) {
  const result = await emulatorCommand(device, 'emu', 'avd', 'name').catch((error) => {
    // Only retry adb exit failures while the console comes online. Ownership
    // failures and missing executables need immediate intervention.
    if (!starting || (!Number.isInteger(error.code) && !error.killed)) throw error
  })
  if (!result && starting) return false
  if (result.split(/\r?\n/)[0] !== deviceName(device))
    throw Error('Android emulator identity changed. Refusing to use it.')
  return true
}

async function createEmulator(pending, record) {
  const root = sdk()
  const image = systemImage(root)
  const name = deviceName(pending)
  const home = avdHome(pending)
  const parent = avdParent()
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  privateDirectory(parent)
  mkdirSync(home, { mode: 0o700 })
  try {
    record(pending)
  } catch (error) {
    rmdirSync(home)
    throw error
  }
  const env = {
    ...runtimeEnv(),
    JAVA_HOME: process.env.JAVA_HOME,
    ANDROID_HOME: root,
    ANDROID_AVD_HOME: home,
    ANDROID_USER_HOME: home,
    ANDROID_EMULATOR_HOME: home,
  }
  const manager = join(root, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
  await run(
    existsSync(manager) ? manager : 'avdmanager',
    ['create', 'avd', '-n', name, '-k', image, '-d', 'pixel_6'],
    env,
    60000,
    'no\n',
  )
  const device = await reserveEmulator(pending, record)
  const child = spawn(
    join(root, 'emulator', 'emulator'),
    [
      '-avd',
      name,
      '-port',
      device.id.slice('emulator-'.length),
      '-no-window',
      '-no-audio',
      '-no-snapshot',
      '-no-boot-anim',
      '-no-metrics',
      '-crash-report-mode',
      'never',
    ],
    { env, stdio: 'ignore', detached: true },
  )
  await once(child, 'spawn')
  child.unref()
  const started = { ...device, pid: child.pid, image }
  record(started)
  const deadline = Date.now() + 180000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw Error('Emulator exited before boot. Check the Android SDK and hardware acceleration.')
    if (await checkEmulator(device, true)) {
      const booted = await emulatorCommand(device, 'shell', 'getprop', 'sys.boot_completed').catch(() => '')
      if (booted === '1') return started
    }
    await delay(1000)
  }
  throw Error('Android emulator boot timed out')
}

export async function allocateDevice(platform, owner, record) {
  if (typeof record !== 'function') throw Error('A device lease writer is required')
  const pending = { platform, owner, id: null }
  deviceName(pending)
  return platform === 'ios' ? createSimulator(pending, record) : createEmulator(pending, record)
}

export async function verifyDevice(device) {
  deviceName(device)
  if (!device.id) throw Error('QA device allocation incomplete')
  if (device.platform === 'ios') {
    if ((await simulator(device))?.state !== 'Booted') throw Error('QA simulator is not booted')
  } else {
    if ((await adb(device, 'shell', 'getprop', 'sys.boot_completed')) !== '1')
      throw Error('QA emulator is not booted')
  }
  return true
}

function running(pid) {
  if (pid === undefined) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
    return false
  }
}

export async function removeDevice(device) {
  deviceName(device)
  if (device.platform === 'ios') {
    const match = await simulator(device)
    if (!match) return
    if (match.state !== 'Shutdown') await simctl('shutdown', match.udid)
    await simctl('delete', match.udid)
    return
  }
  const home = avdHome(device)
  if (!existsSync(home)) return
  checkAvdHome(device)
  if (device.id && ownsPort(device)) {
    const port = Number(device.id.slice('emulator-'.length))
    const deadline = Date.now() + 30000
    let stopping = false
    while (running(device.pid) || !(await free(port))) {
      if (Date.now() >= deadline) throw Error('Cannot confirm emulator shutdown. Retry pnpm wm env down.')
      if (!stopping && (await checkEmulator(device, true))) {
        await emulatorCommand(device, 'emu', 'kill')
        stopping = true
      }
      await delay(500)
    }
    rmSync(lock(device))
  } else if (running(device.pid)) {
    throw Error('Missing Android emulator reservation')
  }
  rmSync(home, { recursive: true })
}
