import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'

import { createDeletePortfolioTransactionEndpoint, isValidPortfolioId } from './portfolios-contract'
import { isPortfolioTradeAffectedQuery } from './query-keys'

export type DeletePortfolioTransactionFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'not-found' | 'cancelled' | 'unknown' | 'request' | 'general'

export function classifyDeletePortfolioTransactionFailure(error: unknown): DeletePortfolioTransactionFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled') return 'cancelled'
  if (isUnsentWrite(error)) return 'general'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'http' && (error.status ?? 0) >= 400) return 'request'
  return 'general'
}

/** Deletes a trade of the portfolio it is in, which each call names: the household's list mixes several. */
export function useDeletePortfolioTransaction() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDeletePortfolioTransaction requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ portfolioId, transactionId }: { portfolioId: number; transactionId: number }) => {
      if (!isValidPortfolioId(portfolioId)) throw new Error('A positive safe portfolio id is required.')
      return runtime.apiClient.write(createDeletePortfolioTransactionEndpoint(portfolioId, transactionId), {
        commit: () => {
          void queryClient.invalidateQueries({
            predicate: (query) => isPortfolioTradeAffectedQuery(query.queryKey, runtime.epochId),
          })
        },
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
