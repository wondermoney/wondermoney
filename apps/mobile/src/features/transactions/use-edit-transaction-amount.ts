import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import type { PairedEntryQuestion } from '@/lib/api/paired-entry-question'

import { type PairedEntryReply, withPairedEntryReply } from './paired-entry-choice'
import { refreshAfterTransactionChange } from './transaction-changes'
import { createEditTransactionAmountEndpoint, freezeEditTransactionAmount, type EditTransactionAmountDraft } from './transactions-contract'

/** `ask` is asked when the new amount or date can't be carried over to the entry added with a transfer. */
export function useEditTransactionAmount(ask: (question: PairedEntryQuestion) => Promise<PairedEntryReply>) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useEditTransactionAmount requires an authenticated runtime')
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: 0,
    mutationFn: async (draft: EditTransactionAmountDraft) => {
      if (inFlight.current) throw new Error('An amount change is already pending.')
      const frozen = freezeEditTransactionAmount(draft)
      inFlight.current = true
      try {
        const { transactionDate, updatedAmount } = frozen.payload
        const movesMoney = transactionDate !== undefined || updatedAmount !== undefined
        return await withPairedEntryReply(t, ask, (reply) => runtime.apiClient.write(createEditTransactionAmountEndpoint(frozen.transactionId), {
          body: { ...frozen.payload, ...(movesMoney && { asksAboutEntry: true }), ...reply },
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, movesMoney ? 'money' : 'description') },
        }))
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
