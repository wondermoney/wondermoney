import type { ReportFilters } from './reports-contract'

/** Where a report's key holds its tag filter, after `['reports', epochId, name]`. */
const TAG_FILTER_INDEX = 3 + 5

const filtersTuple = (filters: ReportFilters) => [
  filters.fromDate,
  filters.toDate,
  filters.accountKeys?.join(',') ?? null,
  filters.categoryKeys?.join(',') ?? null,
  filters.merchantKeys?.join(',') ?? null,
  filters.tagKeys?.join(',') ?? null,
  filters.currencyKey ?? null,
  filters.includePending ?? false,
  filters.includeTransfers ?? false,
  filters.memberKeys?.join(',') ?? null,
  filters.timezone ?? null,
] as const

/** A report counted for some tags only, which a change of a transaction's tags moves. */
export const isTagFilteredReportQueryForEpoch = (queryKey: readonly unknown[], epochId: number) => (
  queryKey[0] === 'reports' && queryKey[1] === epochId && TAGGED_REPORTS.has(queryKey[2]) && Boolean(queryKey[TAG_FILTER_INDEX])
)
const TAGGED_REPORTS: ReadonlySet<unknown> = new Set(['cashflow', 'spending-by-category', 'month-comparison', 'sankey', 'budget-vs-actual', 'spending-vs-normal'])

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

/** Its own month stands for the page's date range, which the report does not read. */
export const spendingVsNormalReportKey = (epochId: number, filters: ReportFilters, month: string) => (
  ['reports', epochId, 'spending-vs-normal', ...filtersTuple({ ...filters, fromDate: month, toDate: month })] as const
)

export const sankeyReportKey = (epochId: number, filters: ReportFilters) => (
  ['reports', epochId, 'sankey', ...filtersTuple(filters)] as const
)
