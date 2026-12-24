import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { AmountsCompleteness } from '@/lib/api/completeness'

import { transactionsKey } from './query-keys'
import { createAggregateTransactionsEndpoint, type TransactionFilters } from './transactions-contract'
import { useTransactionReviewSummary } from './use-transaction-review-summary'

export type FigureState<T> = Readonly<{ status: 'loading' } | { status: 'error' } | { status: 'loaded'; value: T }>

export type TransactionsLeadData = Readonly<{
  /** `currency`: what the response names its sums in (the viewer's own), null when it names none. */
  flows: FigureState<{ moneyIn: number; moneyOut: number; currency: string | null; completeness?: AmountsCompleteness }>
  reviewCount: FigureState<number>
}>

/**
 * The figures above the all-accounts ledger, read as web's `TransactionsLead` reads them. Money in
 * and out are the transaction list's own sums over the date range (every account, whatever the
 * filters), without transfers between the household's accounts or categories that are not
 * spending. They are labelled with the currency that response names, never an account's: the first
 * account may be a member's who keeps another currency. The review count is the inbox's own:
 * everything waiting for review, whatever the date.
 */
export function useTransactionsLead(range: Pick<TransactionFilters, 'fromDate' | 'timeZone' | 'toDate'>, enabled: boolean): TransactionsLeadData {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('The transactions lead requires an authenticated runtime')
  const filters: TransactionFilters = { fromDate: range.fromDate, toDate: range.toDate, timeZone: range.timeZone, excludeNonSpending: true, excludeTransfers: true, limit: 1 }
  const sums = useQuery({
    queryKey: transactionsKey(runtime.epochId, filters),
    queryFn: () => runtime.apiClient.read(createAggregateTransactionsEndpoint(filters)),
    enabled,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  const review = useTransactionReviewSummary(enabled)

  const { moneyIn, moneyOut, completeness } = sums.data ?? {}
  const flows: TransactionsLeadData['flows'] = moneyIn != null && moneyOut != null
    ? { status: 'loaded', value: { moneyIn, moneyOut, currency: completeness?.currencyCode ?? null, completeness: completeness ?? undefined } }
    // An older server answers without the sums.
    : sums.isError || sums.data ? { status: 'error' } : { status: 'loading' }
  const reviewCount: TransactionsLeadData['reviewCount'] = review.data
    ? { status: 'loaded', value: review.data.count }
    : review.isError ? { status: 'error' } : { status: 'loading' }
  return { flows, reviewCount }
}
