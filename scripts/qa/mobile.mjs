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
  // Only the newly allocated emulator receives this mapping. Removing the
  // emulator removes the mapping and its private app data.
  await adb(device, 'reverse', 'tcp:' + port, 'tcp:' + port)
  if (app) {
    await adb(device, 'install', app)
    if (!(await adb(device, 'shell', 'pm', 'path', appId)).startsWith('package:'))
      throw Error('Missing WonderMoney on the QA emulator')
  }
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
