import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import prepareOwner from './fixtures/owner.cjs'
import { signInOwner } from './owner-sign-in.mjs'

// Only in-memory fakes. A request goes through the actual supervisor handoff
// and the disposable bundle's entry, never to a phone or an HTTP server.
function fixture(platform = 'ios', scenario = {}) {
  const owner = randomUUID()
  const email = 'test-' + randomUUID() + '@wonder.money'
  const password = randomUUID()
  const lease = {
    api: { url: 'http://127.0.0.1:49157', port: 49157 },
    device: { owner, platform, id: platform === 'ios' ? randomUUID() : 'emulator-5554' },
    db: { owner },
    app: 'local',
    fixture: 'owner',
    account: { email, password },
  }
  const origin = platform === 'ios' ? lease.api.url : 'http://127.0.0.1:3001'
  const events = []
  const files = new Map()
  const pending = 'wm-qa-owner.json'
  const receipt = 'wm-qa-owner.result'
  class File {
    constructor(dir, name) {
      assert.equal(dir, 'cache')
      this.name = name
    }
    get exists() {
      return files.has(this.name)
    }
    textSync() {
      return files.get(this.name)
    }
    delete() {
      files.delete(this.name)
    }
    create() {
      assert.equal(this.exists, false)
      files.set(this.name, '')
    }
    write(text) {
      assert.match(text, /^[a-f0-9]{64}:(ready|failed)$/)
      files.set(this.name, text)
    }
  }
  const bundle = {
    FileSystem: { Paths: { cache: 'cache' }, File },
    mode: 'local',
    platform,
    origin,
    readServer: () => null,
    register: (component) => assert.equal(component(), null),
    createClient(config) {
      assert.deepEqual(config, { baseUrl: origin, scheme: 'wondermoney' })
      assert.equal(files.has(pending), false)
      const restored = events.includes('password')
      events.push('client')
      return {
        getCookie: () => (restored && !scenario.missingCookie) || scenario.otherUser,
        getSession: () => ({ data: { user: { id: 'test', email: scenario.otherUser ? 'other' : email } } }),
      }
    },
    createAuth: () => ({
      signInWithPassword(address, secret) {
        events.push('password')
        assert.ok(email === address && secret === password)
        if (scenario.error) throw Error(password)
        return { status: scenario.status ?? 'accepted' }
      },
      getSession: () => ({ data: { session: { user: { id: 'test' }, accessToken: 'private' } } }),
    }),
    async request(url, options) {
      assert.equal(url, origin + '/v1/account')
      assert.equal(options.headers.Authorization, 'Bearer private')
      assert.equal(options.redirect, 'error')
      events.push('account')
      const row = {
        accountKey: 7,
        accountName: 'ActivoBank Current Account',
        myAccess: 'owner',
        closed: false,
      }
      return { ok: true, json: () => ({ accounts: [{ ...row, ...scenario.row }] }) }
    },
    ...scenario.bundle,
  }
  const channel = {
    stage: (payload) => files.set(pending, payload),
    launch({ foreground }) {
      assert.equal(foreground, !files.has(pending))
      events.push(prepareOwner(bundle) ? 'bootstrap' : 'app')
    },
    receipt: () => files.get(receipt),
    clear() {
      events.push('clear')
      files.clear()
    },
    ...scenario.channel,
  }
  const tools = {
    verify: (device) => assert.equal(device, lease.device),
    route(device, port) {
      assert.equal(device, lease.device)
      assert.equal(port, lease.api.port)
      events.push('route')
    },
    open: () => channel,
    wait: () => new Promise((resolve) => setImmediate(resolve)),
  }
  return { lease, tools, events, files, run: () => signInOwner(lease, tools) }
}

test('one local sign-in reopens the persisted owner session before launching the app normally', async () => {
  for (const platform of ['ios', 'android']) {
    const { run, events, files } = fixture(platform)
    await run()
    const route = platform === 'android' ? ['route'] : []
    assert.deepEqual(events, [
      ...route,
      'client',
      'bootstrap',
      'password',
      'client',
      'account',
      'clear',
      ...route,
      'app',
    ])
    assert.equal(files.size, 0)
  }
})

test('no device operation for an unowned device, remote API, different fixture or real account', async () => {
  for (const change of [
    { app: undefined },
    { fixture: 'mfa' },
    { api: { url: 'https://example.test', port: 49157 } },
    { api: { url: 'http://127.0.0.1:3001', port: 49157 } },
    { device: { owner: randomUUID(), platform: 'android' } },
    { device: undefined },
    { account: { email: 'other@example.test', password: 'test' } },
  ]) {
    const { run, lease, tools, files } = fixture()
    Object.assign(lease, change)
    tools.verify = assert.fail
    await assert.rejects(run, /local owner lease/)
    assert.equal(files.size, 0)
  }
})

test('wrong builds, stale receipts and invalid sessions never report readiness or display the app', async () => {
  for (const scenario of [
    { bundle: { mode: 'production' } },
    { bundle: { origin: 'https://example.test' } },
    { bundle: { origin: 'http://127.0.0.1:49158' } },
    { bundle: { readServer: () => 'https://example.test' } },
    { otherUser: true },
    { error: true },
    { status: 'mfa-pending' },
    { missingCookie: true },
    { row: { closed: true } },
    { row: { myAccess: 'viewer' } },
    { row: { accountKey: 8 } },
    { channel: { receipt: () => '0'.repeat(64) + ':ready' } },
  ]) {
    const { run, events, files } = fixture('ios', scenario)
    await assert.rejects(
      run,
      /^Error: Owner sign-in failed while (starting the local sign-in build|checking the owner session)$/,
    )
    if (scenario.otherUser || scenario.bundle) assert.equal(events.includes('password'), false)
    assert.equal(events.includes('app'), false)
    assert.equal(files.size, 0)
  }
})

test('a missing receipt times out and removes the private request without restarting the app', async (t) => {
  const { run, files, tools, events } = fixture('ios', { channel: { launch() {} } })
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  tools.wait = () => t.mock.timers.tick(120000)
  await assert.rejects(run, /waiting for the owner session/)
  assert.deepEqual(events, ['clear'])
  assert.equal(files.size, 0)
})

test('a changed device identity cannot start the handoff or receive credentials', async () => {
  const { run, files, tools, events } = fixture('android')
  let checks = 0
  tools.verify = () => {
    if (++checks > 1) throw Error('private tool output')
  }
  await assert.rejects(run, { message: 'Owner sign-in failed while preparing the private app cache' })
  assert.deepEqual(events, ['route'])
  assert.equal(files.size, 0)
})

test('the CLI refuses sign-in from CI before contacting any supervisor', () => {
  const result = spawnSync(process.execPath, ['scripts/qa/cli.mjs', 'env', 'sign-in'], {
    env: { CI: 'true' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr.trim(), 'Native owner sign-in is local only')
})
