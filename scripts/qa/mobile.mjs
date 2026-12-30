import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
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

export async function configureDevice(device, port, app) {
  await verifyDevice(device)
  if (device.platform === 'ios') {
    if (!app) return
    const run = (...args) => execute('xcrun', ['simctl', ...args], { env: runtimeEnv(), timeout: 120000 })
    await run('install', device.id, app)
    await run('get_app_container', device.id, appId, 'app')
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
