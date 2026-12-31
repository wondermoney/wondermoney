import { budgetAccountsResponseSchema, budgetAccountsWriteSchema, budgetAddCategoryWriteSchema, budgetCreateResponseSchema, budgetCreateWriteSchema, budgetCategoryWriteSchema, budgetDetailResponseSchema, budgetInventoryEndpoint, budgetInventoryResponseSchema, budgetMetadataWriteSchema, budgetMonthResponseSchema, budgetsEndpoint, budgetsResponseSchema, createBudgetsEndpoint, budgetYearResponseSchema, createBudgetAccountsEndpoint, createBudgetAddCategoryEndpoint, createBudgetCategoryEndpoint, createBudgetDetailEndpoint, createBudgetEndpoint, createBudgetMetadataEndpoint, createBudgetMonthEndpoint, createBudgetYearEndpoint, createBudgetYearUntilMonthEndpoint, createDeleteBudgetCategoryForMonthEndpoint, createDeleteBudgetEndpoint, createRemoveBudgetCategoryEndpoint, createUpdateBudgetAccountsEndpoint, parseBudgetId } from './budgets-contract'
import { mapBudget } from './budgets-view-model'
import { budgetFixture, budgetYearFixture, childRow, fixtureT, parentRow } from './test-fixtures'

describe('budgets contracts', () => {
  it('pins both read-only endpoints and accepts documented nullable fields and raw income extras', () => {
    expect(budgetsEndpoint).toMatchObject({ method: 'GET', path: '/v1/budget/full' })
    // The member filter: one member's (or Shared) part of each budget; nothing sent for everyone.
    expect(createBudgetsEndpoint()).toMatchObject({ method: 'GET', path: '/v1/budget/full' })
    expect(createBudgetsEndpoint('12')).toMatchObject({ method: 'GET', path: '/v1/budget/full?memberKeys=12' })
    expect(createBudgetsEndpoint('shared').path).toBe('/v1/budget/full?memberKeys=shared')
    expect(createBudgetMonthEndpoint(7, 2026, 1)).toMatchObject({ method: 'GET', path: '/v1/budget/7/2026/1' })
    const parsed = budgetsResponseSchema.parse({ budgets: [{ ...budgetFixture, incomes: [{ ...budgetFixture.incomes[0], budgetKey: { budgetKey: 7 } }] }] })
    expect(parsed.budgets[0].categories[0]).toMatchObject({ child_category_name: null, category_recurrency: null })
  })

  it.each([
    ['unsafe id', { ...budgetFixture, budgetKey: Number.MAX_SAFE_INTEGER + 1 }],
    ['bad month', { ...budgetFixture, month: 13 }],
    ['impractical year', { ...budgetFixture, year: 9999 }],
    ['lowercase currency', { ...budgetFixture, currencyCode: 'eur' }],
    ['nonfinite money', { ...budgetFixture, categories: [{ ...parentRow, category_amount: Infinity }] }],
    ['missing parent name', { ...budgetFixture, categories: [{ ...parentRow, parent_category_name: undefined }] }],
    ['non-string recurrence', { ...budgetFixture, categories: [{ ...childRow, category_recurrency: 12 }] }],
    ['parent recurrence', { ...budgetFixture, categories: [{ ...parentRow, category_recurrency: 'MONTHLY' }] }],
  ])('rejects %s', (_label, candidate) => {
    expect(budgetsResponseSchema.safeParse({ budgets: [candidate] }).success).toBe(false)
  })

  it('keeps parsing when the API adds fields or a recurrence this build does not know', () => {
    const parsed = budgetsResponseSchema.parse({ budgets: [{
      ...budgetFixture,
      hidden: true,
      categories: [{ ...parentRow, hidden: true }, { ...childRow, category_recurrency: 'WEEKLY' }],
      incomes: [{ ...budgetFixture.incomes[0], recurrency: 'WEEKLY' }],
    }] })
    const [budget] = parsed.budgets
    expect(budget).not.toHaveProperty('hidden')
    expect(budget!.categories[0]).not.toHaveProperty('hidden')
    // The same "recurrence unavailable" state a legacy category already has.
    expect(budget!.categories[1]!.category_recurrency).toBeNull()
    expect(budget!.incomes[0]!.recurrency).toBeNull()
  })

  it('reads each category\'s rollover, and defaults it for a server without rollover', () => {
    const legacyRow = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('category_rollover') && key !== 'category_adjustment' && key !== 'category_rolled_over' && key !== 'category_available'))
    const { rolloverCarriesOverspend: _carry, ...legacyBudget } = budgetFixture
    const legacy = budgetMonthResponseSchema.parse({ budget: { ...legacyBudget, categories: [legacyRow(parentRow), legacyRow(childRow)] }, hasPreviousMonth: false, hasNextMonth: false })
    expect(legacy.rolloverComplete).toBe(true)
    expect(legacy.budget.rolloverCarriesOverspend).toBe(true)
    expect(legacy.budget.categories[1]).toMatchObject({ category_adjustment: 0, category_rolled_over: 0, category_available: 100, category_rollover_enabled: false, category_rollover_incomplete: false })

    const current = budgetMonthResponseSchema.parse({
      budget: { ...budgetFixture, rolloverCarriesOverspend: false, categories: [{ ...parentRow, category_rolled_over: -25, category_available: 75, category_rollover_enabled: true, category_rollover_incomplete: true }, { ...childRow, category_rolled_over: -25, category_available: 75, category_rollover_enabled: true, category_rollover_incomplete: true }] },
      hasPreviousMonth: true,
      hasNextMonth: false,
      rolloverComplete: false,
    })
    expect(current.rolloverComplete).toBe(false)
    expect(current.budget.rolloverCarriesOverspend).toBe(false)
    expect(current.budget.categories[1]).toMatchObject({ category_rolled_over: -25, category_available: 75, category_rollover_enabled: true, category_rollover_incomplete: true })
    expect(budgetsResponseSchema.safeParse({ budgets: [{ ...budgetFixture, categories: [{ ...childRow, category_rolled_over: 'x' }] }] }).success).toBe(false)
    expect(budgetDetailResponseSchema.parse({ budget: { budgetKey: 7, name: 'Plan', rolloverCarriesOverspend: false } }).budget.rolloverCarriesOverspend).toBe(false)
  })

  it('reads what a month counts for goals, and nothing from a server that has no such setting', () => {
    const month = (extra: object) => budgetMonthResponseSchema.parse({ budget: { ...budgetFixture, ...extra }, hasPreviousMonth: false, hasNextMonth: false }).budget
    const goalContributions = { amount: 300, unconvertedCurrencies: ['CHF'], unconvertedGoals: 1 }
    expect(mapBudget(month({ goalContributions }), fixtureT).goalContributions).toEqual(goalContributions)
    for (const extra of [{}, { goalContributions: null }]) expect(mapBudget(month(extra), fixtureT).goalContributions).toBeNull()
    expect(budgetMetadataWriteSchema.safeParse({ countsGoals: true }).success).toBe(true)
  })

  it('requires strict navigation flags for month detail', () => {
    expect(budgetMonthResponseSchema.safeParse({ budget: budgetFixture, hasPreviousMonth: true, hasNextMonth: false }).success).toBe(true)
    expect(budgetMonthResponseSchema.safeParse({ budget: budgetFixture, hasPreviousMonth: true }).success).toBe(false)
  })

  it('accepts only positive safe route ids', () => {
    expect(parseBudgetId('42')).toBe(42)
    for (const value of ['0', '-1', '1.2', String(Number.MAX_SAFE_INTEGER + 1), ['2']]) expect(parseBudgetId(value)).toBeNull()
    expect(() => createBudgetMonthEndpoint(7, 2026, 0)).toThrow()
  })

  it('pins the authoritative detail GET and strict metadata-only PATCH', () => {
    expect(createBudgetDetailEndpoint(7)).toMatchObject({ method: 'GET', path: '/v1/budget/7' })
    expect(createBudgetMetadataEndpoint(7)).toMatchObject({ method: 'PATCH', path: '/v1/budget/7' })
    expect(createBudgetMetadataEndpoint(7).schema.safeParse(undefined).success).toBe(true)
    expect(createBudgetMetadataEndpoint(7).schema.safeParse({}).success).toBe(false)
    expect(budgetDetailResponseSchema.parse({ budget: { budgetKey: 7, name: 'Plan', description: null } })).toEqual({ budget: { budgetKey: 7, name: 'Plan', description: null, visibility: 'household' } })
    expect(budgetDetailResponseSchema.safeParse({ budget: { budgetKey: 7, name: 'Plan' } }).success).toBe(true)
    expect(budgetDetailResponseSchema.parse({ budget: { budgetKey: 7, name: 'Plan', accounts: [] } })).toEqual({ budget: { budgetKey: 7, name: 'Plan', visibility: 'household' } })
    expect(budgetMetadataWriteSchema.safeParse({ name: '', extra: true }).success).toBe(false)
    expect(budgetMetadataWriteSchema.safeParse({ name: 'n'.repeat(100), description: 'd'.repeat(500) }).success).toBe(true)
    expect(budgetMetadataWriteSchema.safeParse({ name: 'n'.repeat(101), description: '' }).success).toBe(false)
    expect(budgetMetadataWriteSchema.safeParse({ name: 'Plan', description: 'd'.repeat(501) }).success).toBe(false)
    // The rollover setting can be sent alone or with the name; an empty body cannot.
    expect(budgetMetadataWriteSchema.safeParse({ rolloverCarriesOverspend: false }).success).toBe(true)
    expect(budgetMetadataWriteSchema.safeParse({ name: 'Plan', description: '', rolloverCarriesOverspend: true }).success).toBe(true)
    expect(budgetMetadataWriteSchema.safeParse({}).success).toBe(false)
    expect(budgetMetadataWriteSchema.parse({ description: 'only' })).toEqual({ description: 'only' })
    expect(budgetMetadataWriteSchema.parse({ name: '  Plan  ' })).toEqual({ name: 'Plan' })
    expect(budgetMetadataWriteSchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(() => createBudgetDetailEndpoint(0)).toThrow()
    expect(() => createBudgetMetadataEndpoint(0)).toThrow()
  })

  it('pins the category PATCH path, required exact body, and undefined 200', () => {
    const endpoint = createBudgetCategoryEndpoint(7, 2026, 4, 11)
    expect(endpoint).toMatchObject({ method: 'PATCH', path: '/v1/budget/7/2026/4/11' })
    expect(endpoint.schema.safeParse(undefined).success).toBe(true)
    expect(endpoint.schema.safeParse({}).success).toBe(false)
    expect(budgetCategoryWriteSchema.parse({ amount: 120.5, recurrency: 'QUARTERLY', applyToFollowingMonths: false })).toEqual({ amount: 120.5, recurrency: 'QUARTERLY', applyToFollowingMonths: false })
    expect(budgetCategoryWriteSchema.parse({ applyToFollowingMonths: true, rolloverEnabled: true })).toEqual({ applyToFollowingMonths: true, rolloverEnabled: true })
    for (const body of [
      {},
      { amount: 0, recurrency: 'MONTHLY', applyToFollowingMonths: false },
      { amount: Infinity, recurrency: 'MONTHLY', applyToFollowingMonths: false },
      { amount: 1, recurrency: null, applyToFollowingMonths: false },
      { amount: 1, recurrency: 'WEEKLY', applyToFollowingMonths: false },
      { amount: 1, recurrency: 'MONTHLY' },
      { amount: 1, recurrency: 'MONTHLY', applyToFollowingMonths: false, extra: true },
      { amount: 1, recurrency: 'MONTHLY', applyToFollowingMonths: false, rolloverEnabled: 'yes' },
    ]) expect(budgetCategoryWriteSchema.safeParse(body).success).toBe(false)
    expect(budgetCategoryWriteSchema.parse({ amount: 1, recurrency: 'MONTHLY', applyToFollowingMonths: true, rolloverEnabled: true })).toEqual({ amount: 1, recurrency: 'MONTHLY', applyToFollowingMonths: true, rolloverEnabled: true })
    for (const [budgetId, year, month, categoryId] of [[0, 2026, 4, 11], [7, 2026, 13, 11], [7, 2026, 4, 0]] as const) expect(() => createBudgetCategoryEndpoint(budgetId, year, month, categoryId)).toThrow()
  })

  it('pins strict budget creation, household bounds, and its key response', () => {
    expect(createBudgetEndpoint).toMatchObject({ method: 'POST', path: '/v1/budget' })
    expect(budgetInventoryEndpoint).toMatchObject({ method: 'GET', path: '/v1/budget' })
    const valid = { houseHoldSize: 4, dependentsNum: 2, incomes: [{ name: 'Salary', amount: 3000, isRecurrent: true, recurrency: 'MONTHLY' }] }
    expect(budgetCreateWriteSchema.safeParse(valid).success).toBe(true)
    expect(budgetCreateResponseSchema.parse({ budgetKey: 7 })).toEqual({ budgetKey: 7 })
    for (const body of [
      { ...valid, houseHoldSize: 0 }, { ...valid, houseHoldSize: 11 }, { ...valid, dependentsNum: 4 },
      { ...valid, incomes: [{ name: '', amount: 1, isRecurrent: true, recurrency: 'MONTHLY' }] },
      { ...valid, incomes: [{ name: 'Salary', amount: -1, isRecurrent: true, recurrency: 'MONTHLY' }] },
      { ...valid, incomes: [{ name: 'Salary', amount: 1, isRecurrent: true }] },
      { ...valid, extra: true },
    ]) expect(budgetCreateWriteSchema.safeParse(body).success).toBe(false)
    expect(budgetCreateResponseSchema.parse({ budgetKey: 7, extra: true })).toEqual({ budgetKey: 7 })
  })

  it('pins strict existing-category POST and undefined 201 body parsing', () => {
    const endpoint = createBudgetAddCategoryEndpoint(7)
    expect(endpoint).toMatchObject({ method: 'POST', path: '/v1/budget/7/category' })
    expect(endpoint.schema.safeParse(undefined).success).toBe(true)
    expect(endpoint.schema.safeParse({}).success).toBe(false)
    expect(budgetAddCategoryWriteSchema.parse({ categoryKey: 12, amountBudgeted: 80, recurrency: 'QUARTERLY' })).toEqual({ categoryKey: 12, amountBudgeted: 80, recurrency: 'QUARTERLY' })
    for (const body of [{ categoryKey: 0, amountBudgeted: 1, recurrency: 'MONTHLY' }, { categoryKey: 1, amountBudgeted: 0, recurrency: 'MONTHLY' }, { categoryKey: 1, amountBudgeted: 1 }, { categoryKey: 1, amountBudgeted: 1, recurrency: 'WEEKLY' }]) expect(budgetAddCategoryWriteSchema.safeParse(body).success).toBe(false)
  })

  it('pins the whole-budget DELETE and rejects an invalid id', () => {
    const endpoint = createDeleteBudgetEndpoint(7)
    expect(endpoint).toMatchObject({ method: 'DELETE', path: '/v1/budget/7' })
    expect(endpoint.schema.safeParse(undefined).success).toBe(true)
    expect(endpoint.schema.safeParse({}).success).toBe(false)
    for (const id of [0, -1, 1.5]) expect(() => createDeleteBudgetEndpoint(id)).toThrow()
  })

  it('pins the single-month category DELETE distinct from the template PATCH', () => {
    const endpoint = createDeleteBudgetCategoryForMonthEndpoint(7, 2026, 4, 11)
    expect(endpoint).toMatchObject({ method: 'DELETE', path: '/v1/budget/7/2026/4/11' })
    for (const [budgetId, year, month, categoryId] of [[0, 2026, 4, 11], [7, 2026, 13, 11], [7, 2026, 4, 0]] as const) {
      expect(() => createDeleteBudgetCategoryForMonthEndpoint(budgetId, year, month, categoryId)).toThrow()
    }
  })

  it('pins the forward-only template category removal, never full history', () => {
    const endpoint = createRemoveBudgetCategoryEndpoint(7, 11)
    expect(endpoint).toMatchObject({ method: 'DELETE', path: '/v1/budget/7/category/11?deletePreviousMonths=false' })
    for (const [budgetId, categoryId] of [[0, 11], [7, 0]] as const) expect(() => createRemoveBudgetCategoryEndpoint(budgetId, categoryId)).toThrow()
  })

  it('pins the linked-accounts GET/PATCH pair and tolerates MikroORM relation metadata', () => {
    expect(createBudgetAccountsEndpoint(7)).toMatchObject({ method: 'GET', path: '/v1/budget/7/accounts' })
    expect(createUpdateBudgetAccountsEndpoint(7)).toMatchObject({ method: 'PATCH', path: '/v1/budget/7/accounts' })
    expect(() => createBudgetAccountsEndpoint(0)).toThrow()
    expect(() => createUpdateBudgetAccountsEndpoint(0)).toThrow()
    const parsed = budgetAccountsResponseSchema.parse({ accounts: [{ accountKey: 9, accountName: 'Daily account', extraRelationField: { odd: true } }, { accountKey: 10, accountName: null }] })
    expect(parsed.accounts).toEqual([
      { accountKey: 9, accountName: 'Daily account', extraRelationField: { odd: true } },
      { accountKey: 10, accountName: null },
    ])
    expect(budgetAccountsResponseSchema.safeParse({ accounts: [{ accountKey: 0, accountName: 'Bad' }] }).success).toBe(false)
  })

  it('pins the year and year-until-month GET paths and accepts the month-less budget shape', () => {
    expect(createBudgetYearEndpoint(7, 2026)).toMatchObject({ method: 'GET', path: '/v1/budget/7/2026' })
    expect(createBudgetYearUntilMonthEndpoint(7, 2026, 4)).toMatchObject({ method: 'GET', path: '/v1/budget/7/2026/until/4' })
    for (const [budgetId, year] of [[0, 2026], [7, 999]] as const) expect(() => createBudgetYearEndpoint(budgetId, year)).toThrow()
    for (const [budgetId, year, month] of [[0, 2026, 4], [7, 2026, 13]] as const) expect(() => createBudgetYearUntilMonthEndpoint(budgetId, year, month)).toThrow()
    const { month: _month, ...yearFixture } = budgetFixture
    const parsed = budgetYearResponseSchema.parse({ budget: { ...yearFixture, categories: [parentRow], accounts: [] } })
    expect(parsed.budget).not.toHaveProperty('month')
    expect(budgetYearResponseSchema.parse({ budget: { ...budgetFixture, categories: [parentRow], accounts: [] } }).budget).not.toHaveProperty('month')
  })

  it('reads every budget\'s visibility, and reads a server that does not send it as household', () => {
    const { visibility: _visibility, ...legacy } = budgetFixture
    const { visibility: _yearVisibility, ...legacyYear } = budgetYearFixture
    const month = (budget: object) => budgetMonthResponseSchema.parse({ budget, hasPreviousMonth: false, hasNextMonth: false }).budget.visibility
    const inventory = (item: object) => budgetInventoryResponseSchema.parse({ budgets: [{ budgetKey: 7, budgetTemplates: [], name: 'Plan', ...item }] }).budgets[0]!.visibility
    const detail = (item: object) => budgetDetailResponseSchema.parse({ budget: { budgetKey: 7, name: 'Plan', ...item } }).budget.visibility

    expect(budgetsResponseSchema.parse({ budgets: [legacy] }).budgets[0]!.visibility).toBe('household')
    expect(budgetsResponseSchema.parse({ budgets: [{ ...legacy, visibility: 'personal' }] }).budgets[0]!.visibility).toBe('personal')
    expect(month(legacy)).toBe('household')
    expect(month({ ...legacy, visibility: 'personal' })).toBe('personal')
    expect(budgetYearResponseSchema.parse({ budget: legacyYear }).budget.visibility).toBe('household')
    expect(budgetYearResponseSchema.parse({ budget: { ...legacyYear, visibility: 'personal' } }).budget.visibility).toBe('personal')
    expect(inventory({})).toBe('household')
    expect(inventory({ visibility: 'personal' })).toBe('personal')
    expect(detail({})).toBe('household')
    expect(detail({ visibility: 'personal' })).toBe('personal')
    // A kind this build does not know reads as household rather than failing the list.
    expect(inventory({ visibility: 'team' })).toBe('household')
    expect(budgetsResponseSchema.safeParse({ budgets: [{ ...legacy, visibility: 1 }] }).success).toBe(false)
  })

  it('sends the visibility chosen at creation, and only a known one', () => {
    const valid = { houseHoldSize: 1, dependentsNum: 0, incomes: [] }
    expect(budgetCreateWriteSchema.parse({ ...valid, visibility: 'personal' })).toEqual({ ...valid, visibility: 'personal' })
    expect(budgetCreateWriteSchema.parse({ ...valid, visibility: 'household' })).toEqual({ ...valid, visibility: 'household' })
    expect(budgetCreateWriteSchema.safeParse({ ...valid, visibility: 'secret' }).success).toBe(false)
  })

  it('pins the strict account-keys write body', () => {
    expect(budgetAccountsWriteSchema.parse({ accountKeys: [9, 10] })).toEqual({ accountKeys: [9, 10] })
    expect(budgetAccountsWriteSchema.safeParse({ accountKeys: [] }).success).toBe(true)
    expect(budgetAccountsWriteSchema.safeParse({ accountKeys: [0] }).success).toBe(false)
    expect(budgetAccountsWriteSchema.safeParse({ accountKeys: [9], extra: true }).success).toBe(false)
  })
})
