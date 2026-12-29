import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { refreshAfterTransactionChange } from './transaction-changes'
import { createAnswerBankWaitEndpoint } from './transactions-contract'

/** Says that the bank's balance already has an entry typed on its account (`included`), or takes that back. */
export function useAnswerBankWait() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAnswerBankWait requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: 0,
    mutationFn: async ({ transactionId, included }: Readonly<{ transactionId: number; included: boolean }>) => {
      if (inFlight.current) throw new Error('An answer is already being saved.')
      inFlight.current = true
      try {
        return await runtime.apiClient.write(createAnswerBankWaitEndpoint(transactionId), {
          body: { included },
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, 'bank-balance') },
        })
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
      // The entry was matched, deleted or left without a bank since it was listed: read it again.
      if (error.code === 'http' && (error.status === 404 || error.status === 409)) refreshAfterTransactionChange(queryClient, runtime.epochId, 'bank-balance')
    },
  })
}
