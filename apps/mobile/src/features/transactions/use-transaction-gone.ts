import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { transactionsRootKey } from './query-keys'
import { createTransactionReimbursementsEndpoint } from './reimbursements-contract'

/**
 * Whether a transaction that left the list was deleted, or can no longer be seen, and did not just
 * stop matching the filters. Its links are read for that: the API has no read of one transaction,
 * and answers this one with its own 404. A read that fails for another reason says nothing, a 404 of
 * a proxy or of a server without the route included. It is under the transactions' key, so every
 * change to the list asks again; `check` asks after anything else.
 */
export function useTransactionGone(transactionId: number | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionGone requires an authenticated runtime')
  const query = useQuery({
    queryKey: [...transactionsRootKey(runtime.epochId), 'gone', transactionId],
    queryFn: async () => {
      try {
        await runtime.apiClient.read(createTransactionReimbursementsEndpoint(transactionId!))
        return false
      } catch (error) {
        if (error instanceof ApiError && error.code === 'http' && error.status === 404 && error.serverCode === 'not_found') return true
        throw error
      }
    },
    enabled: transactionId !== null,
    gcTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  return { gone: query.data === true, check: async () => { if (transactionId !== null) await query.refetch() } }
}
