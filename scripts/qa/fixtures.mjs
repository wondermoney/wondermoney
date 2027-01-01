import { fork } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fixtures, fixtureEnvironment } from './fixtures/plan.mjs'
import { keepCategory } from './fixtures/category.mjs'
import { dividendEnvironment, verifyDividends } from './fixtures/dividends.mjs'
import { verifyOverrun } from './fixtures/overrun.mjs'
import { verifySales } from './fixtures/sales.mjs'
import { checkSpending } from './fixtures/spending.mjs'
import { makeTransfer } from './fixtures/transfer.mjs'

export const fixtureNames = Object.freeze(Object.keys(fixtures))

export function checkFixtureWorker(fixture, worker) {
  if (worker && fixtures[fixture]?.join === 'native')
    throw Error('Native household invitations require the worker to stay off')
  if (worker && fixture === 'unavailable')
    throw Error('The synthetic bank fixture requires the worker to stay off')
  if (worker && fixtures[fixture]?.dividends)
    throw Error('The market data stand-in has no prices and requires the worker to stay off')
  if (worker && ['offer', 'enrolled'].includes(fixtures[fixture]?.review))
    throw Error('Reminder fixtures require the delivery worker to stay off')
}

export async function prepareAccounts({ fixture, apiOnly, device }, inputs) {
  const member = () => prepareFixture(fixture, inputs)
  const account = await member()
  // Revealing an answer, finishing a week, disabling reminders and retrying a
  // lookup change server-side state. A fresh browser alone cannot replay them.
  if (!apiOnly && fixtures[fixture].separatePhone) {
    account.phone = await member()
    if (device) account.native = await member()
  }
  return account
}

// Compile admin routes signed out. The fixture check uses one of five allowed
// admin requests, then each browser needs two for health and failing connections.
export function warmupStorage({ fixture, storage }) {
  return fixtures[fixture]?.instanceAdmin ? undefined : storage
}

export function fixtureRuntimeEnv(fixture, apiOrigin) {
  // The acceptance notification explicitly skips the log driver.
  if (fixtures[fixture]?.join === 'native') return { EMAIL_DRIVER: 'log' }
  // Only expose the local review UI. No session or bank keys are configured.
  if (fixture === 'unavailable') return { BANK_PROVIDERS: 'enable_banking' }
  if (fixtures[fixture]?.dividends) return dividendEnvironment()
  const example = fixtures[fixture]?.example
  if (!example && fixture !== 'waiting-key' && fixture !== 'imports') return {}
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(apiOrigin) || Number(apiOrigin.split(':').at(-1)) > 65535)
    throw Error('Expected the QA API loopback origin')
  // Only these local stacks advertise their seeded example household.
  // The signed-in visitor reads it through /v1/example in their own session.
  if (example) return { DEMO_SIGN_IN_ENABLED: 'true' }
  // The waiting-key and imports journeys stop before upload. Keep both S3
  // endpoints on an unused path of the supervisor's own API. Any attempted
  // upload fails locally. No AWS defaults, buckets or hosted credentials.
  const endpoint = apiOrigin + '/qa-no-uploads'
  return {
    ...(fixture === 'waiting-key' ? { BANK_PROVIDERS: 'enable_banking' } : {}),
    AWS_ACCESS_KEY_ID: randomBytes(16).toString('hex'),
    AWS_SECRET_ACCESS_KEY: randomBytes(32).toString('hex'),
    AWS_EC2_METADATA_DISABLED: 'true',
    S3_BUCKET: 'qa-no-uploads',
    S3_ENDPOINT: endpoint,
    S3_PUBLIC_ENDPOINT: endpoint,
    S3_FORCE_PATH_STYLE: 'true',
  }
}

// Load the API in a separate process, just as the API server does. This keeps
// dotenv, development SQL traces and credentials out of the supervisor's logs.
async function apply(env, request) {
  const task = fork(new URL('./fixtures/run.mjs', import.meta.url), {
    cwd: new URL('../../apps/api/', import.meta.url),
    env,
    execArgv: ['--import', 'tsx'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    timeout: 120000,
  })
  let stage = 'starting the local API helpers'
  task.on('message', (message) => {
    stage = message
  })
  const closed = once(task, 'close')
  task.send(request)
  const [exit] = await closed
  if (exit !== 0 || stage !== 'ready') throw Error('QA fixture failed while ' + stage)
}

// The caller verifies the owned Docker container before preparing its fresh
// wm_seed. This must finish before the first clone or any application starts.
export async function prepareFixture(fixture, { env, review, execute = apply }) {
  if (!fixtureNames.includes(fixture)) throw Error('Unsupported QA fixture')
  if (fixture === 'anon') return
  const local = fixtureEnvironment(env)
  if (fixture === 'owner') return review()
  if (fixture === 'imports' || fixture === 'calculator') return { ...(await review()), fixture }

  const plan = fixtures[fixture]
  if (plan.sales) {
    const owner = await review()
    await execute(local, { fixture, ownerEmail: owner.email })
    return { ...owner, fixture }
  }
  let ownerEmail
  if (plan.join) {
    ownerEmail = (await prepareFixture('blank', { env, review, execute })).email
  } else if (plan.role) {
    await execute(local, { fixture, reserve: true })
    ownerEmail = (await review()).email
    if (!/^test-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@wonder\.money$/.test(ownerEmail))
      throw Error('Expected a new synthetic household owner')
  }
  const account = {
    email: 'test-' + randomUUID() + '@wonder.money',
    password: randomBytes(24).toString('base64url'),
  }
  const pending = plan.join === 'native' ? { inviteToken: randomBytes(32).toString('hex') } : {}
  await execute(local, { fixture, ownerEmail, account, ...pending })
  return { ...account, fixture, ...pending }
}

// Called only after Better Auth verifies the new session and the API callback
// has resolved the membership. read() is bound to this stack's origin and cookies.
export async function fixtureStorage(fixture = 'owner', { cookies, origin, read, write }) {
  const state = { cookies: [...cookies], origins: [] }
  if (!fixtureNames.includes(fixture)) throw Error('Unsupported QA fixture')
  if (fixture === 'anon') return state
  const plan = fixtures[fixture]
  if (fixture === 'owner' || fixture === 'imports' || fixture === 'calculator' || plan.sales) {
    if (fixture === 'imports' && (await read('/v1/instance')).features?.fileStorage !== true)
      throw Error('Expected file storage on the local import fixture')
    const { accounts } = await read('/v1/account')
    const current = accounts?.find((row) => row.accountKey === plan.accountKey)
    if (
      current?.accountName !== 'ActivoBank Current Account' ||
      current.myAccess !== 'owner' ||
      current.closed
    )
      throw Error('Expected the seeded owner current account at key ' + plan.accountKey)
    if (plan.sales) await verifySales(read)
    if (plan.categoryKey) await keepCategory(plan.categoryKey, { read, write })
    if (fixture === 'calculator') {
      const proposal = {
        version: 1,
        locale: 'en',
        source: 'toolMortgage',
        target: 'budget',
        currency: 'EUR',
        items: [{ id: 'mortgage_payment', amount: 850, suggestedCategory: 'MORTGAGE', recurrency: 'MONTHLY' }],
        incomes: [{ id: 'salary_allowances', amount: 2200.02, recurrency: 'ANNUALLY' }],
      }
      state.cookies.push({
        name: 'wm_calc_handoff',
        value: Buffer.from(JSON.stringify(proposal)).toString('base64url'),
        path: '/',
        domain: '127.0.0.1',
        secure: false,
        httpOnly: true,
        sameSite: 'Lax',
        expires: Math.floor(Date.now() / 1000) + 30 * 60,
      })
    }
    return state
  }
  if (plan.instanceAdmin) {
    await read('/v1/admin/bank-sync/health')
    return state
  }
  if (plan.join === 'native') {
    const { members, viewerAppuserKey } = await read('/v1/household')
    const { accounts } = await read('/v1/account')
    if (
      !Array.isArray(accounts) ||
      accounts.length !== 0 ||
      members?.length !== 1 ||
      members[0].appuserKey !== viewerAppuserKey ||
      members[0].role !== 'owner'
    )
      throw Error('Expected the invitee to own an empty household alone')
    return state
  }
  if (plan.join === 'web') {
    const guide = await read('/v1/household/join-guide')
    if (guide?.hasAccounts !== false || guide?.role !== 'viewer' || !/^[a-f0-9]{64}$/.test(guide.joinScope))
      throw Error('Expected the new accountless viewer membership')
    // The client removes this path-scoped cookie on first render. Re-create
    // its handoff in the private storage file using this session's own scope.
    state.cookies.push({
      name: 'wm-joined',
      value: guide.joinScope,
      path: '/en/join',
      domain: '127.0.0.1',
      secure: false,
      httpOnly: false,
      sameSite: 'Lax',
      expires: -1,
    })
    return state
  }

  const { accounts } = await read('/v1/account')
  if (!Array.isArray(accounts)) throw Error('Missing fixture account list')
  if (plan.role) {
    const { members, viewerAppuserKey } = await read('/v1/household')
    const role = members.find((member) => member.appuserKey === viewerAppuserKey)?.role
    const shared = accounts.find((account) => account.accountKey === plan.accountKey)
    if (
      role !== plan.role ||
      shared?.accountName !== 'ActivoBank Current Account' ||
      shared.myAccess !== (role === 'viewer' ? 'read' : 'write')
    )
      throw Error('Wrong fixture household role or shared account access')
  } else if (plan.balance === undefined) {
    if (accounts.length) throw Error('Expected a new accountless household')
  } else if (
    accounts.length !== 1 ||
    accounts[0].myAccess !== 'owner' ||
    (plan.accountKey && accounts[0].accountKey !== plan.accountKey)
  ) {
    throw Error('Expected the fixture’s one editable account')
  }

  if (plan.example) {
    const { features } = await read('/v1/instance')
    const { profile } = await read('/v1/user/me/profile')
    if (features?.exampleData !== true || profile?.demo !== false)
      throw Error('Expected example data for a separate accountless visitor')
    const { household } = await read('/v1/example')
    if (!household?.name?.trim()) throw Error('Missing local example household')
  }
  if (plan.dividends) await verifyDividends(read)
  if (fixture === 'overrun' || fixture === 'budget-move') await verifyOverrun(read, new Date(), fixture === 'budget-move')
  if (fixture === 'budget-goals') {
    const { budgets } = await read('/v1/budget/full')
    const chosen = budgets?.find((row) => row.name === 'Everyday plan')
    if (budgets?.length !== 2 || chosen?.countsGoals !== true || chosen.countsGoalsAutomatically !== false)
      throw Error('Expected two household budgets, with the everyday one chosen to count goals')
    const { budget } = await read(`/v1/budget/${chosen.budgetKey}/${chosen.year}/${chosen.month}`)
    if (budget.goalContributions?.amount !== 100 || budget.incomes.length !== 1)
      throw Error('Expected €100 a month for goals against the income')
  }
  if (fixture === 'contribution') {
    const { availableToAssign, heldInBudget } = await read('/v1/goals/available-to-assign')
    if (availableToAssign !== 1000 || heldInBudget?.amount !== 300 || heldInBudget.isComplete !== true)
      throw Error('Expected €1,000 to assign, with €300 of it held by a budget category')
  }
  if (fixture === 'budget-adjustment' || fixture === 'budget-starting-balance') {
    const adjustment = fixture === 'budget-adjustment' ? 400 : 0
    const { budgets } = await read('/v1/budget/full')
    const [current] = budgets ?? []
    if (budgets?.length !== 1 || current.name !== 'Rolling plan') throw Error('Expected the one rolling budget')
    const { budget } = await read(`/v1/budget/${current.budgetKey}/${current.year}/${current.month}`)
    const row = budget.categories.find((category) => category.child_category_name === 'GROCERIES')
    if (
      row?.category_rollover_enabled !== adjustment > 0 ||
      row.category_adjustment !== adjustment ||
      row.category_available !== 50 + adjustment
    )
      throw Error('Expected a €50 plan with only the adjustment of its fixture')
  }
  if (plan.assistant) {
    const { features } = await read('/v1/instance')
    const { consent } = await read('/v1/assistant/consent')
    if (features?.ai?.assistant !== true || consent?.assistantEnabled !== false)
      throw Error('Expected an assistant that this member has not turned on')
  }
  if (fixture === 'candidate') {
    const { hasReviewableExpense } = await import('../../packages/shared/lib/recurring-review/index.ts')
    const { budgets } = await read('/v1/budget/full')
    const { items } = await read('/v1/recurring')
    if (
      budgets?.length !== 1 ||
      budgets[0].name !== 'Monthly groceries' ||
      items?.length !== 1 ||
      items[0].displayName !== 'Weekly produce box' ||
      !hasReviewableExpense(items, accounts)
    )
      throw Error('Expected a budget and one editable recurring candidate')
  }
  if (plan.unavailableSince) {
    const { features } = await read('/v1/instance')
    const credential = await read('/v1/user/enable-banking-credential')
    const { account, canReviewBankConnection } = await read('/v1/account/' + plan.accountKey)
    const { connections } = await read('/v1/banking/connections')
    if (
      features?.bankSync !== true ||
      features.bankSyncCredentials !== 'user' ||
      credential !== null ||
      !features.bankSyncProviders?.includes('enable_banking') ||
      account?.accountKey !== plan.accountKey ||
      account.closed !== false ||
      account.source !== 'open_banking' ||
      account.bankUnavailableSince !== plan.unavailableSince ||
      canReviewBankConnection !== true ||
      connections?.length !== 1 ||
      connections[0]?.provider !== 'EnableBanking' ||
      connections[0].institutionName !== 'Example Bank' ||
      connections[0].status !== 'expired'
    )
      throw Error('Expected the unavailable bank account and permission to review its expired connection')
    state.cookies.push({
      name: 'wm-privacy-mode',
      value: '1',
      path: '/',
      domain: '127.0.0.1',
      httpOnly: false,
      secure: false,
      expires: -1,
      sameSite: 'Lax',
    })
  }
  if (plan.everyday) {
    if (accounts[0].accountName !== 'Everyday' || (!plan.review && accounts[0].balance !== 1280))
      throw Error('Expected the settled Everyday example')
    await checkSpending(plan, { read, write })
  }
  if (fixture === 'transfer-edited') await makeTransfer(accounts[0], { read, write })
  if (plan.visitAgeMs) {
    const { profile } = await read('/v1/user/me/profile')
    if (profile?.demo !== false || !/^[a-f0-9]{64}$/.test(profile.reviewScope))
      throw Error('Missing review membership scope')
    const value = JSON.stringify({ scope: profile.reviewScope, at: Date.now() - plan.visitAgeMs })
    // The setup checklist takes priority over a review on Home.
    // Model a returning user who dismissed it, leaving the weekly marker unset.
    state.origins.push({
      origin,
      localStorage: [
        { name: 'wondermoney.review.visit', value },
        { name: 'wm:setup-checklist:dismissedUntil', value: String(Date.now() + 14 * 86400000) },
      ],
    })
  }
  if (fixture === 'waiting-key') {
    const { features } = await read('/v1/instance')
    const credential = await read('/v1/user/enable-banking-credential')
    if (
      features?.fileStorage !== true ||
      !features.bankSyncProviders?.includes('enable_banking') ||
      features.bankSyncCredentials !== 'user' ||
      credential?.status !== 'pending' ||
      !credential.pending
    )
      throw Error('Expected an inactive personal bank key and the statement import option')
  }
  return state
}
