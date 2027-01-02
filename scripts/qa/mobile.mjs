import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import timers from 'node:timers/promises'
import { promisify } from 'node:util'
import { runtimeEnv } from './database.mjs'
import { adb, verifyDevice } from './devices.mjs'

const execute = promisify(execFile)
const appId = 'money.wonder.app'

export function appPath(platform, value) {
  if (platform !== undefined && !['ios', 'android'].includes(platform))
    throw Error('Use --device ios or --device android')
  if (value === undefined) return
  if (!platform) throw Error('--app requires --device')
  const path = resolve(value)
  const info = statSync(path)
  if (
    platform === 'ios'
      ? !(info.isDirectory() && path.endsWith('.app'))
      : !(info.isFile() && path.endsWith('.apk'))
  )
    throw Error('Supply an iOS simulator .app directory or Android .apk file')
  return path
}

const iosCommand = (...args) => execute('xcrun', ['simctl', ...args], { env: runtimeEnv(), timeout: 120000 })

export async function configureDevice(
  device,
  port,
  app,
  { verify = verifyDevice, simctl = iosCommand } = {},
) {
  await verify(device)
  if (device.platform === 'ios') {
    if (!app) return
    // bootstatus can finish before the installation service is responsive.
    // Share one retry. A slow read-back must never trigger a second install.
    let retried = false
    async function run(command, ...args) {
      try {
        await simctl(command, device.id, ...args)
      } catch (error) {
        const timeout = error.timedOut === true || /NSPOSIXErrorDomain, code=60\b/.test(error.stderr)
        if (retried || !timeout) throw error
        retried = true
        await timers.setTimeout(5000)
        await verify(device)
        await simctl(command, device.id, ...args)
      }
    }
    await run('install', app)
    await run('get_app_container', appId, 'app')
    return
  }
  if (app) {
    await adb(device, 'install', app)
    if (!(await adb(device, 'shell', 'pm', 'path', appId)).startsWith('package:'))
      throw Error('Missing WonderMoney on the QA emulator')
  }
  await ensureApiRoutes(device, port)
}

// A transport reconnect drops adb reverse entries even when the same AVD
// comes back. Keep the ephemeral URL and the local build's loopback default
// on this emulator only. Never replace another mapping, even in a race.
export async function ensureApiRoutes(device, port) {
  const target = 'tcp:' + port
  const sources = new Set([target, 'tcp:3001'])
  async function missing() {
    const routes = await adb(device, 'reverse', '--list')
    const absent = new Set(sources)
    for (const row of routes.split(/\r?\n/)) {
      const [, source, destination] = row.trim().split(/\s+/)
      if (!sources.has(source)) continue
      if (destination !== target) throw Error('Conflicting Android API mapping on ' + source)
      absent.delete(source)
    }
    return absent
  }
  const absent = await missing()
  for (const source of absent) await adb(device, 'reverse', '--no-rebind', source, target)
  if (absent.size && (await missing()).size) throw Error('Android lost its local API mapping')
  return absent.size > 0
}

function sameDevice(info, current) {
  if (current.error) throw Error(current.error)
  if (
    current.phase !== 'ready' ||
    current.device?.id !== info.device.id ||
    current.api !== info.api ||
    current.generation !== info.generation
  )
    throw Error('QA environment changed during device capture')
  return current.repaired
}

// On cold hosted Macs, bootstatus can finish while the simulator is still
// too slow for Atlas's five-second simctl probes. Only poll live doctor,
// never a capture. Require the exact installed device throughout the wait.
export async function waitForIOS(info, keep, doctor) {
  const waits = [15000, 30000, 45000]
  for (;;) {
    try {
      return await doctor()
    } catch (error) {
      if (!waits.length || !info.device?.appInstalled) throw error
      let report
      try {
        report = JSON.parse(error.stdout)
      } catch {
        throw error
      }
      const probe = report?.checks?.ios
      const slowDevice =
        probe?.state === 'unchecked' ||
        (probe?.state === 'missing' && probe.detail?.startsWith('Could not verify ' + appId))
      const slowMaestro = report?.required?.maestro === false && !report.maestro
      if (
        report?.ok !== false ||
        report.required?.xcrun !== true ||
        (report.required.maestro !== true && !slowMaestro) ||
        !(slowDevice || (slowMaestro && probe?.state === 'detected'))
      )
        throw error
      await timers.setTimeout(waits.shift())
      sameDevice(info, await keep())
    }
  }
}

// ADB can disconnect while Maestro starts, after a successful doctor. Retry
// only the identity and routing check. The flow may already have written data.
export async function captureAndroid(info, keep, capture, warn = console.error) {
  async function check() {
    let current = await keep()
    // A reconnect can briefly remove the serial or leave ADB negotiating.
    // An unauthorized device or failed ownership check must stop immediately.
    const transient = [
      'device offline',
      'device still authorizing',
      "device '" + info.device.id + "' not found",
    ]
    for (const wait of [300, 900, 1800]) {
      if (!transient.some((message) => current.error?.includes(message))) break
      await timers.setTimeout(wait)
      current = await keep()
    }
    return sameDevice(info, current)
  }
  if (await check()) warn('Restored the QA emulator API mapping after doctor')
  let failure
  try {
    await capture()
  } catch (error) {
    failure = error
  }
  try {
    if (await check())
      throw Error('Restored an API mapping lost during capture. Check app state and writes before repeating.')
  } catch (error) {
    if (!failure) throw error
    warn(error.message)
  }
  if (failure) throw failure
}

// A single iOS Trazo session can reset between anonymous flows. Web warmup
// and Android route checks still apply to one journey at a time.
export function captureTargets(catalog, journey, profile, fixture) {
  const ids = journey.split(',')
  if (new Set(ids).size !== ids.length) throw Error('Use distinct journey IDs')
  if (ids.length > 1 && (profile !== 'ios' || fixture !== 'anon'))
    throw Error('Only signed-out iOS journeys can share a capture')
  return ids.flatMap((id) => {
    const selected = catalog.find((j) => j.id === id)
    if (!selected || !profile.split(',').every((p) => selected.targets.some((t) => t.profile === p)))
      throw Error('Missing requested profile for ' + id)
    if (!selected.targets.every((t) => t.fixture === fixture)) throw Error('Wrong fixture for ' + id)
    return selected.targets
  })
}

export function targetFlags(info, profile) {
  if (info.phase !== 'ready') throw Error('Start a QA environment first')
  const profiles = profile.split(',')
  const web = profiles.some((p) => ['phone', 'desktop'].includes(p))
  if (web && !info.web) throw Error('Start a web environment first')
  const flags = ['--profile', profile, '--json']
  if (web) flags.push('--web-port', new URL(info.web).port)
  for (const name of new Set(profiles)) {
    if (['desktop', 'phone'].includes(name)) continue
    if (!['ios', 'android'].includes(name) || !info.device?.id || name !== info.device.platform)
      throw Error('Requested profile does not match the managed device')
    flags.push('--' + name, info.device.id)
  }
  return flags
}
