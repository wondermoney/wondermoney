import { isAvailableToAssignQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { isBudgetVsActualReportQueryForEpoch } from '@/features/reports/query-keys'

/** The list, and under it one entry per member filter, so invalidating the list refreshes them all. */
export const budgetsKey = (epochId: number, member?: string) => (
  member === undefined ? ['budgets', 'list', epochId] as const : ['budgets', 'list', epochId, member] as const
)
// An in-memory handoff from the create screen. A deep link alone is never a creation.
export const firstBudgetVisitKey = (epochId: number) => ['budgets', 'first-creation', epochId] as const

/** The budget whose create got no answer. Not under `budgets`: refreshing them must not touch it. */
export const budgetCreateUnknownKey = (epochId: number) => ['budget-create-unknown', epochId] as const
export const budgetInventoryKey = (epochId: number) => ['budgets', 'inventory', epochId] as const

export const budgetDetailKey = (epochId: number, budgetId: number) => (
  ['budgets', 'detail', epochId, budgetId] as const
)

export const budgetMonthKey = (
  epochId: number,
  budgetId: number,
  year: number,
  month: number,
) => ['budgets', 'month', epochId, budgetId, year, month] as const

export const budgetAccountsKey = (epochId: number, budgetId: number) => (
  ['budgets', 'accounts', epochId, budgetId] as const
)

export const budgetYearKey = (epochId: number, budgetId: number, year: number) => (
  ['budgets', 'year', epochId, budgetId, year] as const
)

export const budgetYearToDateKey = (epochId: number, budgetId: number, year: number, month: number) => (
  ['budgets', 'year-to-date', epochId, budgetId, year, month] as const
)

export const budgetForecastKey = (epochId: number, budgetId: number, months: number) => (
  ['budgets', 'forecast', epochId, budgetId, months] as const
)

export const budgetSuggestionsKey = (epochId: number, budgetId: number, year: number, month: number) => (
  ['budgets', 'suggestions', epochId, budgetId, year, month] as const
)

export const isBudgetQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  queryKey[0] === 'budgets'
  && (queryKey[1] === 'list' || queryKey[1] === 'inventory' || queryKey[1] === 'detail' || queryKey[1] === 'month' || queryKey[1] === 'accounts' || queryKey[1] === 'year' || queryKey[1] === 'year-to-date' || queryKey[1] === 'forecast' || queryKey[1] === 'suggestions')
  && queryKey[2] === epochId
)

/** The budget reads that hold its categories. */
export const isBudgetContentQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  queryKey[0] === 'budgets'
  && (queryKey[1] === 'list' || queryKey[1] === 'detail' || queryKey[1] === 'month' || queryKey[1] === 'year' || queryKey[1] === 'year-to-date' || queryKey[1] === 'forecast')
  && queryKey[2] === epochId
)

/** What a budget's own write changes: its screens, budget versus actual, the pace Home's insights warn about, and what its categories hold beside the money for goals. */
export const isBudgetWriteAffectedQueryForEpoch = (queryKey: readonly unknown[], epochId: number) => (
  isBudgetQueryForEpoch(queryKey, epochId)
  || isBudgetVsActualReportQueryForEpoch(queryKey, epochId)
  || isInsightsQueryForEpoch(queryKey, epochId)
  || isAvailableToAssignQueryForEpoch(queryKey, epochId)
)
