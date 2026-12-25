import { supportedTimeZone } from '@/lib/dates/transaction-date'

import type { TransactionFilters } from './transactions-contract'
import { DEFAULT_RANGE_DAYS, presetRange } from './transactions-date-range'

/** The first value of a search param, which expo-router may hand back as an array. */
export const firstParam = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)

export type TransactionsRouteParams = { accountId?: string | string[]; categoryKeys?: string | string[]; filter?: string | string[]; focus?: string | string[]; fromDate?: string | string[]; timezone?: string | string[]; toDate?: string | string[] }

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

/** The needs-review switch. Transfers come back with it off, unless a home link had left them out. */
export function withNeedsReview(filters: TransactionFilters, on: boolean): TransactionFilters {
  const { needsReview: _, excludeTransfers, ...rest } = filters
  if (on) return { ...rest, excludeTransfers: true, needsReview: true }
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
  const categoryIds = (firstParam(params.categoryKeys) ?? '')
    .split(',')
    .map(Number)
    .filter((value) => Number.isSafeInteger(value) && value > 0)
  const timeZone = supportedTimeZone(firstParam(params.timezone))
  if (!fromDate && !toDate && categoryIds.length === 0) return presetRange(DEFAULT_RANGE_DAYS)
  return {
    ...(fromDate ? { fromDate } : {}),
    ...(toDate ? { toDate } : {}),
    ...(timeZone && (fromDate || toDate) ? { timeZone } : {}),
    ...(categoryIds.length > 0 ? { categoryIds } : {}),
    excludeNonSpending: true,
    excludeTransfers: true,
    limit: 100,
  }
}
