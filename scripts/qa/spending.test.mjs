import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { fixtures, moneyPlan } from './fixtures/plan.mjs'
import { checkFixtureWorker, fixtureStorage, prepareAccounts } from './fixtures.mjs'
import { databaseEnv } from './database.mjs'
import reminderMetro from './fixtures/reminder-metro.cjs'
import simulated from './fixtures/reminder-device.cjs'

const date = (value) => value.toISOString().slice(0, 10)
const sum = (rows) => rows.reduce((total, row) => total - row.amount, 0)

test('reminder simulation requires a local test build and leaves unrelated device checks intact', async () => {
  const env = {
    WM_QA_MOCK_NOTIFICATION_DEVICE: '1',
    EXPO_PUBLIC_APP_ENV: 'local',
    EXPO_PUBLIC_API_BASE_URL: 'http://127.0.0.1:3001',
  }
  for (const invalid of [
    { WM_QA_MOCK_NOTIFICATION_DEVICE: undefined },
    { EXPO_PUBLIC_APP_ENV: 'production' },
    { EAS_BUILD: 'true' },
    { EXPO_PUBLIC_API_BASE_URL: 'https://example.test' },
    { EXPO_PUBLIC_API_BASE_URL: 'http://127.0.0.1:65536' },
    { EXPO_PUBLIC_API_BASE_URL: 'http://127.0.0.1:3001@example.test' },
  ])
    assert.throws(() => reminderMetro({}, { ...env, ...invalid }), /local loopback/)
  const config = { resolver: { resolveRequest: () => 'original' } }
  reminderMetro(config, env)
  const resolve = config.resolver.resolveRequest
  const caller = { originModulePath: '/features/notifications/weekly-reminder.tsx' }
  const fake = resolve(caller, 'expo-device', 'android')
  assert.match(fake.filePath, /reminder-device\.cjs$/)
  assert.deepEqual(resolve(caller, '@/lib/push/push-device', 'ios'), fake)
  assert.equal(resolve(caller, 'expo-device', 'web'), 'original')
  assert.equal(resolve({ originModulePath: '/other.tsx' }, 'expo-device', 'ios'), 'original')
  assert.equal(await simulated.expoPushDevice.getPermission(), 'undetermined')
  assert.equal(await simulated.expoPushDevice.getToken(), null)
})

test('Everyday payments fit in one complete month, including February and year rollover', () => {
  for (const [created, month] of [
    ['2026-03-01', '2026-02'],
    ['2027-01-01', '2026-12'],
  ]) {
    const { entries, opened } = moneyPlan('spending-checklist', new Date(created))
    assert.deepEqual(entries, moneyPlan('spending-answer', new Date(created)).entries)
    assert.equal(entries.length, 18)
    assert(
      entries.every(
        (row) => row.reviewed && row.amount < 0 && date(row.date).startsWith(month) && row.date >= opened,
      ),
    )
    assert.equal(fixtures['spending-answer'].balance - sum(entries), 1280)
    const groups = Object.groupBy(entries, (row) => row.category)
    for (const [name, n, total] of [
      ['GROCERIES', 7, 184],
      ['CAFE_RESTAURANTS_BARS', 6, 132],
      ['PUBLIC_TRANSPORT', 5, 100],
    ]) {
      assert.equal(groups[name].length, n)
      assert.equal(sum(groups[name]), total)
    }
  }
})

test('the first answer precedes two full Lisbon weeks, including both clock changes', () => {
  for (const [now, first, previous, current] of [
    ['2026-01-12T10:00Z', '2025-12-28', '2025-12-29', '2026-01-05'],
    ['2026-03-29T23:15Z', '2026-03-15', '2026-03-16', '2026-03-23'],
    ['2026-10-25T23:15Z', '2026-10-04', '2026-10-05', '2026-10-12'],
  ]) {
    const { seen, entries, previousReview } = moneyPlan('spending-week', new Date(now))
    assert.equal(date(seen), first)
    assert.equal(date(entries[1].date), previous)
    assert.equal(date(previousReview), current)
    assert.equal(date(entries[4].date), current)
    assert.equal(sum(entries.slice(1, 4)), 82)
    assert.equal(sum(entries.slice(4)), 94)
    assert(entries.every((row) => row.reviewed && row.date < new Date(now)))
  }
})

function setup(fixture) {
  const values = {
    '/v1/account': { accounts: [{ myAccess: 'owner', accountName: 'Everyday', balance: 1280 }] },
    '/v1/user/me/preferences': {
      onboardingGoals: ['all_in_one', 'spending'],
      previewFeatures: !!fixtures[fixture].preview,
    },
  }
  const options = { cookies: [], read: async (path) => values[path], write: assert.fail }
  return { values, options, check: () => fixtureStorage(fixture, options) }
}

test('the checklist and the preview require different Home states', async () => {
  const checklist = setup('spending-checklist')
  await checklist.check()
  checklist.values['/v1/user/me/preferences'].previewFeatures = true
  await assert.rejects(checklist.check(), /preview setting/)
  const { values, check } = setup('spending-answer')
  const summary = {
    account: 'Everyday',
    count: 18,
    total: 416,
    categories: [
      { name: 'GROCERIES', amount: 184, count: 7 },
      { name: 'CAFE_RESTAURANTS_BARS', amount: 132, count: 6 },
      { name: 'PUBLIC_TRANSPORT', amount: 100, count: 5 },
    ],
  }
  const progress = { state: 'ready', summary }
  values['/v1/user/me/home-progress'] = progress
  await check()
  progress.state = 'answered'
  await assert.rejects(check(), /unrevealed/)
  progress.state = 'ready'
  summary.categories[0].count = 6
  await assert.rejects(check(), /unrevealed/)
})

test('the current review must still be open and comparable to the prior week', async () => {
  const { values, check } = setup('spending-week')
  const reviews = '/v1/user/me/weekly-reviews'
  values[reviews] = { current: { status: 'ready', ref: 'active' }, history: [{ status: 'finished' }] }
  values[reviews + '/active'] = { summary: { total: 94 }, comparison: { difference: 12 } }
  await check()
  delete values[reviews + '/active'].comparison
  await assert.rejects(check(), /weekly spending totals/)
  values[reviews].current.status = 'finished'
  await assert.rejects(check(), /second eligible week/)
})

test('only enrolled uses a synthetic registration and both reminders require independent weekly email', async () => {
  for (const fixture of ['review-offer', 'review-enrolled']) {
    const { values, options, check } = setup(fixture)
    const path = '/v1/user/me/weekly-reminder'
    const state = { available: true, offer: true, enabled: false, weeklyEmail: true }
    values[path] = state
    values['/v1/user/me/weekly-reviews'] = { current: { status: 'finished' } }
    const calls = []
    options.write = async (method, url, body) => {
      calls.push({ method, url, body })
      if (method === 'PUT') Object.assign(state, { offer: false, enabled: true, thisPhone: true })
    }
    await check()
    if (fixture === 'review-enrolled') {
      const token = calls[0].body.token
      assert.match(token, /^ExpoPushToken\[qa-[a-f0-9-]{36}\]$/)
      assert.deepEqual(calls, [
        { method: 'POST', url: '/v1/user/me/push-devices', body: { platform: 'ios', token } },
        { method: 'PUT', url: path, body: { action: 'enable', token } },
      ])
    } else assert.deepEqual(calls, [])
    state.weeklyEmail = false
    await assert.rejects(check(), /weekly email/)
    assert.throws(() => checkFixtureWorker(fixture, true), /delivery worker/)
    checkFixtureWorker(fixture, false)
  }
})

test('only profiles that write progress get independent synthetic accounts', async () => {
  const inputs = { env: databaseEnv('49152', randomBytes(32).toString('hex')), execute: async () => {} }
  for (const fixture of ['spending-answer', 'spending-week', 'review-enrolled']) {
    const account = await prepareAccounts({ fixture, device: 'ios' }, inputs)
    assert.equal(new Set([account.email, account.phone.email, account.native.email]).size, 3)
    const only = await prepareAccounts({ fixture, device: 'android', apiOnly: true }, inputs)
    assert(!only.phone && !only.native)
  }
  const readOnly = await prepareAccounts({ fixture: 'spending-checklist' }, inputs)
  assert(!readOnly.phone)
})
