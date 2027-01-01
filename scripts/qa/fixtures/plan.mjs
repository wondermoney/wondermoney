import { overrunPlan } from './overrun.mjs'
import { spendingPlan } from './spending.mjs'

// Numeric keys here are the paths used by Atlas. Check the reviewer seed's
// existing keys, and reserve new ones only on the fresh private template.
export const fixtures = {
  owner: { accountKey: 7, categoryKey: 40 },
  imports: { accountKey: 7 },
  calculator: { accountKey: 7 },
  sales: { accountKey: 7, sales: true },
  anon: {},
  mfa: {},
  viewer: { role: 'viewer', accountKey: 7 },
  member: { role: 'member', accountKey: 11 },
  manager: { role: 'admin', accountKey: 11 },
  admin: { instanceAdmin: true },
  empty: { onboarding: 'untouched' },
  example: { onboarding: 'untouched', example: true },
  'example-home': { example: true },
  startdesk: { onboarding: 'fresh' },
  startphone: { onboarding: 'fresh' },
  startios: { onboarding: 'fresh' },
  startandroid: { onboarding: 'fresh' },
  joindesk: { role: 'viewer', join: 'web' },
  joinphone: { role: 'viewer', join: 'web' },
  joinios: { role: 'viewer', join: 'native' },
  joinandroid: { role: 'viewer', join: 'native' },
  blank: {},
  wizarddesk: { tips: true, accountKey: 11, portfolioKey: 13 },
  wizardphone: { tips: true, accountKey: 12, portfolioKey: 14 },
  spend: { balance: 1000, spendingGoal: true },
  assistant: { balance: 1000, assistant: true },
  dividends: { dividends: true, separatePhone: true },
  'spending-checklist': { balance: 1696, everyday: true },
  'spending-answer': { balance: 1696, everyday: true, preview: true, separatePhone: true },
  'spending-week': { balance: 1696, everyday: true, preview: true, separatePhone: true, review: 'ready' },
  'review-offer': { balance: 1696, everyday: true, preview: true, review: 'offer' },
  'review-enrolled': {
    balance: 1696,
    everyday: true,
    preview: true,
    separatePhone: true,
    review: 'enrolled',
  },
  weekly: { balance: 1000, visitAgeMs: 60000 },
  returning: { balance: 1000, visitAgeMs: 31 * 86400000 },
  'waiting-key': {},
  monthly: { balance: 1000 },
  overrun: { balance: 1000 },
  'budget-move': { balance: 1000 },
  'budget-adjustment': { balance: 1000 },
  'budget-starting-balance': { balance: 1000 },
  contribution: { balance: 1000 },
  'budget-goals': { balance: 1000 },
  unavailable: { balance: 1000, accountKey: 42, unavailableSince: '2026-12-01T12:00:00.000Z' },
  shortfall: { balance: 35, accountKey: 42 },
  'changed-charge': { balance: 1000 },
  'transfer-edited': { balance: 1000, separatePhone: true },
  candidate: { balance: 1000 },
}

export function fixtureEnvironment(env) {
  if (
    env?.APP_ENV !== 'development' ||
    env.NODE_ENV !== 'development' ||
    env.DOTENV_CONFIG_PATH !== '/dev/null' ||
    env.DB_DATABASE !== 'wm_seed' ||
    env.DB_HOST !== '127.0.0.1' ||
    env.DB_USERNAME !== 'postgres' ||
    !/^[1-9]\d{0,4}$/.test(env.DB_PORT) ||
    Number(env.DB_PORT) > 65535 ||
    !/^[a-f0-9]{64}$/.test(env.DB_PASSWORD) ||
    Object.keys(env).some((key) =>
      /^(?:DATABASE_URL|ALLOW_REMOTE_DB|MIKRO_ORM_(?!MIGRATIONS_SNAPSHOT$)|PG(?:HOST|PORT|DATABASE|USER|PASSWORD|OPTIONS|SERVICE))/.test(
        key,
      ),
    )
  )
    throw Error('Fixtures require the private local QA seed database')
  // Never inherit a shell environment or enable delivery to external services.
  const keys = [
    'PATH',
    'HOME',
    'TMPDIR',
    'LANG',
    'TZ',
    'NODE_ENV',
    'APP_ENV',
    'DOTENV_CONFIG_PATH',
    'DB_DATABASE',
    'DB_HOST',
    'DB_PORT',
    'DB_USERNAME',
    'DB_PASSWORD',
    'MIKRO_ORM_MIGRATIONS_SNAPSHOT',
    'BETTER_AUTH_SECRET',
    'EMAIL_OPT_OUT_SIGNING_SECRET',
    'ADMIN_API_KEY',
    'INTERNAL_SERVICE_API_KEY',
    'CREDENTIAL_ENCRYPTION_KEY_V1',
  ]
  return Object.fromEntries(keys.filter((key) => key in env).map((key) => [key, env[key]]))
}

// UTC date arithmetic keeps the two full months and the forecast independent
// of the operator's time zone, the number of days in February and year rollover.
export function moneyPlan(fixture, now) {
  if (fixture === 'overrun' || fixture === 'budget-move') return overrunPlan(now, fixture === 'budget-move')
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const day = (offset) => new Date(Date.UTC(year, month, now.getUTCDate() + offset))
  const prior = (months, date) => new Date(Date.UTC(year, month - months, date))
  const entry = (date, amount, description, reviewed = true) => ({ date, amount, description, reviewed })
  const entries = []
  const bills = []
  if (fixture === 'candidate') {
    const name = 'Weekly produce box'
    for (const offset of [-15, -8, -1]) entries.push(entry(day(offset), -20, name))
    bills.push({ name, date: day(6), amount: 20, cadence: 'weekly', confidenceScore: 80 })
    return {
      entries,
      bills,
      opened: entries[0].date,
      budget: { name: 'Monthly groceries', periodStartDay: 1 },
      lines: [{ year, month: month + 1, amountBudgeted: 100, recurrency: 'MONTHLY' }],
    }
  }
  if (fixture === 'budget-goals') {
    // The month budget counts the goal, and the second household budget is what makes it a choice.
    return {
      entries,
      bills,
      opened: day(0),
      budget: { name: 'Everyday plan', periodStartDay: 1, countsGoals: true },
      income: { name: 'Salary', amount: 1800 },
      lines: [{ year, month: month + 1, amountBudgeted: 300, recurrency: 'MONTHLY' }],
      otherBudget: { name: 'Holiday plan', periodStartDay: 1 },
    }
  }
  if (fixture === 'budget-adjustment' || fixture === 'budget-starting-balance') {
    // One category, so its menu is the only one on the page. Rollover is what the starting one turns on.
    const adjusted = fixture === 'budget-adjustment'
    const plan = { amountBudgeted: 50, recurrency: 'MONTHLY', rolloverEnabled: adjusted }
    const next = prior(-1, 1)
    return {
      entries,
      bills,
      opened: day(0),
      budget: { name: 'Rolling plan', periodStartDay: 1 },
      lines: [
        { ...plan, year, month: month + 1, adjustment: adjusted ? 400 : null },
        // The month that what is left carries into.
        { ...plan, year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 },
      ],
    }
  }
  if (fixture === 'contribution') {
    // The only budget counts goals, so what its category holds shows beside the money for the goal.
    return {
      entries,
      bills,
      opened: day(0),
      budget: { name: 'Rolling plan', periodStartDay: 1 },
      lines: [{ year, month: month + 1, amountBudgeted: 50, recurrency: 'MONTHLY', adjustment: 300 }],
    }
  }
  if (fixture === 'monthly') {
    for (const months of [2, 1]) {
      entries.push(entry(prior(months, 5), 1800, 'Salary'))
      entries.push(entry(prior(months, 12), months === 2 ? -900 : -750, 'Rent'))
    }
  } else if (fixtures[fixture]?.visitAgeMs || fixtures[fixture]?.assistant || fixture === 'spend') {
    entries.push(entry(day(0), -30, 'Corner shop', fixture === 'spend'))
  } else if (fixture === 'shortfall') {
    for (const [offset, name] of ['Water', 'Power', 'Phone', 'Transit', 'Later bill'].entries())
      bills.push({ name, date: day(offset), amount: 10, cadence: 'quarterly' })
  } else if (fixture === 'changed-charge') {
    entries.push(entry(day(-8), -20, 'Studio membership'), entry(day(-1), -25, 'Studio membership'))
    bills.push({ name: 'Studio membership', date: day(6), amount: 25, cadence: 'weekly' })
  } else if (fixtures[fixture]?.everyday) return spendingPlan(fixtures[fixture], now)
  return { entries, bills, opened: entries[0]?.date ?? day(0) }
}
