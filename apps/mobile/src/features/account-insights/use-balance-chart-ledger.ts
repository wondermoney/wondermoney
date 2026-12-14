import { useEffect, useMemo, useState } from 'react'

import type { TransactionFilters } from '@/features/transactions/transactions-contract'
import { useTransactions } from '@/features/transactions/use-transactions'

import type { DateScope } from './insights-contract'

/** The days the account's Balance growth chart covers, up to today (as on web). */
export const BALANCE_CHART_DAYS = 90
/** A runaway guard: 20 pages of 500 is 10,000 rows in the chart's window. */
const BALANCE_CHART_MAX_ROWS = 10_000

/**
 * Loads every page of a chart's window, one after another. Paging stops at the cap, or at a page
 * that failed (retrying it in a loop would hammer the API); the chart is then drawn from the rows
 * loaded so far, which are the newest (the list runs newest first), and `truncated` says the
 * window's oldest rows are missing.
 */
function useEveryPage(query: ReturnType<typeof useTransactions>) {
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = query
  const loadedRows = query.data?.transactions.length ?? 0
  const stopped = isFetchNextPageError || loadedRows >= BALANCE_CHART_MAX_ROWS
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !stopped) void fetchNextPage()
    // `loadedRows` too: a fast page can arrive without a render showing it in flight.
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadedRows, stopped])
  return { ...query, complete: query.data !== undefined && (!hasNextPage || stopped), truncated: hasNextPage && stopped }
}

/**
 * Every transaction of an account over the chart's window, all pages of it: the chart plots each
 * row's running balance, so drawing it from the list's first 100 rows covered only as many days
 * as those rows spanned. `complete` is false while pages are still coming.
 */
export function useBalanceChartLedger(accountId: number) {
  // Fixed for the screen's life: a fresh date on each render would make a new query each time.
  const [filters] = useState<TransactionFilters>(() => {
    const from = new Date()
    from.setDate(from.getDate() - BALANCE_CHART_DAYS)
    from.setHours(0, 0, 0, 0)
    return { fromDate: from.toISOString(), limit: 500 }
  })
  return useEveryPage(useTransactions(filters, accountId))
}

/**
 * Every transaction of every account over the accounts overview's period, all pages of it, for
 * its Balance growth chart (issue #1398: drawn from the list's first 100 rows, an account with no
 * row among them added nothing). Pass a memoized scope: its dates are the query's key.
 */
export function useAccountsBalanceChartLedger(scope: DateScope) {
  // Hidden rows too: they are in the balance chain and move the balance like any other.
  const filters = useMemo<TransactionFilters>(() => ({ fromDate: scope.fromDate, toDate: scope.toDate, includeHidden: true, limit: 500 }), [scope])
  return useEveryPage(useTransactions(filters))
}
