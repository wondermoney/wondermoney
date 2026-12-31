import {
  budgetMonthOf,
  budgetPeriodRange,
  shiftBudgetMonth,
} from '../../../apps/api/src/services/budget/budget-period.ts'

// Use the API's UTC period boundaries even when the 25th opens next year's
// January budget. A real previous month supplies the €20 carry-in.
export function overrunPlan(now, move = false) {
  const budget = { name: 'Grocery plan', periodStartDay: 25 }
  const current = budgetMonthOf(budget, now)
  const previous = shiftBudgetMonth(current, -1)
  const { start } = budgetPeriodRange(budget, current.year, current.month)
  const opened = new Date(start.getTime() - 86400000)
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  return {
    opened,
    bills: [],
    entries: [
      { date: opened, amount: -80, description: 'Corner shop', reviewed: true },
      { date: today, amount: -125, description: 'Food market', reviewed: true },
    ],
    budget,
    lines: [
      { ...previous, amountBudgeted: 100, recurrency: 'MONTHLY' },
      ...(move ? [
        { ...current, amountBudgeted: 100, recurrency: 'MONTHLY' },
        { ...current, amountBudgeted: 40, recurrency: 'MONTHLY', source: 'CAFE_RESTAURANTS_BARS' },
      ] : [{ ...current, amountBudgeted: 300, recurrency: 'QUARTERLY' }]),
    ],
  }
}

// Read the same budget list and month as the UI so a reset across a period
// boundary or missing account link cannot produce a misleading capture.
export async function verifyOverrun(read, now = new Date(), move = false) {
  const { budget: expected, lines } = overrunPlan(now, move)
  const { year, month } = lines[1]
  const { budgets } = await read('/v1/budget/full')
  const current = budgets?.[0]
  if (
    budgets?.length !== 1 ||
    current?.name !== expected.name ||
    !Number.isSafeInteger(current.budgetKey) ||
    current.year !== year ||
    current.month !== month
  )
    throw Error('Expected the current grocery budget. Start a new workspace if the budget month changed.')
  const { budget, completeness, rolloverComplete } = await read(
    `/v1/budget/${current.budgetKey}/${year}/${month}`,
  )
  const row = budget.categories.find((category) => category.child_category_name === 'GROCERIES')
  if (
    budget.periodStartDay !== expected.periodStartDay ||
    completeness?.isComplete !== true ||
    completeness.currencyCode !== 'EUR' ||
    rolloverComplete !== true ||
    row?.category_rollover_enabled !== true ||
    row.category_recurrency !== lines[1].recurrency ||
    row.category_budgeted_amount !== lines[1].amountBudgeted ||
    row.category_rolled_over !== 20 ||
    row.category_amount !== 125
  )
    throw Error('Expected complete grocery spending of €125 against €100 planned and €20 carried in')
  if (move) {
    const source = budget.categories.find(category => category.child_category_name === lines[2].source)
    if (source?.category_recurrency !== 'MONTHLY' || source.category_budgeted_amount !== 40 || source.category_amount !== 0)
      throw Error('Expected €40 left in the source category')
  }
}
