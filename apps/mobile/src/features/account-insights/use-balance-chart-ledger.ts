import { useEffect, useState } from 'react'

import type { TransactionFilters } from '@/features/transactions/transactions-contract'
import { useTransactions } from '@/features/transactions/use-transactions'

/** The days the account's Balance growth chart covers, up to today (as on web). */
export const BALANCE_CHART_DAYS = 90
/** A runaway guard: 20 pages of 500 is 10,000 rows in the chart's window. */
const BALANCE_CHART_MAX_ROWS = 10_000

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
  const query = useTransactions(filters, accountId)
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = query
  const loadedRows = query.data?.transactions.length ?? 0
  // Paging stops at the cap, or at a page that failed (retrying it in a loop would hammer the
  // API); the chart is then drawn from the rows loaded so far.
  const stopped = isFetchNextPageError || loadedRows >= BALANCE_CHART_MAX_ROWS
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !stopped) void fetchNextPage()
    // `loadedRows` too: a fast page can arrive without a render showing it in flight.
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadedRows, stopped])
  return { ...query, complete: query.data !== undefined && (!hasNextPage || stopped) }
}
