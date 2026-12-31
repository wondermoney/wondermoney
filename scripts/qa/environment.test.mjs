import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { databaseEnv, verifyContainer } from './database.mjs'
import { webEnvironment } from './services.mjs'
import { reservePort } from './runtime.mjs'

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const lease = new URL('./lease.mjs', import.meta.url).href
function workspace(t) {
  // Use a short Unix socket path even on macOS, where TMPDIR can be 80 bytes.
  const cwd = mkdtempSync(join('/tmp', 'wm-qa-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return { cwd, encoding: 'utf8', env: { ...process.env, HOME: cwd } }
}

test('only the exact owned container and loopback port are accepted', () => {
  const db = { id: 'a'.repeat(64), owner: 'owned', port: '49100' }
  const info = {
    Id: db.id,
    Config: { Labels: { 'money.wonder.qa': 'owned' } },
    State: { Running: true },
    NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: db.port }] } },
  }
  assert.equal(verifyContainer(info, db), db.port)
  for (const change of [{ owner: 'other' }, { id: db.id.slice(0, 12) }, { port: '49101' }]) {
    assert.throws(() => verifyContainer(info, { ...db, ...change }))
  }
  const bindings = info.NetworkSettings.Ports['5432/tcp']
  bindings[0].HostIp = '0.0.0.0'
  assert.throws(() => verifyContainer(info, db))
  bindings.push({ HostIp: '127.0.0.1', HostPort: db.port })
  assert.throws(() => verifyContainer(info, db))
})

test('service environments discard inherited database and provider settings', (t) => {
  const options = workspace(t)
  const vars = [
    'DATABASE_URL',
    'MIKRO_ORM_HOST',
    'MIKRO_ORM_DB_NAME',
    'ALLOW_REMOTE_DB',
    'POSTHOG_API_KEY',
    'ATLAS_HOME',
    'WM_QA_ANDROID_IMAGE',
    'NODE_OPTIONS',
  ]
  for (const name of vars) options.env[name] = 'inherited'
  options.env.NODE_OPTIONS = '--no-warnings'
  const source = `import {databaseEnv} from '${new URL('./database.mjs', import.meta.url).href}';
    const env=databaseEnv('49100','local'); console.log(JSON.stringify(Object.keys(env)))`
  const keys = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source], options))
  for (const name of vars) assert(!keys.includes(name))
  const env = databaseEnv('49100', 'local')
  assert.equal(env.DOTENV_CONFIG_PATH, '/dev/null')
  assert.equal(env.DB_HOST, '127.0.0.1')
  assert.equal(env.DB_DATABASE, 'wm_seed')
  assert.notEqual(env.BETTER_AUTH_SECRET, databaseEnv('49100', 'local').BETTER_AUTH_SECRET)
})

test('the web receives separate public settings and two reserved ports cannot collide', async (t) => {
  const api = await reservePort()
  t.after(api.release)
  const web = await reservePort()
  t.after(web.release)
  const env = webEnvironment(api, web)
  assert.notEqual(api.port, web.port)
  assert.equal(env.WM_QA, '1')
  assert.equal(env.NEXT_PUBLIC_APP_URL, web.url)
  assert.equal(env.NEXT_PUBLIC_API_URL, api.url)
  assert(!('DB_PASSWORD' in env))
  assert(!('BETTER_AUTH_SECRET' in env))
  // A production build turns analytics on for any key, so it must not get one.
  const built = webEnvironment(api, web, true)
  assert.equal(built.NODE_ENV, 'production')
  assert.equal(built.NEXT_PUBLIC_POSTHOG_KEY, '')
})

test('duplicate startup fails and down recovers a dead controller without signalling a PID', (t) => {
  const options = workspace(t)
  const script = `import {prepare,claim,dir} from '${lease}'; prepare();claim(); console.log(dir)`
  const dir = execFileSync(process.execPath, ['--input-type=module', '-e', script], options).trim()
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  const duplicate = spawnSync(process.execPath, [cli, 'env', 'up'], options)
  assert.notEqual(duplicate.status, 0)
  assert.match(duplicate.stderr, /already reserved/)
  const invalid = spawnSync(process.execPath, [cli, 'env', 'down', '--fixture', 'anon'], options)
  assert.notEqual(invalid.status, 0)
  assert(existsSync(dir))
  for (const command of ['down', 'down', 'status']) {
    const result = execFileSync(process.execPath, [cli, 'env', command], options)
    assert.equal(JSON.parse(result).phase, 'stopped')
  }
})

test('invalid selectors and lifetime fail before allocating anything', (t) => {
  const options = workspace(t)
  for (const args of [
    ['--fixture', 'unknown-fixture'],
    ['--minutes', '0'],
    ['--minutes', 'NaN'],
    ['--minutes', '1500'],
    ['--postgres', 'staging'],
    ['--postgres', ''],
    ['--api-port', '1023'],
    ['--api-port', '65536'],
    ['--api-port', '3e3'],
    ['--api-port', '3001', '--built'],
  ]) {
    const result = spawnSync(process.execPath, [cli, 'env', 'up', ...args], options)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /pnpm wm env up/)
  }
})

function fakeDocker(t, script) {
  const options = workspace(t)
  options.env.PATH = options.cwd
  writeFileSync(join(options.cwd, 'docker'), '#!/bin/sh\nset -eu\n' + script, { mode: 0o700 })
  return options
}

test('local overrides and remote Docker contexts fail before container creation', (t) => {
  const options = fakeDocker(
    t,
    `
    if [ "$1" = context ]; then echo "tcp://remote.invalid"; else echo "$1" > unexpected; fi
  `,
  )
  mkdirSync(join(options.cwd, 'apps/web'), { recursive: true })
  writeFileSync(join(options.cwd, 'apps/web/.env.local'), '')
  const web = spawnSync(process.execPath, [cli, 'env', 'up'], options)
  assert.notEqual(web.status, 0)
  assert.match(web.stderr, /Next would load/)
  const api = spawnSync(process.execPath, [cli, 'env', 'up', '--api-only'], options)
  assert.notEqual(api.status, 0)
  assert.match(api.stderr, /local Docker context/)
  assert(!existsSync(join(options.cwd, 'unexpected')))
})

test('a late Docker create is collected by its original label and full ID', (t) => {
  const id = 'a'.repeat(64)
  const options = fakeDocker(
    t,
    `
    case "$1" in
      context) echo 'unix:///tmp/fake.sock' ;;
      create) echo "$4" > label; exit 1 ;;
      ps)
        read -r label < label
        [ "$6" = "label=$label" ] || exit 1
        if [ -f arrived ]; then echo '${id}'; fi ;;
      inspect)
        read -r label < label
        printf '[{"Id":"%s","Config":{"Labels":{"money.wonder.qa":"%s"}},"State":{"Running":false}}]' "$4" "\${label#*=}" ;;
      rm) echo "$2 $3" > removed ;;
      *) exit 1 ;;
    esac
  `,
  )
  const result = spawnSync(process.execPath, [cli, 'env', 'up', '--api-only'], options)
  assert.notEqual(result.status, 0)
  assert.match(readFileSync(join(options.cwd, 'label'), 'utf8'), /^money\.wonder\.qa=[a-f0-9-]{36}$/m)
  const removed = join(options.cwd, 'removed')
  assert(!existsSync(removed))
  writeFileSync(join(options.cwd, 'arrived'), '')
  execFileSync(process.execPath, [cli, 'env', 'down'], options)
  assert.equal(readFileSync(removed, 'utf8').trim(), '--force ' + id)
})
