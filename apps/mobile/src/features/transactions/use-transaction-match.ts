import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { DROP_WHEN_REFUSED } from '@/lib/query/query-client'

import { matchCandidatesKey } from './query-keys'
import { refreshAfterTransactionChange } from './transaction-changes'
import { createAnswerMatchEndpoint, createMatchCandidatesEndpoint, type MatchAnswer } from './transaction-match-contract'

/** The bank's transactions an entry may be matched with; `search` is already trimmed and settled. */
export function useMatchCandidates(transactionId: number, search: string, enabled: boolean) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useMatchCandidates requires an authenticated runtime')
  return useQuery({
    queryKey: matchCandidatesKey(runtime.epochId, transactionId, search),
    queryFn: () => runtime.apiClient.read(createMatchCandidatesEndpoint(transactionId, search)),
    meta: DROP_WHEN_REFUSED,
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

/** Says whether an entry and the bank's transaction are one payment. A match removes a row and moves the other. */
export function useAnswerMatch() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAnswerMatch requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: 0,
    mutationFn: async ({ transactionId, bankTransactionId, answer }: Readonly<{ transactionId: number; bankTransactionId: number; answer: MatchAnswer }>) => {
      if (inFlight.current) throw new Error('An answer is already being saved.')
      inFlight.current = true
      try {
        return await runtime.apiClient.write(createAnswerMatchEndpoint(transactionId, answer), {
          body: { bankTransactionId },
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, answer === 'match' ? 'money' : 'reviewed') },
        })
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // The rows changed since they were listed: read them again.
      if (error instanceof ApiError && error.code === 'http' && (error.status === 404 || error.status === 409)) refreshAfterTransactionChange(queryClient, runtime.epochId, 'reviewed')
    },
  })
}
