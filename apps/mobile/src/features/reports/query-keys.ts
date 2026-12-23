import type { ReportFilters } from './reports-contract'

const filtersTuple = (filters: ReportFilters) => [
  filters.fromDate,
  filters.toDate,
  filters.accountKeys?.join(',') ?? null,
  filters.categoryKeys?.join(',') ?? null,
  filters.merchantKeys?.join(',') ?? null,
  filters.currencyKey ?? null,
  filters.includePending ?? false,
  filters.includeTransfers ?? false,
  filters.memberKeys?.join(',') ?? null,
  filters.timezone ?? null,
] as const

const budgetVsActualReportRootKey = (epochId: number) => ['reports', epochId, 'budget-vs-actual'] as const

export const isBudgetVsActualReportQueryForEpoch = (queryKey: readonly unknown[], epochId: number) => (
  budgetVsActualReportRootKey(epochId).every((part, index) => queryKey[index] === part)
)

export const budgetVsActualReportKey = (epochId: number, filters: ReportFilters) => (
  [...budgetVsActualReportRootKey(epochId), ...filtersTuple(filters)] as const
)

export const portfolioPerformanceReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'portfolio-performance', ...filtersTuple(filters)] as const
)

export const netWorthHistoryReportRootKey = (epochId: number) => ['reports', epochId, 'net-worth-history'] as const

export const netWorthHistoryReportKey = (epochId: number, filters: ReportFilters) => (
  [...netWorthHistoryReportRootKey(epochId), ...filtersTuple(filters)] as const
)

export const spendingByCategoryReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'spending-by-category', ...filtersTuple(filters)] as const
)

export const cashflowReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'cashflow', ...filtersTuple(filters)] as const
)

/** The comparison's two months are part of its identity, unlike the shared date range. */
export const monthComparisonReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'month-comparison', ...filtersTuple(filters), filters.base ?? null, filters.compare ?? null] as const
)

export const sankeyReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'sankey', ...filtersTuple(filters)] as const
)

const transactionReports: ReadonlySet<unknown> = new Set([
  'cashflow', 'spending-by-category', 'month-comparison', 'sankey', 'budget-vs-actual', 'net-worth-history',
])

/** All filtered variants of reports built from account transactions and balances. */
export const isTransactionReportQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  queryKey[0] === 'reports' && queryKey[1] === epochId && transactionReports.has(queryKey[2])
)
