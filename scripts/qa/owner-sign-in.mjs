import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { androidToolPath, verifyDevice } from './devices.mjs'
import { ensureApiRoutes } from './mobile.mjs'
import { runtimeEnv } from './runtime.mjs'

const appId = 'money.wonder.app'
const request = 'wm-qa-owner.json'
const result = 'wm-qa-owner.result'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

// Keep secrets out of process arguments, logs, shared storage and UI automation.
// The only storage accessible here is the installed app's cache on the lease.
function simulator(device) {
  const simctl = (...args) =>
    execFileSync('xcrun', ['simctl', ...args], {
      env: runtimeEnv(),
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30000,
    }).trim()
  const data = simctl('get_app_container', device.id, appId, 'data')
  const root = join(realpathSync(homedir()), 'Library/Developer/CoreSimulator/Devices', device.id)
  const cache = join(root, 'data/Containers/Data/Application', basename(data), 'Library/Caches')
  if (!uuid.test(basename(data)) || realpathSync(join(data, 'Library/Caches')) !== cache)
    throw Error('Expected the leased simulator app cache')
  const file = join(cache, request)
  const reply = join(cache, result)
  return {
    stage(payload) {
      if (existsSync(reply)) throw Error('Unexpected owner receipt')
      writeFileSync(file, payload, { flag: 'wx', mode: 0o600 })
    },
    launch: () => simctl('launch', '--terminate-running-process', device.id, appId),
    receipt() {
      if (!existsSync(reply)) return ''
      const info = lstatSync(reply)
      if (!info.isFile() || info.size > 80) throw Error('Invalid owner receipt')
      return readFileSync(reply, 'utf8')
    },
    clear() {
      rmSync(file, { force: true })
      rmSync(reply, { force: true })
    },
  }
}

function emulator(device) {
  const shell = (command, input) =>
    execFileSync('adb', ['-s', device.id, 'shell', '-T', command], {
      env: { ...runtimeEnv(), PATH: androidToolPath() },
      encoding: 'utf8',
      input,
      stdio: 'pipe',
      timeout: 30000,
    }).trim()
  // Only a debuggable, disposable local build can use run-as.
  const runAs = (command, input) =>
    shell(`run-as ${appId} sh -c 'set -e; umask 077; test ! -L cache; ${command}'`, input)
  const file = 'cache/' + request
  const reply = 'cache/' + result
  return {
    stage(payload) {
      runAs(
        `mkdir -p cache; test ! -L ${file}; test ! -L ${reply}; test ! -e ${reply}; set -C; cat > ${file}`,
        payload,
      )
    },
    launch({ foreground }) {
      // The private sign-in entry never draws a frame. Wait for its
      // one-time receipt below, and wait for an Activity only on reopen.
      const output = shell(`am start -S ${foreground ? '-W ' : ''}-n ${appId}/.MainActivity`)
      const expected = foreground ? /^Status: ok$/m : /^Starting: Intent/m
      if (!expected.test(output) || /^Error/m.test(output)) throw Error('Owner app failed to launch')
    },
    receipt: () => runAs(`test ! -L ${reply}; if test -f ${reply}; then head -c 80 ${reply}; fi`),
    clear: () => runAs(`rm -f ${file} ${reply}`),
  }
}

export async function signInOwner(
  { app, account, fixture, device, db, api },
  {
    verify = verifyDevice,
    route = ensureApiRoutes,
    open = device?.platform === 'ios' ? simulator : emulator,
    wait = sleep,
  } = {},
) {
  if (
    fixture !== 'owner' ||
    !app ||
    !uuid.test(db?.owner) ||
    device?.owner !== db.owner ||
    !['ios', 'android'].includes(device.platform) ||
    !/^test-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@wonder\.money$/.test(account?.email) ||
    typeof account.password !== 'string' ||
    !account.password ||
    !Number.isInteger(api?.port) ||
    api.port < 1024 ||
    api.port > 65535 ||
    api.url !== 'http://127.0.0.1:' + api.port
  )
    throw Error('Start a local owner lease with --device and --app first')
  const platform = device.platform
  const origin = platform === 'ios' ? api.url : 'http://127.0.0.1:3001'
  const nonce = randomBytes(32).toString('hex')
  let stage = 'checking the leased device and API mapping'
  try {
    await verify(device)
    if (platform === 'android') await route(device, api.port)
    stage = 'preparing the private app cache'
    const channel = open(device)
    const { email, password } = account
    await verify(device)
    const expires = Date.now() + 120000
    channel.stage(JSON.stringify({ platform, origin, nonce, expires, email, password }))
    try {
      stage = 'starting the local sign-in build'
      await verify(device)
      channel.launch({ foreground: false })
      stage = 'waiting for the owner session'
      for (;;) {
        await wait(1000)
        await verify(device)
        const reply = channel.receipt()
        if (Date.now() >= expires) throw Error('Sign-in timed out')
        if (!reply) continue
        stage = 'checking the owner session'
        if (reply !== nonce + ':ready') throw Error('Invalid owner receipt')
        break
      }
    } finally {
      await verify(device)
      channel.clear()
    }
    stage = 'reopening WonderMoney'
    await verify(device)
    if (platform === 'android') await route(device, api.port)
    channel.launch({ foreground: true })
  } catch {
    // Platform tool errors may include details of the private handoff.
    throw Error('Owner sign-in failed while ' + stage)
  }
}
