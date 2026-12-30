import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'

import { transactionReviewSummaryKey } from './query-keys'
import { transactionReviewSummaryEndpoint } from './transactions-contract'

/**
 * The review inbox's status, for Home and above the ledger: how many transactions await review and
 * what their absolute amounts add up to in the reader's base currency. The API
 * counts the same rows as the list's `unreviewedOnly=true` with transfers left out.
 */
export function useTransactionReviewSummary(enabled = true, { refresh = false } = {}) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionReviewSummary requires an authenticated runtime')
  return useGuardedQuery(useQuery({
    queryKey: transactionReviewSummaryKey(runtime.epochId),
    ...(refresh ? { refetchOnMount: 'always' as const } : {}),
    queryFn: () => runtime.apiClient.read(transactionReviewSummaryEndpoint),
    enabled,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}
