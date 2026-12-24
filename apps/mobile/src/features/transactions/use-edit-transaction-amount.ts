import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { refreshAfterTransactionChange } from './transaction-changes'
import { createEditTransactionAmountEndpoint, freezeEditTransactionAmount, type EditTransactionAmountDraft } from './transactions-contract'

export function useEditTransactionAmount() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useEditTransactionAmount requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: 0,
    mutationFn: async (draft: EditTransactionAmountDraft) => {
      if (inFlight.current) throw new Error('An amount change is already pending.')
      const frozen = freezeEditTransactionAmount(draft)
      inFlight.current = true
      try {
        return await runtime.apiClient.write(createEditTransactionAmountEndpoint(frozen.transactionId), {
          body: frozen.payload,
          commit: () => {
            const { transactionDate, updatedAmount } = frozen.payload
            refreshAfterTransactionChange(queryClient, runtime.epochId, transactionDate === undefined && updatedAmount === undefined ? 'description' : 'money')
          },
        })
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
