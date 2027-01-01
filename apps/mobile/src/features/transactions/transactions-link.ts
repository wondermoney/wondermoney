import { UNCATEGORIZED } from '@wondermoney/shared/first-spending'
import { parseTransactionReportScope, REPORT_MEMBER_PARAM, type ScopeSearchParams, type TransactionReportScope, transactionReportScopeParams } from '@wondermoney/shared/report-transactions'
import type { Href } from 'expo-router'

import { parseMemberFilterToken } from '@/features/household/member-attribution'
import { localCalendarDay, localDayRange, supportedTimeZone } from '@/lib/dates/transaction-date'

import type { TransactionFilters } from './transactions-contract'
import { DEFAULT_RANGE_DAYS, presetRange } from './transactions-date-range'

/** The first value of a search param, which expo-router may hand back as an array. */
export const firstParam = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)

export type TransactionsRouteParams = { accountId?: string | string[]; accountKeys?: string | string[]; categoryKeys?: string | string[]; filter?: string | string[]; focus?: string | string[]; fromDate?: string | string[]; timezone?: string | string[]; toDate?: string | string[] } & ScopeSearchParams

/** The row a followed link opens on (`?focus=<id>`), or null. */
export function focusParam(params: TransactionsRouteParams): number | null {
  if (typeof params.focus !== 'string' || !/^[1-9]\d*$/.test(params.focus)) return null
  const value = Number(params.focus)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

/**
 * Every row waiting for review, whatever its date: the rows the review count counts. It leaves
 * transfers out, as web's inbox does, so the list it opens agrees with it.
 */
export const REVIEW_FILTERS: TransactionFilters = { excludeTransfers: true, limit: 100, needsReview: true }

/**
 * The needs-review switch, which keeps the transfers the list showed, as web's does. Off, it brings
 * back the ones the review count's list leaves out, unless a home link had left them out.
 */
export function withNeedsReview(filters: TransactionFilters, on: boolean): TransactionFilters {
  if (on) return { ...filters, needsReview: true }
  const { needsReview: _, excludeTransfers, ...rest } = filters
  return excludeTransfers && filters.excludeNonSpending ? { ...rest, excludeTransfers } : rest
}

/**
 * The list's opening filters. A home insight links here with its own date range, the time zone it counted in and its categories,
 * so the ledger opens on exactly the rows the card counted; otherwise the last 60 days. No direction
 * and no statuses, as on web: the figure is net of refunds and counts rows with no status too.
 */
export function initialFilters(params: TransactionsRouteParams, reviewOnly: boolean): TransactionFilters {
  if (reviewOnly) return REVIEW_FILTERS
  const fromDate = firstParam(params.fromDate)
  const toDate = firstParam(params.toDate)
  // A followed link opens on the linked row's day, in both directions, transfers included.
  if (focusParam(params) !== null) return fromDate && toDate ? { fromDate, toDate, limit: 100 } : presetRange(DEFAULT_RANGE_DAYS)
  const ids = (param?: string | string[]) => (firstParam(param) ?? '')
    .split(',')
    .map(Number)
    .filter((value) => Number.isSafeInteger(value) && value > 0)
  const categoryIds = ids(params.categoryKeys)
  const accountIds = ids(params.accountKeys)
  const timeZone = supportedTimeZone(firstParam(params.timezone))
  if (!fromDate && !toDate && categoryIds.length === 0) return presetRange(DEFAULT_RANGE_DAYS)
  return {
    ...(fromDate ? { fromDate } : {}),
    ...(toDate ? { toDate } : {}),
    ...(timeZone && (fromDate || toDate) ? { timeZone } : {}),
    ...(accountIds.length > 0 ? { accountIds } : {}),
    ...(categoryIds.length > 0 ? { categoryIds } : {}),
    excludeNonSpending: true,
    excludeTransfers: true,
    limit: 100,
  }
}

/** The reports whose figures open the transactions behind them, by their translation key. */
const REPORT_TITLES = {
  'month-comparison': 'monthComparison',
  'spending-by-category': 'spendingByCategory',
  'spending-vs-normal': 'spendingVsNormal',
} as const
export type TransactionsReport = keyof typeof REPORT_TITLES
export const reportTitleKey = (report: TransactionsReport) => `reports.${REPORT_TITLES[report]}.title` as const

/** The ledger showing exactly the rows a report's figure counted, under the names web's link gives them. */
export function reportTransactionsHref(report: TransactionsReport, scope: TransactionReportScope): Href {
  return { pathname: '/accounts/transactions', params: { ...transactionReportScopeParams(scope), report } } as Href
}

/** The report a link comes from and the filters that show its rows; null for any other link. */
export function reportSource(params: TransactionsRouteParams): Readonly<{ report: TransactionsReport; filters: TransactionFilters }> | null {
  const report = firstParam(params.report)
  if (!report || !Object.hasOwn(REPORT_TITLES, report)) return null
  const scope = parseTransactionReportScope(params)
  if (!scope) return null
  const ids = (keys: readonly string[]) => keys.map(Number)
  // Not a key: the ledger has its own filter for the rows without a category.
  const uncategorized = scope.categoryKeys.includes(UNCATEGORIZED)
  const member = parseMemberFilterToken(firstParam(params[REPORT_MEMBER_PARAM]) ?? '')
  return {
    report: report as TransactionsReport,
    filters: {
      fromDate: scope.fromDate,
      toDate: scope.toDate,
      ...(scope.timezone ? { timeZone: scope.timezone } : {}),
      ...(scope.statuses.length > 0 ? { statuses: scope.statuses } : {}),
      ...(scope.direction ? { direction: scope.direction } : {}),
      ...(scope.accountKeys.length > 0 ? { accountIds: ids(scope.accountKeys) } : {}),
      ...(uncategorized ? { uncategorized } : scope.categoryKeys.length > 0 ? { categoryIds: ids(scope.categoryKeys) } : {}),
      ...(scope.tagKeys.length > 0 ? { tagIds: ids(scope.tagKeys) } : {}),
      ...(scope.merchantKeys.length > 0 ? { merchantIds: ids(scope.merchantKeys) } : {}),
      ...(scope.memberCurrency ? { memberCurrency: scope.memberCurrency } : {}),
      ...(member === null ? {} : { memberKeys: [member] }),
      ...(scope.excludeTransfers ? { excludeTransfers: true } : {}),
      ...(scope.excludeNonSpending ? { excludeNonSpending: true } : {}),
      limit: 100,
    },
  }
}

/**
 * Where one transaction is shown, for the other side of a reimbursement link or an entry of an
 * account's expected balance: its account's ledger (all accounts when the API did not say which),
 * on its own day, opened on it.
 */
export function transactionHref({ accountKey, transactionDate, transactionKey }: Readonly<{ accountKey?: number | null; transactionDate: string | null; transactionKey: number }>): Href {
  const params: Record<string, string> = { focus: String(transactionKey) }
  const day = transactionDate ? localCalendarDay(transactionDate) : null
  if (day) {
    try {
      Object.assign(params, localDayRange(day, day))
    } catch {
      // An unreadable date opens the ledger's usual range; the row may then not be in it.
    }
  }
  return accountKey
    ? { pathname: '/accounts/[accountId]/transactions', params: { ...params, accountId: String(accountKey) } } as Href
    : { pathname: '/accounts/transactions', params } as Href
}
