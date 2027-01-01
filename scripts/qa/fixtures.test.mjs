import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { databaseEnv } from './database.mjs'
import {
  checkFixtureWorker,
  fixtureNames,
  fixtureRuntimeEnv,
  fixtureStorage,
  prepareFixture,
  warmupStorage,
} from './fixtures.mjs'
import { fixtures, moneyPlan } from './fixtures/plan.mjs'
import { verifyOverrun } from './fixtures/overrun.mjs'
import { salesPlan } from './fixtures/sales.mjs'
import { transfer } from './fixtures/transfer.mjs'

// No child processes, databases or servers. Exercise the same plan the API
// helper receives, and synthetic responses at the authenticated HTTP boundary.
function harness() {
  const env = databaseEnv('49152', randomBytes(32).toString('hex'))
  const actions = []
  const review = async () => {
    actions.push({ review: true })
    return {
      email: 'test-' + randomUUID() + '@wonder.money',
      password: randomBytes(24).toString('base64url'),
    }
  }
  const execute = async (target, action) => {
    assert.equal(target.DB_DATABASE, 'wm_seed')
    assert.ok(!target.SEED_EMPTY_PASSWORD && !target.NODE_OPTIONS && !target.SMTP_HOST)
    actions.push(action)
  }
  return { actions, env, execute, review }
}

test('every Atlas fixture is managed and documented', () => {
  const matrix = readFileSync(new URL('../../.atlas/inventory/matrix.tsv', import.meta.url), 'utf8')
  const names = new Set(
    matrix
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((row) => row.split('\t')[3])
      .filter((name) => name !== '—'), // the row that opens each module
  )
  const guide = readFileSync(new URL('./FIXTURES.md', import.meta.url), 'utf8')
  assert.deepEqual(new Set(fixtureNames), names)
  for (const name of names) assert.ok(guide.includes('`' + name + '`'), name)
})

test('the 25th opens the next grocery budget in UTC, including year and leap-day boundaries', () => {
  for (const [instant, previous, current, previousDay] of [
    ['2026-12-24T23:59:59Z', [2026, 11], [2026, 12], '2026-11-24'],
    ['2026-12-25T00:00:00Z', [2026, 12], [2027, 1], '2026-12-24'],
    ['2027-01-24T23:59:59Z', [2026, 12], [2027, 1], '2026-12-24'],
    ['2028-02-29T12:00:00Z', [2028, 2], [2028, 3], '2028-02-24'],
  ]) {
    const { entries, lines, budget } = moneyPlan('overrun', new Date(instant))
    assert.equal(budget.periodStartDay, 25)
    assert.deepEqual(
      lines.map(({ year, month }) => [year, month]),
      [previous, current],
    )
    assert.deepEqual(
      entries.map(({ date }) => date.toISOString().slice(0, 10)),
      [previousDay, instant.slice(0, 10)],
    )
    assert.deepEqual(
      lines.map((line) => line.recurrency),
      ['MONTHLY', 'QUARTERLY'],
    )
    const carry = lines[0].amountBudgeted + entries[0].amount
    assert.equal(carry, 20)
    assert.equal(lines[1].amountBudgeted / 3 + carry + entries[1].amount, -5)
    assert.equal(345 / 3 + carry + entries[1].amount, 10)
  }
})

test('the move fixture can cover the current grocery shortfall from a second monthly plan', () => {
  const { lines, entries } = moneyPlan('budget-move', new Date('2026-12-25T00:00:00Z'))
  const [previous, target, source] = lines
  assert.equal(target.recurrency, 'MONTHLY')
  assert.equal(source.recurrency, 'MONTHLY')
  assert.equal(source.year, 2027)
  assert.equal(source.month, target.month)
  assert.equal(source.amountBudgeted, 40)
  assert.equal(previous.amountBudgeted + entries[0].amount + target.amountBudgeted + entries[1].amount, -5)
})

test('the overrun fixture checks the current budget and its actual spending and rollover', async () => {
  const now = new Date('2027-02-25T00:00:00Z')
  const current = { name: 'Grocery plan', budgetKey: 10, year: 2027, month: 3 }
  const row = {
    child_category_name: 'GROCERIES',
    category_recurrency: 'QUARTERLY',
    category_rollover_enabled: true,
    category_budgeted_amount: 300,
    category_rolled_over: 20,
    category_amount: 125,
  }
  const detail = {
    budget: { periodStartDay: 25, categories: [row] },
    rolloverComplete: true,
    completeness: { currencyCode: 'EUR', isComplete: true },
  }
  const read = async (path) => {
    if (path === '/v1/budget/full') return { budgets: [current] }
    assert.equal(path, '/v1/budget/10/2027/3')
    return detail
  }
  await verifyOverrun(read, now)
  await assert.rejects(verifyOverrun(read, new Date('2027-03-25T00:00:00Z')), /budget month changed/)
  for (const [object, key, wrong] of [
    [detail, 'rolloverComplete', false],
    [detail.completeness, 'isComplete', false],
    [row, 'category_amount', 80],
    [row, 'category_rolled_over', 0],
    [row, 'category_recurrency', 'MONTHLY'],
    [row, 'category_rollover_enabled', false],
  ]) {
    const expected = object[key]
    object[key] = wrong
    await assert.rejects(verifyOverrun(read, now), /grocery spending/)
    object[key] = expected
  }
})

test('the budget goals fixture checks the chosen budget and what it counts for goals', async () => {
  const chosen = {
    name: 'Everyday plan',
    budgetKey: 4,
    year: 2027,
    month: 1,
    countsGoals: true,
    countsGoalsAutomatically: false,
  }
  const month = { goalContributions: { amount: 100 }, incomes: [{ amount: 1800 }] }
  const verify = () =>
    fixtureStorage('budget-goals', {
      cookies: [],
      read: async (path) => {
        if (path === '/v1/account') return { accounts: [{ accountKey: 1, myAccess: 'owner' }] }
        if (path === '/v1/budget/full') return { budgets: [{ name: 'Holiday plan' }, chosen] }
        assert.equal(path, '/v1/budget/4/2027/1')
        return { budget: month }
      },
    })
  assert.deepEqual(await verify(), { cookies: [], origins: [] })
  for (const [object, key, wrong] of [
    [chosen, 'countsGoals', false],
    [chosen, 'countsGoalsAutomatically', true],
    [month, 'goalContributions', null],
  ]) {
    const expected = object[key]
    object[key] = wrong
    await assert.rejects(verify(), /count goals|for goals/)
    object[key] = expected
  }
})

test('the contribution fixture checks what can be assigned and what a budget category holds of it', async () => {
  const [line] = moneyPlan('contribution', new Date('2026-12-31T00:00:00Z')).lines
  assert.deepEqual([line.year, line.month, line.adjustment], [2026, 12, 300])
  const verify = (answer) =>
    fixtureStorage('contribution', {
      cookies: [],
      read: async (path) => {
        if (path === '/v1/account') return { accounts: [{ accountKey: 1, myAccess: 'owner' }] }
        assert.equal(path, '/v1/goals/available-to-assign')
        return answer
      },
    })
  const heldInBudget = { amount: 300, isComplete: true }
  assert.deepEqual(await verify({ availableToAssign: 1000, heldInBudget }), { cookies: [], origins: [] })
  for (const wrong of [
    { availableToAssign: 700, heldInBudget },
    { availableToAssign: 1000, heldInBudget: null },
    { availableToAssign: 1000, heldInBudget: { amount: 300, isComplete: false } },
  ])
    await assert.rejects(verify(wrong), /held by a budget category/)
})

test('the adjustment fixtures check the plan, what was added to it and whether it rolls over', async () => {
  for (const [fixture, adjustment] of [
    ['budget-adjustment', 400],
    ['budget-starting-balance', 0],
  ]) {
    const [line, next] = moneyPlan(fixture, new Date('2026-12-31T00:00:00Z')).lines
    assert.deepEqual([next.year, next.month, next.amountBudgeted], [2027, 1, 50])
    assert.equal(next.rolloverEnabled, line.rolloverEnabled)
    assert.equal(line.amountBudgeted, 50)
    assert.equal(line.adjustment ?? 0, adjustment)
    assert.deepEqual([line.year, line.month], [2026, 12])
    const row = {
      child_category_name: 'GROCERIES',
      category_rollover_enabled: adjustment > 0,
      category_adjustment: adjustment,
      category_available: 50 + adjustment,
    }
    const verify = () =>
      fixtureStorage(fixture, {
        cookies: [],
        read: async (path) => {
          if (path === '/v1/account') return { accounts: [{ accountKey: 1, myAccess: 'owner' }] }
          if (path === '/v1/budget/full')
            return { budgets: [{ name: 'Rolling plan', budgetKey: 4, year: 2026, month: 12 }] }
          assert.equal(path, '/v1/budget/4/2026/12')
          return { budget: { categories: [row] } }
        },
      })
    assert.deepEqual(await verify(), { cookies: [], origins: [] })
    for (const [key, wrong] of [
      ['category_rollover_enabled', !row.category_rollover_enabled],
      ['category_adjustment', 30],
      ['category_available', 0],
    ]) {
      const expected = row[key]
      row[key] = wrong
      await assert.rejects(verify(), /€50 plan/)
      row[key] = expected
    }
  }
})

test('reserved keys match the actual web deep links, including both first-save sequences', () => {
  const matrix = readFileSync(new URL('../../.atlas/inventory/matrix.tsv', import.meta.url), 'utf8')
  const checked = new Set()
  for (const row of matrix.trimEnd().split('\n').slice(1)) {
    const [, journey, profile, name, , flow] = row.split('\t')
    if (!['desktop', 'phone'].includes(profile)) continue
    if (
      ![
        'role-viewer',
        'role-member',
        'role-manager',
        'first-expense',
        'first-investment',
        'forecast-shortfall',
      ].includes(journey)
    )
      continue
    const { accountKey, portfolioKey } = fixtures[name]
    const path =
      journey === 'first-investment' ? '/en/portfolio/' + portfolioKey : '/en/accounts/' + accountKey
    const { steps } = parse(readFileSync(new URL('../../' + flow, import.meta.url), 'utf8'))
    const paths = steps.map((step) => step.open).filter(Boolean)
    assert.ok(paths.includes(path), `${flow} opens ${paths.join(', ')} but ${name} reserves ${path}`)
    checked.add(name)
  }
  assert.deepEqual([...checked].sort(), [
    'manager',
    'member',
    'shortfall',
    'viewer',
    'wizarddesk',
    'wizardphone',
  ])
})

const ownCategory = {
  categoryKey: fixtures.owner.categoryKey,
  name: 'Pet care',
  isSystemCategory: false,
}

test('the owner gets one category of its own, at the key the category flow opens', async () => {
  const accounts = [
    { accountKey: fixtures.owner.accountKey, accountName: 'ActivoBank Current Account', myAccess: 'owner' },
  ]
  const categories = [{ categoryKey: 1, name: 'Housing', isSystemCategory: true }]
  let key = fixtures.owner.categoryKey
  let writes = 0
  const signIn = () =>
    fixtureStorage('owner', {
      cookies: [],
      read: async (path) => (path === '/v1/category' ? { categories } : { accounts }),
      write: async (method, path, { name }) => {
        assert.equal(method + ' ' + path, 'POST /v1/category')
        writes += 1
        categories.push({ categoryKey: key, name, isSystemCategory: false })
      },
    })
  await signIn()
  await signIn()
  assert.equal(writes, 1)

  const url = new URL('../../.atlas/modules/settings/flows/native-personal.flow.yaml', import.meta.url)
  const { steps } = parse(readFileSync(url, 'utf8'))
  const edit = steps.find(({ screen }) => screen === 'edit-category')
  assert.equal(edit.open, '/settings/categories/' + key + '/edit')

  categories.pop()
  key += 1
  await assert.rejects(signIn(), /own category at key/)
})

test('cash accounts uses the verified owner account for both native and web deep links', async () => {
  const key = fixtures.owner.accountKey
  const current = { accountKey: key, accountName: 'ActivoBank Current Account', myAccess: 'owner' }
  const verify = (row, name) =>
    fixtureStorage(name, {
      cookies: [],
      read: async (path) => {
        if (path === '/v1/category') return { categories: [ownCategory] }
        assert.equal(path, '/v1/account')
        return { accounts: [row] }
      },
    })
  assert.deepEqual(await verify(current), { cookies: [], origins: [] })
  await verify(current, 'owner')
  for (const change of [
    { accountKey: 11 },
    { accountName: 'Different' },
    { myAccess: 'read' },
    { closed: true },
  ])
    await assert.rejects(verify({ ...current, ...change }), /owner current account/)
  for (const web of [false, true]) {
    const file = 'cash-accounts' + (web ? '-web' : '') + '.flow.yaml'
    const url = new URL('../../.atlas/modules/accounts/flows/' + file, import.meta.url)
    const { steps } = parse(readFileSync(url, 'utf8'))
    const root = (web ? '/en' : '') + '/accounts'
    assert.deepEqual(
      steps.map((step) => step.open),
      [root, root + '/' + key, root + '/' + key + '/transactions'],
    )
  }
})

test('unknown fixtures and non-template targets fail before any setup', async () => {
  const h = harness()
  for (const fixture of ['unknown', 'toString', '']) {
    await assert.rejects(prepareFixture(fixture, h), /Unsupported QA fixture/)
  }
  for (const overrides of [
    { DB_DATABASE: 'wm_work' },
    { DB_HOST: 'localhost' },
    { DB_PORT: '70000' },
    { DATABASE_URL: 'present' },
    { MIKRO_ORM_DB_NAME: 'other' },
    { ALLOW_REMOTE_DB: '1' },
    { PGHOST: 'other' },
    { DOTENV_CONFIG_PATH: '.env' },
    { APP_ENV: 'production' },
  ]) {
    await assert.rejects(
      prepareFixture('viewer', { ...h, env: { ...h.env, ...overrides } }),
      /private local QA/,
    )
  }
  assert.equal(h.actions.length, 0)
})

test('only the two example tours enable the local demo for an accountless visitor', async () => {
  const origin = 'http://127.0.0.1:49152'
  assert.equal(fixtures.example.onboarding, 'untouched')
  assert.equal(fixtures['example-home'].onboarding, undefined)
  for (const fixture of fixtureNames) {
    const env = fixtureRuntimeEnv(fixture, origin)
    if (!['example', 'example-home'].includes(fixture)) {
      assert.equal(env.DEMO_SIGN_IN_ENABLED, undefined)
      continue
    }
    assert.deepEqual(env, { DEMO_SIGN_IN_ENABLED: 'true' })
    assert.throws(() => fixtureRuntimeEnv(fixture, 'https://example.org'), /loopback/)
    const responses = {
      '/v1/account': { accounts: [] },
      '/v1/instance': { features: { exampleData: true } },
      '/v1/user/me/profile': { profile: { demo: false } },
      '/v1/example': { household: { name: 'Example' } },
    }
    const check = () => fixtureStorage(fixture, { cookies: [], read: async (path) => responses[path] })
    await check()
    responses['/v1/example'].household = null
    await assert.rejects(check(), /Missing local example/)
    responses['/v1/user/me/profile'].profile.demo = true
    await assert.rejects(check(), /separate accountless visitor/)
    responses['/v1/user/me/profile'].profile.demo = false
    responses['/v1/instance'].features.exampleData = false
    await assert.rejects(check(), /Expected example data/)
    responses['/v1/account'].accounts.push({ accountKey: 1 })
    await assert.rejects(check(), /new accountless household/)
  }
})

test('the unavailable account has a separate fixture with the worker off on every profile', () => {
  const plan = fixtures.unavailable
  assert.equal(plan.accountKey, 42)
  assert.equal(plan.unavailableSince, '2026-12-01T12:00:00.000Z')
  assert.deepEqual(fixtureRuntimeEnv('unavailable'), { BANK_PROVIDERS: 'enable_banking' })
  assert.throws(() => checkFixtureWorker('unavailable', true), /worker/)
  checkFixtureWorker('unavailable', false)
  assert.equal(fixtures.shortfall.unavailableSince, undefined)
  const matrix = readFileSync(new URL('../../.atlas/inventory/matrix.tsv', import.meta.url), 'utf8')
  const profiles = []
  for (const row of matrix.trimEnd().split('\n')) {
    const [, journey, profile, name, , flow] = row.split('\t')
    if (journey !== 'unavailable-account') continue
    assert.equal(name, 'unavailable')
    const { steps } = parse(readFileSync(new URL('../../' + flow, import.meta.url), 'utf8'))
    const prefix = ['desktop', 'phone'].includes(profile) ? '/en' : ''
    assert.equal(steps[0].open, prefix + '/accounts/' + plan.accountKey)
    profiles.push(profile)
  }
  assert.deepEqual(profiles.sort(), ['android', 'desktop', 'ios', 'phone'])
})

test('the unavailable account requires real review permission, no credentials and a visible expired link', async () => {
  const account = {
    accountKey: 42,
    myAccess: 'owner',
    closed: false,
    source: 'open_banking',
    bankUnavailableSince: '2026-12-01T12:00:00.000Z',
  }
  const detail = { account, canReviewBankConnection: true }
  const features = { bankSync: true, bankSyncCredentials: 'user', bankSyncProviders: ['enable_banking'] }
  const connection = { provider: 'EnableBanking', institutionName: 'Example Bank', status: 'expired' }
  const responses = {
    '/v1/account': { accounts: [account] },
    '/v1/account/42': detail,
    '/v1/instance': { features },
    '/v1/user/enable-banking-credential': null,
    '/v1/banking/connections': { connections: [connection] },
  }
  const check = () => fixtureStorage('unavailable', { cookies: [], read: async (path) => responses[path] })
  const { cookies } = await check()
  assert.equal(cookies[0].name, 'wm-privacy-mode')
  assert.equal(cookies[0].domain, '127.0.0.1')
  assert.equal(cookies[0].value, '1')
  for (const [object, key, wrong] of [
    [detail, 'canReviewBankConnection', false],
    [account, 'closed', true],
    [account, 'bankUnavailableSince', null],
    [account, 'source', 'manual'],
    [features, 'bankSync', false],
    [features, 'bankSyncProviders', []],
    [features, 'bankSyncCredentials', 'instance'],
    [responses, '/v1/user/enable-banking-credential', { status: 'pending' }],
    [connection, 'status', 'connected'],
    [responses, '/v1/banking/connections', { connections: [] }],
  ]) {
    const expected = object[key]
    object[key] = wrong
    await assert.rejects(check(), /unavailable bank account/)
    object[key] = expected
  }
})

test('anonymous skips setup, owner uses the seeded reviewer and other accounts are unique', async () => {
  const h = harness()
  assert.equal(await prepareFixture('anon', h), undefined)
  await prepareFixture('owner', h)
  assert.deepEqual(h.actions, [{ review: true }])
  h.env.NODE_OPTIONS = '--inspect'
  h.env.SMTP_HOST = 'unrelated'
  const emails = new Set()
  const passwords = new Set()
  for (const fixture of [
    'blank',
    'empty',
    'mfa',
    'admin',
    'startios',
    'startandroid',
    'startphone',
    'startdesk',
    'blank',
  ]) {
    const account = await prepareFixture(fixture, h)
    assert.equal(account.fixture, fixture)
    assert.match(
      account.email,
      /^test-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}@wonder\.money$/,
    )
    assert.ok(account.password.length >= 32 && !passwords.has(account.password))
    assert.ok(!emails.has(account.email))
    emails.add(account.email)
    passwords.add(account.password)
  }
})

test('household roles reserve the catalog ID before seeding and require a matching active role and account', async () => {
  for (const [fixture, role, accountKey, myAccess] of [
    ['viewer', 'viewer', 7, 'read'],
    ['member', 'member', 11, 'write'],
    ['manager', 'admin', 11, 'write'],
  ]) {
    const h = harness()
    const account = await prepareFixture(fixture, h)
    assert.equal(fixtures[fixture].accountKey, accountKey)
    assert.deepEqual(h.actions.slice(0, 2), [{ fixture, reserve: true }, { review: true }])
    assert.notEqual(h.actions[2].ownerEmail, account.email)
    const shared = { accountName: 'ActivoBank Current Account', accountKey, myAccess }
    const household = { members: [{ appuserKey: 3, role }], viewerAppuserKey: 3 }
    const read = async (path) => (path === '/v1/household' ? household : { accounts: [shared] })
    const options = { cookies: [], read }
    await fixtureStorage(fixture, options)
    shared.myAccess = 'owner'
    await assert.rejects(fixtureStorage(fixture, options), /role or shared account/)
    shared.myAccess = myAccess
    household.viewerAppuserKey = 2
    await assert.rejects(fixtureStorage(fixture, options), /role or shared account/)
  }
})

test('a web join uses its own empty owner and a session-scoped guide cookie', async () => {
  for (const name of ['joindesk', 'joinphone']) {
    const h = harness()
    await prepareFixture(name, h)
    assert.deepEqual(
      h.actions.map((action) => action.fixture),
      ['blank', name],
    )
    assert.equal(h.actions[1].ownerEmail, h.actions[0].account.email)
    const guide = { role: 'viewer', hasAccounts: false, joinScope: 'a'.repeat(64) }
    const state = await fixtureStorage(name, { cookies: [], read: async () => guide })
    assert.equal(h.actions[1].inviteToken, undefined)
    assert.equal(state.cookies[0].name, 'wm-joined')
    assert.equal(state.cookies[0].value, guide.joinScope)
    assert.equal(state.cookies[0].path, '/en/join')
    guide.hasAccounts = true
    await assert.rejects(fixtureStorage(name, { cookies: [], read: async () => guide }), /accountless viewer/)
  }
})

test('each native join starts before acceptance with an isolated invite and no delivery worker', async () => {
  const tokens = new Set()
  for (const fixture of ['joinios', 'joinandroid']) {
    const h = harness()
    const account = await prepareFixture(fixture, h)
    const [target, pending] = h.actions
    assert.equal(target.fixture, 'blank')
    assert.equal(pending.fixture, fixture)
    assert.equal(pending.ownerEmail, target.account.email)
    assert.notEqual(pending.ownerEmail, account.email)
    assert.match(account.inviteToken, /^[a-f0-9]{64}$/)
    assert.equal(pending.inviteToken, account.inviteToken)
    assert.equal(pending.account.inviteToken, undefined)
    tokens.add(account.inviteToken)
    assert.throws(() => checkFixtureWorker(fixture, true), /worker/)
    assert.deepEqual(fixtureRuntimeEnv(fixture), { EMAIL_DRIVER: 'log' })

    const household = { members: [{ appuserKey: 3, role: 'owner' }], viewerAppuserKey: 3 }
    const accounts = []
    const check = () =>
      fixtureStorage(fixture, {
        cookies: [],
        read: async (path) => {
          if (path === '/v1/household') return household
          assert.equal(path, '/v1/account')
          return { accounts }
        },
      })
    assert.deepEqual(await check(), { cookies: [], origins: [] })
    accounts.push({})
    await assert.rejects(check(), /empty household/)
    accounts.pop()
    household.members[0].role = 'viewer'
    await assert.rejects(check(), /empty household/)
    household.members[0].role = 'owner'
    household.members.push({ appuserKey: 5, role: 'member' })
    await assert.rejects(check(), /alone/)
  }
  assert.equal(tokens.size, 2)
})

test('warmup reserves admin requests for the fixture check and the two signed-in browsers', () => {
  const info = { fixture: 'admin', storage: '/private/session' }
  assert.equal(warmupStorage(info), undefined)
  assert.equal(info.storage, '/private/session')
  assert.equal(warmupStorage({ ...info, fixture: 'manager' }), info.storage)
  assert.equal(warmupStorage({ fixture: 'anon' }), undefined)
})

test('storage distinguishes the instance admin, accountless members and weekly visits', async () => {
  assert.deepEqual(await fixtureStorage('anon', { cookies: [] }), { cookies: [], origins: [] })
  await fixtureStorage('admin', {
    cookies: [],
    read: async (path) => assert.equal(path, '/v1/admin/bank-sync/health'),
  })
  const profile = { demo: false, reviewScope: 'b'.repeat(64) }
  const origin = 'http://127.0.0.1:49153'
  const read = async (path) =>
    path === '/v1/user/me/profile' ? { profile } : { accounts: [{ myAccess: 'owner' }] }
  const options = { cookies: [], origin, read }
  await assert.rejects(fixtureStorage('blank', options), /accountless/)
  const state = await fixtureStorage('weekly', options)
  const [record] = state.origins[0].localStorage
  assert.equal(state.origins[0].origin, origin)
  assert.equal(record.name, 'wondermoney.review.visit')
  const dismissed = state.origins[0].localStorage.find(
    (entry) => entry.name === 'wm:setup-checklist:dismissedUntil',
  )
  assert(Number(dismissed?.value) > Date.now())
  assert.equal(JSON.parse(record.value).scope, profile.reviewScope)
  assert.ok(Math.abs(Date.now() - JSON.parse(record.value).at - 60000) < 5000)
  const returning = await fixtureStorage('returning', options)
  const [previous, checklist] = returning.origins[0].localStorage
  assert.equal(returning.origins[0].origin, origin)
  assert.equal(previous.name, record.name)
  const visit = JSON.parse(previous.value)
  assert.equal(visit.scope, profile.reviewScope)
  assert.ok(Math.abs(Date.now() - visit.at - 31 * 86400000) < 5000)
  assert.equal(checklist.name, dismissed.name)
  assert(Number(checklist.value) > Date.now())
  profile.demo = true
  await assert.rejects(fixtureStorage('weekly', options), /membership scope/)
  await assert.rejects(fixtureStorage('returning', options), /membership scope/)
})

test('cash-flow windows, scheduled shortfalls and settled charges use UTC calendar days', () => {
  const today = new Date('2027-01-01T22:00:00Z')
  const rows = (name) => moneyPlan(name, today).entries
  const day = (entry) => entry.date.toISOString().slice(0, 10)
  assert.deepEqual(rows('monthly').map(day), ['2026-11-05', '2026-11-12', '2026-12-05', '2026-12-12'])
  assert.deepEqual(
    rows('monthly').map((item) => item.amount),
    [1800, -900, 1800, -750],
  )
  assert.deepEqual(
    rows('weekly').map((item) => item.reviewed),
    [false],
  )
  assert.deepEqual(rows('returning'), rows('weekly'))
  assert.equal(rows('spend')[0].amount, -30)
  const { bills } = moneyPlan('shortfall', today)
  assert.deepEqual(
    bills.map((bill) => bill.name),
    ['Water', 'Power', 'Phone', 'Transit', 'Later bill'],
  )
  let balance = fixtures.shortfall.balance
  assert.deepEqual(
    bills.map((bill) => (balance -= bill.amount)),
    [25, 15, 5, -5, -15],
  )
  assert.deepEqual(rows('changed-charge').map(day), ['2026-12-24', '2026-12-31'])
  assert.deepEqual(
    rows('changed-charge').map((item) => item.amount),
    [-20, -25],
  )
})

test('waiting-key exposes the import option only with a pending key and loopback storage', async () => {
  const origin = 'http://127.0.0.1:49157'
  const local = fixtureRuntimeEnv('waiting-key', origin)
  assert.deepEqual(fixtureRuntimeEnv('blank', origin), {})
  assert.equal(new URL(local.S3_ENDPOINT).origin, origin)
  assert.equal(local.S3_PUBLIC_ENDPOINT, local.S3_ENDPOINT)
  assert.equal(local.AWS_EC2_METADATA_DISABLED, 'true')
  for (const target of [
    'http://localhost:3000',
    'http://127.0.0.1:99999',
    origin + '@example.org',
    origin + '/external',
  ]) {
    assert.throws(() => fixtureRuntimeEnv('waiting-key', target), /loopback/)
  }
  const credential = { pending: {}, status: 'pending' }
  const features = { bankSyncProviders: ['enable_banking'], bankSyncCredentials: 'user', fileStorage: true }
  const read = async (path) =>
    ({
      '/v1/account': { accounts: [] },
      '/v1/instance': { features },
      '/v1/user/enable-banking-credential': credential,
    })[path]
  const check = () => fixtureStorage('waiting-key', { cookies: [], read })
  await check()
  features.fileStorage = false
  await assert.rejects(check(), /inactive personal bank key/)
  features.fileStorage = true
  credential.status = 'active'
  await assert.rejects(check(), /inactive personal bank key/)
})

test('only calculator receives a pending budget review in the owner browser', async () => {
  const h = harness()
  const account = await prepareFixture('calculator', h)
  assert.equal(account.fixture, 'calculator')
  assert.deepEqual(h.actions, [{ review: true }])
  const accounts = [{ accountKey: 7, accountName: 'ActivoBank Current Account', myAccess: 'owner' }]
  const setup = { cookies: [], read: async () => ({ accounts, categories: [ownCategory] }) }
  const { cookies } = await fixtureStorage(account.fixture, setup)
  const handoff = cookies.find((cookie) => cookie.name === 'wm_calc_handoff')
  assert.equal(handoff.httpOnly, true)
  assert.equal(handoff.domain, '127.0.0.1')
  assert.equal(handoff.path, '/')
  const payload = JSON.parse(Buffer.from(handoff.value, 'base64url').toString('utf8'))
  assert.equal(payload.target, 'budget')
  assert.equal(payload.items[0].recurrency, 'MONTHLY')
  assert.equal(payload.incomes[0].recurrency, 'ANNUALLY')
  assert.deepEqual((await fixtureStorage('owner', setup)).cookies, [])
})

test('sales closes two invented positions in the reviewer portfolio, years before its sample prices', async () => {
  const now = new Date('2027-01-01T00:00:00Z')
  const { assets, trades } = salesPlan(now)
  for (const { symbol } of assets) {
    const own = trades.filter((trade) => trade.symbol === symbol)
    const held = own.reduce((sum, { type, quantity }) => sum + (type === 'BUY' ? quantity : -quantity), 0)
    assert.equal(held, 0)
    assert.deepEqual(own, own.toSorted((a, b) => a.date - b.date))
  }
  assert.ok(trades.every(({ date }) => now - date > 2 * 365 * 86400000))
  assert.equal(new Set(trades.filter((t) => t.type === 'SELL').map((t) => t.date.getUTCFullYear())).size, 2)

  const h = harness()
  const account = await prepareFixture('sales', h)
  assert.equal(account.fixture, 'sales')
  assert.deepEqual(h.actions, [{ review: true }, { fixture: 'sales', ownerEmail: account.email }])

  const accounts = [{ accountKey: 7, accountName: 'ActivoBank Current Account', myAccess: 'owner' }]
  const report = {
    completeness: { isComplete: true },
    totals: { sales: 3, realizedGain: 70.5 },
    closedPositions: [
      { symbol: 'EXEN', realizedGain: 95 },
      { symbol: 'EXFD', realizedGain: -24.5 },
    ],
  }
  const read = async (path) => (path === '/v1/account' ? { accounts } : report)
  await fixtureStorage('sales', { cookies: [], read })
  report.closedPositions.pop()
  await assert.rejects(fixtureStorage('sales', { cookies: [], read }), /closed positions/)
})

test('transfer-edited adds the incoming entry through the API, then corrects it by hand', async () => {
  assert.ok(fixtures['transfer-edited'].separatePhone)
  // A stand-in for the two accounts: a transfer adds the entry, and an amount edit changes one row.
  function api({ corrects = true } = {}) {
    const opening = { transactionKey: 0, settlementAmount: 1000 }
    const rows = { 51: [opening], 52: [opening] }
    const accounts = [{ accountKey: 51, accountName: 'Current account', myAccess: 'owner' }]
    const currencies = [{ currencyKey: 9, code: 'EUR' }]
    const sent = []
    return {
      cookies: [],
      sent,
      read: async (path) => {
        if (path === '/v1/account') return { accounts }
        if (path === '/v1/account/currencies') return { currencies }
        if (path === '/v1/account/transaction-types')
          return { transactionTypes: [{ transactionTypeKey: 3, name: 'PAYMENT' }] }
        return { transactions: structuredClone(rows[path.split('/')[3]]) }
      },
      write: async (method, path, body) => {
        sent.push([method, path, body])
        if (path === '/v1/account/offline') return Response.json({ accountKey: 52 })
        if (method === 'POST') {
          rows[51].unshift({ transactionKey: 1, settlementAmount: -body.settlementAmount })
          return
        }
        if (body.transferIncoming) rows[52].unshift({ transactionKey: 2, settlementAmount: transfer.amount })
        else if (corrects) rows[52][0].settlementAmount = body.updatedAmount
      },
    }
  }
  const ready = api()
  await fixtureStorage('transfer-edited', ready)
  // The flows find the payment by its merchant.
  const [[method, path, payment]] = ready.sent
  assert.deepEqual([method, path], ['POST', '/v1/account/51/transaction'])
  assert.equal(payment.transactionMerchantName, transfer.merchant)
  assert.equal(payment.transactionTypeId, 3)
  assert.deepEqual(ready.sent.slice(1), [
    [
      'POST',
      '/v1/account/offline',
      { currencyId: 9, currentBalance: 500, name: transfer.destination, returnAccountKey: true },
    ],
    [
      'PATCH',
      '/v1/account/transaction/1',
      {
        transactionType: 'TRANSFER_OUT',
        transferDestination: { key: 52, type: 'account' },
        transferIncoming: {},
      },
    ],
    ['PATCH', '/v1/account/transaction/2', { updatedAmount: transfer.received }],
  ])
  await assert.rejects(fixtureStorage('transfer-edited', api({ corrects: false })), /one transaction of 195/)
})

test('imports enables the owner dialogs without storage credentials or bank providers', async () => {
  const h = harness()
  const account = await prepareFixture('imports', h)
  assert.equal(account.fixture, 'imports')
  assert.deepEqual(h.actions, [{ review: true }])
  const origin = 'http://127.0.0.1:49153'
  const env = fixtureRuntimeEnv('imports', origin)
  assert.equal(env.S3_ENDPOINT, origin + '/qa-no-uploads')
  assert.equal(env.S3_PUBLIC_ENDPOINT, env.S3_ENDPOINT)
  assert.equal(env.BANK_PROVIDERS, undefined)
  assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true')
  assert.throws(() => fixtureRuntimeEnv('imports', 'https://example.com'), /loopback/)
  const accounts = [{ accountKey: 7, accountName: 'ActivoBank Current Account', myAccess: 'owner' }]
  const features = { fileStorage: false }
  const read = async (path) => (path === '/v1/instance' ? { features } : { accounts })
  await assert.rejects(fixtureStorage('imports', { cookies: [], read }), /file storage/)
  features.fileStorage = true
  await fixtureStorage('imports', { cookies: [], read })
})

test('Budgets can review the seeded detected bill but not a confirmed or inaccessible one', async () => {
  const { entries, bills, lines } = moneyPlan('candidate', new Date('2027-01-01T22:00:00Z'))
  assert.deepEqual(
    entries.map((e) => e.date.toISOString().slice(0, 10)),
    ['2026-12-17', '2026-12-24', '2026-12-31'],
  )
  assert.equal(lines[0].year, 2027)
  assert.equal(lines[0].month, 1)
  const accounts = [{ accountKey: 3, myAccess: 'owner' }]
  const budgets = [{ name: 'Monthly groceries' }]
  const item = {
    accountKey: { accountKey: 3 },
    recurringSeriesKey: 1,
    confidenceScore: bills[0].confidenceScore,
    displayName: bills[0].name,
    status: 'candidate',
    type: 'bill',
    source: 'detected',
  }
  const check = (patch, list = budgets) =>
    fixtureStorage('candidate', {
      cookies: [],
      read: async (path) => {
        if (path === '/v1/budget/full') return { budgets: list }
        if (path === '/v1/recurring') return { items: [{ ...item, ...patch }] }
        assert.equal(path, '/v1/account')
        return { accounts }
      },
    })
  await check({})
  for (const patch of [{ accountKey: null }, { status: 'confirmed' }, { confidenceScore: 90 }])
    await assert.rejects(check(patch), /editable recurring candidate/)
  await assert.rejects(check({}, []), /editable recurring candidate/)
})
