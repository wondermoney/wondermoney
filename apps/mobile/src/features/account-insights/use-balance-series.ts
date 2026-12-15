import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createBalanceSeriesEndpoint, type DateScope } from './insights-contract'
import { accountBalanceSeriesKey, balanceSeriesKey } from './query-keys'
import { useInsightQuery } from './use-insight-query'

/** The days the account's Balance growth chart covers, up to today (as on web). */
export const BALANCE_CHART_DAYS = 90

/**
 * The accounts overview's Balance growth line over its period, in one request: every account the
 * viewer can see, summed by the API from the stored running balances. Pass a memoized scope: its
 * dates are the query's key.
 */
export function useAccountsBalanceSeries(scope: DateScope) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('The balance chart requires an authenticated runtime')
  return useInsightQuery(createBalanceSeriesEndpoint(scope), balanceSeriesKey(runtime.epochId, scope))
}

/** One account's Balance growth line over the last {@link BALANCE_CHART_DAYS} days. */
export function useAccountBalanceSeries(accountId: number | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('The balance chart requires an authenticated runtime')
  // Fixed for the screen's life: a fresh date on each render would make a new query each time.
  const [fromDate] = useState(() => {
    const from = new Date()
    from.setDate(from.getDate() - BALANCE_CHART_DAYS)
    from.setHours(0, 0, 0, 0)
    return from.toISOString()
  })
  const valid = accountId !== null && Number.isSafeInteger(accountId) && accountId > 0
  return useInsightQuery(createBalanceSeriesEndpoint({ fromDate }, valid ? accountId : 1), accountBalanceSeriesKey(runtime.epochId, valid ? accountId : 0, fromDate), valid)
}
