import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  checkFixtureWorker,
  fixtureNames,
  fixtureRuntimeEnv,
  fixtureStorage,
  prepareAccounts,
} from './fixtures.mjs'
import { companies, dividendProvider } from './fixtures/dividends.mjs'
import { databaseEnv } from './database.mjs'
import { runtimeEnv } from './runtime.mjs'

const day = 86400000
const date = (at) => new Date(at).toISOString().slice(0, 10)
// What the EODHD client sends for the calendar: today and the next 120 days.
const calendar = (symbol, now = Date.now()) =>
  new URL(
    `https://eodhd.com/api/div/${symbol}?from=${date(now)}&to=${date(+now + 120 * day)}&fmt=json&api_token=x`,
  )

test('three visits find no dividends, some of them and all of them, separately for each member', async () => {
  const now = new Date('2027-02-28T23:30:00Z')
  const provider = dividendProvider(() => now)
  // The API keeps every answer for half a day and asks again only for what failed.
  async function visit(member, kept) {
    for (const { symbol } of companies(member)) {
      if (kept.has(symbol)) continue
      const response = provider(calendar(symbol, now))
      if (response.ok) kept.set(symbol, await response.json())
      // The client itself repeats a 429 or a 5xx, which would use up two answers for one visit.
      else assert.equal(response.status, 402)
    }
    return [...kept.keys()].map((symbol) => symbol.slice(0, 4)).sort()
  }
  const [first, second] = [new Map(), new Map()]
  assert.deepEqual(await visit(1, first), [])
  assert.deepEqual(await visit(1, first), ['EXRL', 'EXWA'])
  assert.deepEqual(await visit(1, first), ['EXGL', 'EXRL', 'EXWA'])
  assert.deepEqual(await visit(2, second), [])
  assert.deepEqual(await visit(2, second), ['EXRL', 'EXWA'])

  const days = [...first.values()].flat().map((row) => row.date)
  assert.equal(new Set(days).size, 3)
  for (const at of days) assert.ok(at > date(now) && at <= date(+now + 120 * day), at)
  // A stack started later, or a new one after a reset, begins again.
  assert.equal(dividendProvider(() => now)(calendar('EXWA1', now)).status, 402)
})

test('the stand-in refuses everything except the calendar of its own companies', () => {
  const now = new Date('2027-01-01T12:00:00Z')
  const provider = dividendProvider(() => now)
  const url = (path) => new URL('https://eodhd.com/api/' + path)
  for (const path of [
    'real-time/EXWA1?fmt=json',
    'eod/EXWA1?from=2026-12-01&to=2027-01-01',
    'splits/EXWA1',
    'search/Example%20Water',
    'div/EXWA1', // the dividends of the company's own page
    'div/EXWA1?from=2026-01-01&to=2027-01-01', // its price chart
    'div/EXWA4?from=2027-01-01&to=2027-05-01',
    'div/AAPL?from=2027-01-01&to=2027-05-01',
    'div/AAPL.US?from=2027-01-01&to=2027-05-01',
  ])
    assert.equal(provider(url(path)).status, 403, path)
  // None of those counted as a visit.
  assert.equal(provider(calendar('EXWA1', now)).status, 402)
  assert.equal(provider(calendar('EXWA1', now)).status, 200)
})

// The catalog job in CI installs only the root tools, so the real client is not always there.
function installedClient() {
  try {
    const shared = createRequire(new URL('../../packages/shared/package.json', import.meta.url))
    return pathToFileURL(shared.resolve('eodhd')).href
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
  }
}

test('the API process answers for the provider locally and reaches no other host', async (t) => {
  const client = installedClient()
  const local = createServer((req, res) =>
    req.url === '/away' ? res.writeHead(302, { Location: 'https://provider.invalid/' }).end() : res.end('here'),
  )
  t.after(() => local.close())
  local.listen(0, '127.0.0.1')
  await once(local, 'listening')
  const origin = 'http://127.0.0.1:' + local.address().port
  const script = `
    import http from 'node:http'
    import { lookup } from 'node:dns/promises'
    const settle = (promise) => promise.then((value) => value, (error) => String(error.cause?.message ?? error.message))
    // The API itself listens on the loopback address.
    const server = http.createServer().listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => server.on('listening', resolve).on('error', reject))
    server.close()
    const status = (url) => settle(fetch(url).then((res) => res.status))
    const out = {
      first: await status('${calendar('EXWA1')}'),
      retry: await status('${calendar('EXWA1')}'),
      quote: await status('https://eodhd.com/api/real-time/EXWA1?fmt=json'),
      own: await settle(fetch('${origin}').then((res) => res.text())),
      other: await settle(fetch('https://provider.invalid/')),
      address: await settle(fetch('https://192.0.2.1/')),
      redirect: await settle(fetch('${origin}/away')),
      node: await settle(new Promise((resolve, reject) => http.get('http://provider.invalid/', resolve).on('error', reject))),
      promises: await settle(lookup('provider.invalid')),
    }
    const url = ${JSON.stringify(client ?? null)}
    if (url) {
      const { EODHDClient } = await import(url)
      const client = new EODHDClient({ apiToken: process.env.EODHD_API_KEY, maxRetries: 0 })
      const range = { from: '${date(Date.now())}', to: '${date(Date.now() + 120 * day)}' }
      out.client = {
        first: await settle(client.dividends('EXWA2', range)),
        retry: await settle(client.dividends('EXWA2', range)),
        quote: await settle(client.realTime('EXWA2')),
      }
    }
    console.log(JSON.stringify(out))`
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script], {
    env: { ...runtimeEnv(), ...fixtureRuntimeEnv('dividends', origin) },
    timeout: 60000,
  })
  const out = JSON.parse(stdout)
  assert.deepEqual([out.first, out.retry, out.quote], [402, 200, 403])
  assert.equal(out.own, 'here')
  for (const key of ['other', 'address', 'redirect', 'node', 'promises'])
    assert.match(out[key], /QA stack reaches no other host/, key)

  await t.test('through the client the API uses', { skip: !client && 'eodhd is not installed' }, () => {
    assert.match(out.client.first, /402/)
    assert.equal(out.client.retry.length, 1)
    assert.ok(out.client.retry[0].date > date(Date.now()))
    assert.match(out.client.quote, /403/)
  })
})

test('only the dividends fixture has a provider, without the worker and without Yahoo', () => {
  for (const name of fixtureNames) {
    const env = fixtureRuntimeEnv(name, 'http://127.0.0.1:49153')
    const own = name === 'dividends'
    // A key without the preload would let the API call the real provider.
    for (const key of ['EODHD_API_KEY', 'MARKET_DATA_PROVIDERS', 'NODE_OPTIONS']) assert.equal(key in env, own, name)
  }
  assert.equal(fixtureRuntimeEnv('dividends').MARKET_DATA_PROVIDERS, 'eodhd')
  assert.throws(() => checkFixtureWorker('dividends', true), /worker to stay off/)
  checkFixtureWorker('dividends', false)
})

test('desktop, phone and device each start with their own member and unchecked holdings', async () => {
  const actions = []
  const inputs = {
    env: databaseEnv('49152', 'a'.repeat(64)),
    execute: async (env, action) => actions.push(action),
  }
  const account = await prepareAccounts({ fixture: 'dividends', device: 'ios' }, inputs)
  assert.equal(new Set([account.email, account.phone.email, account.native.email]).size, 3)
  assert.equal(actions.length, 3)

  const symbols = [1, 2, 3].flatMap((member) => companies(member).map(({ symbol }) => symbol))
  assert.equal(new Set(symbols).size, 9)
  const responses = {
    '/v1/account': { accounts: [] },
    '/v1/instance': { features: { marketDataProviders: ['eodhd'] } },
    '/v1/portfolio/holdings': {
      holdings: companies(2).map(({ symbol }) => ({ financialAssetSymbol: symbol, currentValue: 100 })),
    },
  }
  // Reading the calendar here would use up the failed lookup before the capture.
  const read = async (path) => responses[path] ?? assert.fail(path)
  const check = () => fixtureStorage('dividends', { cookies: [], read })
  await check()
  responses['/v1/portfolio/holdings'].holdings[0].currentValue = null
  await assert.rejects(check(), /three holdings/)
  responses['/v1/portfolio/holdings'].holdings.pop()
  await assert.rejects(check(), /three holdings/)
  responses['/v1/instance'].features.marketDataProviders.push('yahoo')
  await assert.rejects(check(), /stand-in/)
})
