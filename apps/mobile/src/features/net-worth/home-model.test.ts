import { initMobileI18n } from '@/lib/i18n'

import {
  balanceSheet,
  cashflowScale,
  chartScale,
  formatCompactMoney,
  formatPercentagePoints,
  formatSavingsRate,
  insightCategoryName,
  monthComparisonRange,
  netWorthChanges,
  noAccountsCard,
  oldestRefresh,
  savingsSummary,
  upcomingLoanPayments,
} from './home-model'
import { mapNetWorthSummary } from './net-worth-view-model'

describe('home model', () => {
  const today = new Date(2026, 10, 5)

  it('measures net worth against the close of last month and of the oldest month', () => {
    const changes = netWorthChanges([
      { date: '2026-08-31', value: 100 },
      { date: '2026-09-30', value: 180 },
      { date: '2026-10-31', value: 200 },
      { date: '2026-11-05', value: 210 },
    ], 210, today)
    expect(changes.lastMonth).toEqual({ delta: 10, since: '2026-10-31' })
    expect(changes.overHistory).toEqual({ delta: 110, since: '2026-08-31' })
    expect(netWorthChanges([{ date: '2026-10-31', value: 200 }], 210, today).overHistory).toBeNull()
  })

  it('measures no change from or across a month known only in part', () => {
    const months = [
      { date: '2026-07-31', value: 90, isComplete: true },
      { date: '2026-08-31', value: 100, isComplete: false },
      { date: '2026-09-30', value: 190, isComplete: true },
      { date: '2026-10-31', value: 200, isComplete: true },
    ]
    expect(netWorthChanges(months, 210, today)).toEqual({ lastMonth: { delta: 10, since: '2026-10-31' }, overHistory: { delta: 20, since: '2026-09-30' } })
    expect(netWorthChanges(months.slice(0, 2), 210, today)).toEqual({ lastMonth: null, overHistory: null })
  })

  it('measures no change across a month in which nothing is known', () => {
    const months = [{ date: '2026-08-31', value: 100 }, { date: '2026-10-31', value: 200 }, { date: '2026-11-05', value: 210 }]
    expect(netWorthChanges(months, 210, today)).toEqual({ lastMonth: { delta: 10, since: '2026-10-31' }, overHistory: null })
  })

  it('scales the axis from zero in two-significant-digit steps', () => {
    expect(chartScale([110_000, 136_530])).toEqual({ min: 0, max: 140_000, ticks: [0, 35_000, 70_000, 105_000, 140_000] })
    const negative = chartScale([-50, 120])
    expect(negative.min).toBeLessThanOrEqual(-50)
    expect(negative.max).toBeGreaterThanOrEqual(120)
  })

  it('formats compact axis money with the suffix after the digits', () => {
    expect(formatCompactMoney(140_000, 'EUR', 'en')).toBe('€140K')
    expect(formatCompactMoney(0, 'EUR', 'en')).toBe('€0')
    expect(formatCompactMoney(1_500_000, 'EUR', 'en')).toBe('€1.5M')
  })

  // German labels are ready for the app's German, which reads "de".
  it.each([
    ['en', '€0', '€96K', '€1.3M', '-€13K', '€1.4B'],
    ['pt-PT', '0 €', '96 mil €', '1,3 M €', '-13 mil €', '1,4 mM €'],
    ['es', '0 €', '96 mil €', '1,3 M €', '-13 mil €', '1400 M €'],
    ['fr', '0 €', '96 k €', '1,3 M €', '-13 k €', '1,4 Md €'],
    ['it', '0 €', '96K €', '1,3 Mln €', '-13K €', '1,4 Mld €'],
    ['de', '0 €', '96.000 €', '1,3 Mio. €', '-13.000 €', '1,4 Mrd. €'],
  ])('shortens axis money the way %s does', (locale, ...expected) => {
    expect([0, 96_000, 1_300_000, -13_000, 1_400_000_000].map((value) => formatCompactMoney(value, 'EUR', locale).replace(/\u00a0/g, ' '))).toEqual(expected)
  })

  // Jest's Node has the compact notation that Hermes lacks: the one web's axes use.
  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('names every line of a chart exactly, as web does, in %s', (locale) => {
    for (const currency of ['EUR', 'USD', 'CHF', 'JPY']) {
      const web = new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 10 })
      for (let high = 7; high < 5e9; high *= 1.37) {
        for (const low of [0, -high / 3]) {
          for (const tick of chartScale([low, high]).ticks) {
            expect(formatCompactMoney(tick, currency, locale)).toBe(web.format(tick === 0 ? 0 : tick))
          }
        }
      }
    }
  })

  it('tells evenly spaced lines apart when a step crosses a million', () => {
    const { ticks } = chartScale([0, 1_350_000])
    expect(ticks).toEqual([0, 340_000, 680_000, 1_020_000, 1_360_000])
    expect(ticks.map((tick) => formatCompactMoney(tick, 'EUR', 'en'))).toEqual(['€0', '€340K', '€680K', '€1.02M', '€1.36M'])
  })

  it('moves loans and negative balances to the owed side, as positives', () => {
    const sheet = balanceSheet([
      { type: 'accounts', name: 'Checking', balance: 1000 },
      { type: 'accounts', name: 'Card', balance: -200 },
      { type: 'loans', name: 'Car', balance: 300 },
      { type: 'portfolios', name: 'ISA', balance: 50 },
    ])
    expect(sheet.ownTotal).toBe(1050)
    expect(sheet.oweTotal).toBe(500)
    expect(sheet.own.map((group) => group.type)).toEqual(['accounts', 'portfolios'])
    expect(sheet.owe.map((group) => group.type)).toEqual(['accounts', 'loans'])
  })

  it('groups manually valued assets on the owned side, after portfolios and counted in its total', () => {
    const sheet = balanceSheet([
      { type: 'manualAssets', id: 7, name: 'Family home', balance: 250_000 },
      { type: 'accounts', name: 'Checking', balance: 1000 },
      { type: 'portfolios', name: 'ISA', balance: 50 },
      { type: 'loans', name: 'Mortgage', balance: 180_000 },
    ])
    expect(sheet.own.map((group) => [group.type, group.total])).toEqual([['accounts', 1000], ['portfolios', 50], ['manualAssets', 250_000]])
    expect(sheet.ownTotal).toBe(251_050)
    expect(sheet.oweTotal).toBe(180_000)
  })

  it("keeps each row's record id, so an account row can wear its institution's mark", () => {
    const sheet = balanceSheet([
      { type: 'accounts', id: 41, name: 'Checking', balance: 1000 },
      { type: 'accounts', name: 'Older API', balance: 10 },
    ])
    expect(sheet.own[0]?.rows.map((row) => row.id)).toEqual([41, undefined])
  })

  it('lists a portfolio already inside its account balance without adding it to any total', () => {
    const sheet = balanceSheet([
      { type: 'accounts', id: 5, name: 'Brokerage', balance: 10000 },
      { type: 'portfolios', id: 7, name: 'Shares', balance: 8000, countedInAccountId: 5 },
    ])
    expect(sheet.ownTotal).toBe(10000)
    expect(sheet.own[1]).toEqual({ type: 'portfolios', total: 0, rows: [{ key: 'portfolios:1', label: 'Shares', amount: 8000, id: 7, countedInAccountId: 5 }] })
  })

  it('has no total for a side of which nothing is known, and zero for one with nothing in it', () => {
    const unpriced = { type: 'portfolios', name: 'Shares', balance: 0 } as const
    expect(balanceSheet([unpriced], { assets: 1, loans: 0, portfolios: 1 })).toMatchObject({ ownTotal: null, oweTotal: 0 })
    expect(balanceSheet([{ type: 'accounts', name: 'Checking', balance: 100 }], { assets: 0, loans: 2, portfolios: 0 })).toMatchObject({ ownTotal: 100, oweTotal: null })
    // An account known to hold nothing is something known.
    expect(balanceSheet([{ type: 'accounts', name: 'Checking', balance: 0 }, unpriced], { assets: 1, loans: 0, portfolios: 1 }).ownTotal).toBe(0)
  })

  it("carries a member's share of a split account on either side", () => {
    const sheet = balanceSheet([
      { type: 'accounts', id: 5, name: 'House fund', balance: 600, sharePercent: 60 },
      { type: 'accounts', id: 6, name: 'Card', balance: -100, sharePercent: 50 },
    ])
    expect(sheet.own[0]?.rows).toEqual([{ key: 'accounts:0', label: 'House fund', amount: 600, id: 5, sharePercent: 60 }])
    expect(sheet.owe[0]?.rows).toEqual([{ key: 'accounts:1', label: 'Card', amount: 100, id: 6, sharePercent: 50 }])
  })

  it('diverges cash-flow bars from one zero line, oldest first', () => {
    const scale = cashflowScale([{ date: '2026-11-01T00:00:00.000Z', amount: 300 }, { date: '2026-10-01T00:00:00.000Z', amount: -100 }])
    expect(scale.zero).toBe(25)
    expect(scale.bars.map((bar) => bar.width)).toEqual([25, 75])
  })

  it('compares month-to-date with the same days of last month', () => {
    const early = monthComparisonRange(new Date(2026, 10, 5, 12))
    expect(early.samePoint).toBe(true)
    expect(early.from).toEqual(new Date(2026, 9, 1))
    expect(early.to).toEqual(new Date(2026, 9, 5, 23, 59, 59, 999))

    const lastDay = monthComparisonRange(new Date(2026, 10, 30, 12))
    expect(lastDay.samePoint).toBe(false)
    expect(lastDay.to).toEqual(new Date(2026, 9, 31, 23, 59, 59, 999))
  })

  it('labels a comparison that had to use the whole shorter month', () => {
    const range = monthComparisonRange(new Date(2026, 2, 30, 12))
    expect(range.samePoint).toBe(false)
    expect(range.to).toEqual(new Date(2026, 1, 28, 23, 59, 59, 999))
    expect(monthComparisonRange(new Date(2026, 2, 28, 12)).samePoint).toBe(true)
  })

  it('states this month beside the comparison period, with no delta without data', () => {
    const range = monthComparisonRange(new Date(2026, 10, 5, 12))
    const summary = savingsSummary(
      { expenses: 1400, income: 2000, savingsRate: 0.3 },
      { expenses: 1520, income: 1880, savingsRate: 0.1915 },
      range,
    )
    expect(summary).toMatchObject({
      income: 2000,
      spending: 1400,
      savingsRate: 0.3,
      incomeDelta: 120,
      spendingDelta: -120,
    })
    expect(summary?.savingsRateDelta).toBeCloseTo(10.85, 2)
    expect(summary?.comparison?.samePoint).toBe(true)

    const noComparison = savingsSummary({ expenses: 1400, income: 2000, savingsRate: 0.3 }, undefined, range)
    expect(noComparison?.comparison).toBeNull()
    expect(noComparison?.incomeDelta).toBeNull()
    expect(noComparison?.savingsRateDelta).toBeNull()

    expect(savingsSummary(undefined, undefined, range)).toBeNull()
  })

  it('formats the rate and its points in the reader’s locale', () => {
    expect(formatSavingsRate(0.3, 'en')).toBe('30%')
    expect(formatSavingsRate(null, 'en')).toBe('—')
    expect(formatPercentagePoints(10.85, 'en')).toBe('+10.9')
    expect(formatPercentagePoints(-3, 'en')).toBe('-3')
  })

  it('lists active loans due from today, soonest first', () => {
    const loan = (loanKey: number, nextPaymentDate: string | null, status = 'ACTIVE') => ({ loanKey, nextPaymentDate, status }) as never
    const due = upcomingLoanPayments([loan(1, '2026-12-01T00:00:00.000Z'), loan(2, '2026-11-01T00:00:00.000Z'), loan(3, '2026-11-20T00:00:00.000Z'), loan(4, '2026-11-10T00:00:00.000Z', 'CLOSED')], today)
    expect(due.map((item: { loanKey: number }) => item.loanKey)).toEqual([3, 1])
  })

  it('reports the oldest refresh', () => {
    const now = new Date('2026-11-05T12:00:00.000Z')
    const oldest = oldestRefresh([{ refreshedAt: '2026-11-04T10:00:00.000Z' }, { refreshedAt: null }, { refreshedAt: '2026-11-05T11:00:00.000Z' }], now)
    expect(oldest?.toISOString()).toBe('2026-11-04T10:00:00.000Z')
    expect(oldestRefresh([{ refreshedAt: null }], now)).toBeNull()
  })
  it('tolerates partial or missing data instead of throwing', () => {
    expect(balanceSheet(undefined)).toEqual({ isNetWorthKnown: true, own: [], owe: [], ownTotal: 0, oweTotal: 0 })
    expect(balanceSheet(null)).toEqual({ isNetWorthKnown: true, own: [], owe: [], ownTotal: 0, oweTotal: 0 })
    const partial = balanceSheet([
      { type: 'accounts', name: 'Checking', balance: 1000 },
      { type: 'accounts', name: 'Broken' } as never,
      null as never,
    ])
    expect(partial.ownTotal).toBe(1000)
    expect(netWorthChanges(undefined, 210, today)).toEqual({ lastMonth: null, overHistory: null })
    expect(netWorthChanges([{ date: '2026-10-31', value: Number.NaN }], 210, today).lastMonth).toBeNull()
    expect(chartScale(undefined).min).toBe(0)
    expect(cashflowScale(undefined)).toEqual({ zero: 0, bars: [] })
    expect(upcomingLoanPayments(undefined, today)).toEqual([])
    expect(oldestRefresh(undefined, new Date())).toBeNull()
    expect(mapNetWorthSummary({ currencyCode: 'EUR', totalNetWorth: 5 } as never)).toMatchObject({ rows: [], completeness: 'unknown' })
  })
})

describe('noAccountsCard', () => {
  it('shows only once the account list has loaded empty', () => {
    expect(noAccountsCard({ accounts: undefined, readOnly: false, fileStorage: true })).toBeNull()
    expect(noAccountsCard({ accounts: [{}], readOnly: false, fileStorage: true })).toBeNull()
    expect(noAccountsCard({ accounts: [], readOnly: false, fileStorage: true })).toEqual({ importAvailable: true })
  })

  it('is never offered to a household viewer, who cannot add an account', () => {
    expect(noAccountsCard({ accounts: [], readOnly: true, fileStorage: true })).toBeNull()
  })

  it('leaves the import out where the server stores no files', () => {
    expect(noAccountsCard({ accounts: [], readOnly: false, fileStorage: false })).toEqual({ importAvailable: false })
  })
})

describe('home insights', () => {
  it.each([
    ['pt-PT', 'Alimentação', 'Alimentação / Mercearia'],
    ['es', 'Alimentación', 'Alimentación / Supermercado'],
    ['it', 'Alimentari', 'Alimentari / Spesa alimentare'],
    ['fr', 'Alimentation', 'Alimentation / Courses'],
    ['de', 'Essen', 'Essen / Lebensmittel'],
  ])('names system categories in %s', async (locale, food, groceries) => {
    const { t } = await initMobileI18n(locale)
    expect(insightCategoryName({ categoryName: 'FOOD' }, t)).toBe(food)
    expect(insightCategoryName({ categoryName: 'GROCERIES', parentCategoryName: 'FOOD' }, t)).toBe(groceries)
  })

  it('keeps a person\'s own category name', async () => {
    const { t } = await initMobileI18n('pt-PT')
    expect(insightCategoryName({ categoryName: 'Padaria do bairro', parentCategoryName: 'FOOD' }, t)).toBe('Alimentação / Padaria do bairro')
    expect(insightCategoryName({ categoryName: 'Food', parentCategoryName: null }, t)).toBe('Food')
  })
})
