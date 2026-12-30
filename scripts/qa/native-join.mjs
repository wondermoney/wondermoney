import { execFileSync } from 'node:child_process'
import { realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { runtimeEnv } from './database.mjs'
import { androidToolPath, verifyDevice } from './devices.mjs'
import { ensureApiRoutes } from './mobile.mjs'

const app = 'money.wonder.app'
const file = 'wm-qa-invite.json'

// The supervisor holds the token out of lease files, status, device links
// and command arguments. Stage it once after installing the disposable build.
export async function stageNativeInvite(device, account, port) {
  if (
    !device ||
    !['ios', 'android'].includes(device.platform) ||
    account?.fixture !== 'join' + device.platform ||
    !/^test-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@wonder\.money$/.test(account.email) ||
    !/^[a-f0-9]{64}$/.test(account.inviteToken) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw Error('Expected a fresh native invitation on the matching QA device')

  const platform = device.platform
  const origin = 'http://127.0.0.1:' + (platform === 'ios' ? port : 3001)
  const input = JSON.stringify({ platform, origin, token: account.inviteToken })
  await verifyDevice(device)
  const env = runtimeEnv()
  if (platform === 'ios') {
    const data = execFileSync('xcrun', ['simctl', 'get_app_container', device.id, app, 'data'], {
      env,
      encoding: 'utf8',
      timeout: 10000,
    }).trim()
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(basename(data)))
      throw Error('Expected the leased simulator app container')
    const root = join(realpathSync(homedir()), 'Library/Developer/CoreSimulator/Devices', device.id)
    const cache = join(root, 'data/Containers/Data/Application', basename(data), 'Library/Caches')
    if (realpathSync(join(data, 'Library/Caches')) !== cache)
      throw Error('Expected the app cache of the leased simulator')
    writeFileSync(join(cache, file), input, { flag: 'wx', mode: 0o600 })
  } else {
    // A reconnect can lose the emulator's reverse mapping after sign-in.
    await ensureApiRoutes(device, port)
    // Only run-as on a debuggable app. Never fall back to shared storage.
    const path = 'cache/' + file
    const command = `run-as ${app} sh -c 'umask 077; set -C; test ! -L cache && test ! -L ${path} && cat > ${path}'`
    try {
      execFileSync('adb', ['-s', device.id, 'shell', '-T', command], {
        env: { ...env, PATH: androidToolPath() },
        input,
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 10000,
      })
    } catch {
      throw Error('Cannot stage the invitation. Use a fresh debuggable local build with run-as.')
    }
  }
  delete account.inviteToken
}
