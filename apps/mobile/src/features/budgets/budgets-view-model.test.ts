import { initMobileI18n } from '@/lib/i18n'

import { budgetCategoryRowSchema, budgetsResponseSchema, type BudgetRecurrence } from './budgets-contract'
import { adjacentBudgetPeriod, budgetMonthOf, budgetMonthTitle, budgetPace, budgetPeriodLabel, budgetsLead, budgetYearToDateMonth, budgetYearViewMonth, groupBudgetsByVisibility, isUnplanned, linkableBudgetAccounts, mapBudget, mapBudgetYear, normalizePlannedMonthly } from './budgets-view-model'
import { budgetFixture, budgetYearFixture, childRow, fixtureT, parentRow, rolloverChildRow } from './test-fixtures'

const child = (
  id: number,
  parentName: string,
  rawPlanned: number,
  recurrence: BudgetRecurrence | null,
  spent: number,
) => ({
  ...childRow,
  category_key: id,
  parent_category_name: parentName,
  child_category_name: `Child ${id}`,
  category_budgeted_amount: rawPlanned,
  category_recurrency: recurrence,
  category_amount: spent,
})

describe('budget recurrence normalization', () => {
  it.each([
    ['MONTHLY_14', 140],
    ['MONTHLY', 120],
    ['QUARTERLY', 40],
    ['BI_ANNUALLY', 20],
    ['ANNUALLY', 10],
    [null, 10],
  ] as const)('normalizes %s using the API occurrence semantics', (recurrence, expected) => {
    expect(normalizePlannedMonthly(120, recurrence)).toBe(expected)
  })
})

describe('budget view model', () => {
  it.each([
    ['pt-PT', 'Dependentes', 'Serviços de streaming'],
    ['es', 'Dependientes', 'Servicios de streaming'],
    ['it', 'Familiari a carico', 'Servizi di streaming'],
    ['fr', 'Personnes à charge', 'Services de streaming'],
    ['de', 'Angehörige', 'Streaming'],
    ['en', 'Dependents', 'Streaming Services'],
  ])('shows system categories in %s and keeps a person\'s own', async (locale, parent, streaming) => {
    const { t } = await initMobileI18n(locale)
    const categories = [
      { ...parentRow, parent_category_name: 'DEPENDENTS' },
      { ...childRow, category_key: 11, parent_category_name: 'DEPENDENTS', child_category_name: 'STREAMING_SERVICES' },
      { ...childRow, category_key: 12, category_is_system_category: false, parent_category_name: 'DEPENDENTS', child_category_name: 'Piano lessons' },
    ]
    const month = mapBudget({ ...budgetFixture, categories }, t)
    expect(month.categories.map((category) => [category.name, category.children.map((child) => child.name)])).toEqual([[parent, [streaming, 'Piano lessons']]])
    expect(mapBudgetYear({ ...budgetYearFixture, categories }, t).categories[0]?.name).toBe(parent)
  })

  it('derives mixed group plans from normalized children and uses parent spent once', () => {
    const categories = [
      { ...parentRow, category_amount: 100, category_budgeted_amount: 1_000 },
      child(11, 'Home', 120, 'MONTHLY', 60),
      child(12, 'Home', 120, 'QUARTERLY', 30),
      child(13, 'Home', 120, 'ANNUALLY', 10),
    ]
    const value = mapBudget({ ...budgetFixture, categories }, fixtureT)
    expect(value.categories[0]).toMatchObject({ planned: 170, spent: 100, remaining: 70, progressPercentage: 100 / 1.7 })
    expect(value.categories[0].children.map(({ planned, remaining }) => ({ planned, remaining }))).toEqual([
      { planned: 120, remaining: 60 },
      { planned: 40, remaining: 10 },
      { planned: 10, remaining: 0 },
    ])
    expect(value.totals).toMatchObject({ planned: 170, spent: 100, remaining: 70 })
  })

  it('keeps children grouped by parent identity after parsing the budget response', () => {
    const categories = [
      { ...parentRow, category_key: 10, parent_category_name: 'Home' },
      { ...parentRow, category_key: 20, parent_category_name: 'Home' },
      { ...child(21, 'Home', 60, 'MONTHLY', 30), parent_category_key: 20 },
    ].map((row) => budgetCategoryRowSchema.parse(row))
    const value = mapBudget({ ...budgetFixture, categories }, fixtureT)

    expect(value.categories.map((row) => [row.id, row.children.map((entry) => entry.id)])).toEqual([[10, []], [20, [21]]])
    expect(value.totals.planned).toBe(60)
  })

  it('measures remaining, progress and over against the available amount when rollover carries', () => {
    const surplus = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_amount: 120 }, rolloverChildRow(40, { category_amount: 120 })] }, fixtureT)
    const [rent] = surplus.categories[0].children
    expect(rent).toMatchObject({ budgeted: 100, rolledOver: 40, planned: 140, remaining: 20, overspent: false, rolloverEnabled: true, rolloverIncomplete: false })
    expect(rent.progressPercentage).toBeCloseTo(120 / 1.4)
    expect(surplus.categories[0]).toMatchObject({ budgeted: 100, rolledOver: 40, planned: 140, remaining: 20, overspent: false, rolloverEnabled: true })
    expect(surplus.totals).toMatchObject({ planned: 140, spent: 120, remaining: 20, overspent: false })

    const overspent = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_amount: 80 }, { ...rolloverChildRow(-25, { category_amount: 80 }), category_rollover_incomplete: true }] }, fixtureT)
    expect(overspent.categories[0].children[0]).toMatchObject({ budgeted: 100, rolledOver: -25, planned: 75, remaining: -5, overspent: true, rolloverIncomplete: true })
    expect(overspent.categories[0]).toMatchObject({ rolledOver: -25, planned: 75, overspent: true, rolloverIncomplete: true })
  })

  it('adds the rollover to the recurrence-normalized plan, not the raw amount', () => {
    const value = mapBudget({ ...budgetFixture, categories: [parentRow, rolloverChildRow(15, { category_budgeted_amount: 120, category_recurrency: 'QUARTERLY', category_amount: 0 })] }, fixtureT)
    expect(value.categories[0].children[0]).toMatchObject({ rawAmount: 120, budgeted: 40, rolledOver: 15, planned: 55 })
  })

  it('adds the month\'s adjustment to what a line may spend, never to its plan', () => {
    const value = mapBudget({ ...budgetFixture, categories: [parentRow, { ...rolloverChildRow(40), category_adjustment: -15 }] }, fixtureT)
    expect(value.categories[0].children[0]).toMatchObject({ adjustment: -15, budgeted: 100, planned: 125, rolledOver: 40 })
    expect(value.categories[0]).toMatchObject({ adjustment: -15, budgeted: 100, planned: 125 })
    expect(value.totals).toMatchObject({ budgeted: 100, planned: 125 })
  })

  it('keeps a category with only an adjustment among the planned ones', () => {
    const idle = { category_amount: 0, category_budgeted_amount: 0 }
    const [group] = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, ...idle }, { ...rolloverChildRow(0, idle), category_adjustment: 400 }] }, fixtureT).categories
    expect(isUnplanned(group!)).toBe(false)
  })

  it('reads a budget without rollover exactly as before', () => {
    const value = mapBudget(budgetFixture, fixtureT)
    expect(value.rolloverCarriesOverspend).toBe(true)
    expect(value.categories[0].children[0]).toMatchObject({ budgeted: 100, rolledOver: 0, planned: 100, remaining: -20, rolloverEnabled: false })
  })

  it('produces consistent list and detail plans despite different API parent values', () => {
    const children = [child(11, 'Home', 120, 'MONTHLY', 50), child(12, 'Home', 120, 'QUARTERLY', 20)]
    const full = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_budgeted_amount: 240, category_amount: 70 }, ...children] }, fixtureT)
    const detail = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_budgeted_amount: 160, category_amount: 70 }, ...children] }, fixtureT, { year: 2026, month: 7 })
    expect(full.totals).toEqual(detail.totals)
    expect(full.categories[0].planned).toBe(160)
    expect(detail.categories[0].planned).toBe(160)
  })

  it('retains raw per-occurrence child amounts separately and never marks parent aggregates as editable children', () => {
    const value = mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_budgeted_amount: 999 }, child(11, 'Home', 120, 'QUARTERLY', 30), child(12, 'Home', 75, null, 10)] }, fixtureT)
    expect(value.categories[0].children.map(({ id, rawAmount, planned, recurrence }) => ({ id, rawAmount, planned, recurrence }))).toEqual([
      { id: 11, rawAmount: 120, planned: 40, recurrence: 'QUARTERLY' },
      { id: 12, rawAmount: 75, planned: 6.25, recurrence: null },
    ])
    expect(value.categories[0]).not.toHaveProperty('rawAmount')
  })

  it('keeps zero normalized plans unavailable while preserving overspend and negative remaining', () => {
    const value = mapBudget({
      ...budgetFixture,
      categories: [
        { ...parentRow, category_amount: 4, category_budgeted_amount: 999 },
        child(11, 'Home', 0, 'MONTHLY_14', 4),
      ],
    }, fixtureT)
    expect(value.totals).toMatchObject({ planned: 0, spent: 4, remaining: -4, progressPercentage: null, meterPercentage: 0, overspent: true })
    expect(value.categories[0].children[0]).toMatchObject({ planned: 0, spent: 4, remaining: -4, progressPercentage: null, meterPercentage: 0, overspent: true })
  })

  it('keeps positive overspend progress honest while clamping only the meter', () => {
    const value = mapBudget(budgetFixture, fixtureT)
    expect(value.totals).toMatchObject({ remaining: -20, overspent: true, progressPercentage: 120, meterPercentage: 100 })
    expect(value.categories[0].children[0]).toMatchObject({ remaining: -20, progressPercentage: 120, meterPercentage: 100 })
  })

  it('uses requested detail period over inconsistent response metadata and deduplicates account context', () => {
    const value = mapBudget({ ...budgetFixture, year: 2022, month: 2, accounts: [...budgetFixture.accounts, ...budgetFixture.accounts] }, fixtureT, { year: 2027, month: 9 })
    expect(value).toMatchObject({ year: 2027, month: 9 })
    expect(value.accounts).toHaveLength(1)
  })

  it('rolls month navigation across years', () => {
    expect(adjacentBudgetPeriod(2026, 1, -1)).toEqual({ year: 2025, month: 12 })
    expect(adjacentBudgetPeriod(2026, 12, 1)).toEqual({ year: 2027, month: 1 })
    expect(adjacentBudgetPeriod(2026, 7, 1)).toEqual({ year: 2026, month: 8 })
  })
})

describe('budget year view model', () => {
  it('reuses month recurrence normalization unchanged on pre-summed category rows', () => {
    const value = mapBudgetYear(budgetYearFixture, fixtureT)
    // A category budgeted at 1200/year (already summed across 12 monthly rows of 100 each) with
    // MONTHLY recurrence normalizes back to 1200 for the year, matching the true annual total.
    expect(value.categories[0].children[0]).toMatchObject({ planned: 1200, spent: 1200, remaining: 0, overspent: false })
    expect(value.totals).toMatchObject({ planned: 1200, spent: 1200 })
  })

  it('annualizes each already-monthly-equivalent income without reapplying recurrence', () => {
    const value = mapBudgetYear(budgetYearFixture, fixtureT)
    expect(value.totalIncome).toBe(24_000)
    const value2 = mapBudgetYear({ ...budgetYearFixture, incomes: [{ amount: 2000, name: 'Salary', recurrency: 'MONTHLY' }, { amount: 500, name: 'Freelance', recurrency: 'MONTHLY' }] }, fixtureT)
    expect(value2.totalIncome).toBe(30_000)
  })

  it('has no month field, uses the requested year over inconsistent response metadata, and deduplicates accounts', () => {
    const value = mapBudgetYear({ ...budgetYearFixture, year: 2020, accounts: [...budgetYearFixture.accounts, ...budgetYearFixture.accounts] }, fixtureT, 2027)
    expect(value).not.toHaveProperty('month')
    expect(value.year).toBe(2027)
    expect(value.accounts).toHaveLength(1)
  })

  it('falls back to response year when no authoritative year is given', () => {
    expect(mapBudgetYear(budgetYearFixture, fixtureT).year).toBe(2026)
  })
})

describe('budgetMonthOf', () => {
  it('is the calendar month of the UTC day for a budget starting on the 1st', () => {
    expect(budgetMonthOf(1, new Date('2026-11-30T23:30:00Z'))).toEqual({ year: 2026, month: 11 })
    expect(budgetMonthOf(undefined, new Date('2026-12-01T00:00:00Z'))).toEqual({ year: 2026, month: 12 })
  })

  it('moves to the next month from the start day on, as the API does', () => {
    expect(budgetMonthOf(25, new Date('2026-11-24T23:59:59Z'))).toEqual({ year: 2026, month: 11 })
    expect(budgetMonthOf(25, new Date('2026-11-25T00:00:00Z'))).toEqual({ year: 2026, month: 12 })
    expect(budgetMonthOf(25, new Date('2026-12-25T00:00:00Z'))).toEqual({ year: 2027, month: 1 })
  })
})

describe('budgetYearViewMonth', () => {
  it("opens the current budget month in the year it is in, which the budget's start day decides", () => {
    expect(budgetYearViewMonth(2026, 25, new Date('2026-11-24T12:00:00Z'))).toBe(11)
    expect(budgetYearViewMonth(2026, 25, new Date('2026-11-25T12:00:00Z'))).toBe(12)
    expect(budgetYearViewMonth(2026, 1, new Date('2026-11-25T12:00:00Z'))).toBe(11)
    expect(budgetYearViewMonth(2026, undefined, new Date('2026-11-25T12:00:00Z'))).toBe(11)
    expect(budgetYearViewMonth(2027, 25, new Date('2026-12-25T12:00:00Z'))).toBe(1)
  })

  it("keeps today's calendar month for any other year", () => {
    expect(budgetYearViewMonth(2025, 25, new Date('2026-11-25T12:00:00Z'))).toBe(11)
    expect(budgetYearViewMonth(2028, 25, new Date('2026-11-25T12:00:00Z'))).toBe(11)
    // On 25 December the current budget month is January 2027: 2026 is then a past year.
    expect(budgetYearViewMonth(2026, 25, new Date('2026-12-25T12:00:00Z'))).toBe(12)
  })
})

describe('budgetYearToDateMonth', () => {
  const november2026 = new Date('2026-11-05T12:00:00Z')

  it('stops the current year at the current month', () => {
    expect(budgetYearToDateMonth(2026, 1, november2026)).toBe(11)
  })

  it('covers every month of a past year', () => {
    expect(budgetYearToDateMonth(2025, 1, november2026)).toBe(12)
    expect(budgetYearToDateMonth(2025, 25, november2026)).toBe(12)
  })

  it('has no year to date for a year that has not started', () => {
    expect(budgetYearToDateMonth(2027, 1, november2026)).toBeNull()
    expect(budgetYearToDateMonth(2027, 25, november2026)).toBeNull()
  })

  // The same cases as web's `budgetYearToDateMonth` (apps/web/lib/budget/period.test.ts).
  it("reads the current month from the budget's start day, in UTC like web and the API", () => {
    // From 25 November a budget whose months start on the 25th is in December.
    expect(budgetYearToDateMonth(2026, 25, new Date('2026-11-24T23:00:00Z'))).toBe(11)
    expect(budgetYearToDateMonth(2026, 25, new Date('2026-11-25T00:00:00Z'))).toBe(12)
    // From 25 December it is in January of next year: this year is complete, and next year has begun.
    const christmas = new Date('2026-12-25T12:00:00Z')
    expect(budgetYearToDateMonth(2026, 25, christmas)).toBe(12)
    expect(budgetYearToDateMonth(2027, 25, christmas)).toBe(1)
  })

  it('treats a server without month start days as the calendar month', () => {
    expect(budgetYearToDateMonth(2026, undefined, new Date('2026-11-25T00:00:00Z'))).toBe(11)
  })
})

describe('budget period label', () => {
  // Intl puts thin and narrow spaces in some locales; compare the words.
  const label = (...args: Parameters<typeof budgetPeriodLabel>) => budgetPeriodLabel(...args)?.replace(/\s/gu, ' ') ?? null

  it('shows the days of a month that starts on payday', () => {
    expect(label({ period: { firstDay: '2026-10-25', lastDay: '2026-11-24' }, periodStartDay: 25 }, 'en')).toBe('Oct 25 – Nov 24')
    // Each locale writes the days its own way (ICU versions differ too); the two days are there.
    expect(label({ period: { firstDay: '2026-10-25', lastDay: '2026-11-24' }, periodStartDay: 25 }, 'pt-PT')).toMatch(/^25\D.* – 24\D/u)
  })

  it('names both years for a month across the new year', () => {
    expect(label({ period: { firstDay: '2026-12-25', lastDay: '2027-01-24' }, periodStartDay: 25 }, 'es')).toBe('25 dic 2026 – 24 ene 2027')
  })

  it('says nothing for a calendar month, or when the server does not send the days', () => {
    expect(label({ period: { firstDay: '2026-11-01', lastDay: '2026-11-30' }, periodStartDay: 1 }, 'en')).toBeNull()
    expect(label({ period: null, periodStartDay: 25 }, 'en')).toBeNull()
  })

  it('maps the start day and days from the API, the calendar month when a server sends neither', () => {
    expect(mapBudget({ ...budgetFixture, period: { firstDay: '2026-06-25', lastDay: '2026-07-24' }, periodStartDay: 25 }, fixtureT)).toMatchObject({ period: { firstDay: '2026-06-25', lastDay: '2026-07-24' }, periodStartDay: 25 })
    const { period: _period, ...older } = budgetFixture
    expect(mapBudget(budgetsResponseSchema.parse({ budgets: [{ ...older, periodStartDay: undefined }] }).budgets[0]!, fixtureT)).toMatchObject({ period: null, periodStartDay: 1 })
  })
})

describe('personal budgets', () => {
  const household = (id: number) => mapBudget({ ...budgetFixture, budgetKey: id, name: `Household ${id}` }, fixtureT)
  const personal = (id: number) => mapBudget({ ...budgetFixture, budgetKey: id, name: `Personal ${id}`, visibility: 'personal' }, fixtureT)

  it('carries the visibility onto the month and year view models', () => {
    expect(household(1).visibility).toBe('household')
    expect(personal(2).visibility).toBe('personal')
    expect(mapBudgetYear(budgetYearFixture, fixtureT).visibility).toBe('household')
    expect(mapBudgetYear({ ...budgetYearFixture, visibility: 'personal' }, fixtureT).visibility).toBe('personal')
  })

  it('splits the list into household then personal groups only when both kinds exist, keeping the API order within each', () => {
    expect(groupBudgetsByVisibility([])).toEqual([])
    const onlyHousehold = [household(1), household(2)]
    expect(groupBudgetsByVisibility(onlyHousehold)).toEqual([{ visibility: null, budgets: onlyHousehold }])
    const onlyPersonal = [personal(3)]
    expect(groupBudgetsByVisibility(onlyPersonal)).toEqual([{ visibility: null, budgets: onlyPersonal }])
    const groups = groupBudgetsByVisibility([personal(3), household(1), personal(4), household(2)])
    expect(groups.map((group) => [group.visibility, group.budgets.map((budget) => budget.id)])).toEqual([
      ['household', [1, 2]],
      ['personal', [3, 4]],
    ])
  })

  it('offers a household budget only shared accounts, and a personal budget every account the member sees', () => {
    const accounts = [{ id: 1, isPrivate: false }, { id: 2, isPrivate: true }, { id: 3, isPrivate: false }]
    expect(linkableBudgetAccounts(accounts, 'household').map((account) => account.id)).toEqual([1, 3])
    expect(linkableBudgetAccounts(accounts, 'personal').map((account) => account.id)).toEqual([1, 2, 3])
  })
})

describe('budget month title', () => {
  it.each([
    ['en', 'November 2026'],
    ['pt-PT', 'novembro de 2026'],
    ['es', 'noviembre de 2026'],
    ['it', 'novembre 2026'],
    ['fr', 'novembre 2026'],
    ['de', 'November 2026'],
  ])('reads as %s writes it, the preposition in lower case', (locale, title) => {
    expect(budgetMonthTitle(2026, 11, locale)).toBe(title)
  })
})

describe('a budget spent exactly to its plan', () => {
  const spentTo = (spent: number, planned: number, currencyCode: string) => mapBudget({ ...budgetFixture, currencyCode, categories: [{ ...parentRow, category_amount: spent }, { ...childRow, category_amount: spent, category_budgeted_amount: planned }] }, fixtureT)

  it('is not over it for what floating point leaves', () => {
    const budget = spentTo(0.1 + 0.2, 0.3, 'EUR')
    expect(budget.totals.spent > budget.totals.planned).toBe(true)
    expect(budget.totals).toMatchObject({ overspent: false, remaining: 0 })
    expect(budget.categories[0]!.children[0]).toMatchObject({ overspent: false, remaining: 0 })
  })

  it('is over it by the smallest amount of its currency', () => {
    expect(spentTo(100.01, 100, 'EUR').totals.overspent).toBe(true)
    expect(spentTo(100.001, 100, 'KWD').totals.overspent).toBe(true)
  })
})

describe('budgetPace', () => {
  const december = { firstDay: '2026-12-01', lastDay: '2026-12-31' }

  it('counts today as gone, by UTC days', () => {
    expect(budgetPace(december, new Date('2026-12-24T23:30:00Z'))).toMatchObject({ daysLeft: 7, passed: 24 / 31 })
    expect(budgetPace(december, new Date('2026-12-31T00:00:00Z'))).toMatchObject({ daysLeft: 0, passed: 1 })
  })

  it('has no today outside the period, or without one', () => {
    expect(budgetPace(december, new Date('2026-11-30T23:59:00Z'))).toBeNull()
    expect(budgetPace(december, new Date('2027-01-01T00:00:00Z'))).toBeNull()
    expect(budgetPace(null)).toBeNull()
  })
})

describe('budgetsLead', () => {
  const budget = (extra: Partial<Parameters<typeof mapBudget>[0]> = {}) => mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_amount: 120 }, rolloverChildRow(40, { category_amount: 120 })], ...extra }, fixtureT)
  const other = { budgetKey: 8, accounts: [{ accountKey: 5, accountName: null }] }

  it('adds the budgets up, the plan apart from what carried in', () => {
    expect(budgetsLead([budget(), budget(other)])).toEqual({ planned: 200, available: 280, spent: 240 })
  })

  it('gives no total across currencies, periods or a shared account', () => {
    expect(budgetsLead([])).toBeNull()
    expect(budgetsLead([budget(), budget({ ...other, currencyCode: 'USD' })])).toBeNull()
    expect(budgetsLead([budget(), budget({ ...other, period: { firstDay: '2026-06-25', lastDay: '2026-07-24' } })])).toBeNull()
    expect(budgetsLead([budget(), budget({ budgetKey: 8 })])).toBeNull()
  })
})
