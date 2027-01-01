import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { withPairedEntryChoice } from './paired-entry-choice'
import { refreshAfterTransactionChange } from './transaction-changes'
import type { TransferAmount } from './use-transfer-amount'
import { createEditTransactionAmountEndpoint, freezeTransferEdit, type TransferEditDraft } from './transactions-contract'

/** Marks a transaction as a transfer (optionally with where it went), or back as not one. `transferAmount` names it when undoing asks about its added entry. */
export function useEditTransactionTransfer(transferAmount?: TransferAmount) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useEditTransactionTransfer requires an authenticated runtime')
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: 0,
    mutationFn: async (draft: TransferEditDraft) => {
      if (inFlight.current) throw new Error('A transfer change is already pending.')
      const frozen = freezeTransferEdit(draft)
      inFlight.current = true
      try {
        return await withPairedEntryChoice(t, (pairedEntry) => runtime.apiClient.write(createEditTransactionAmountEndpoint(frozen.transactionId), {
          body: pairedEntry ? { ...frozen.payload, pairedEntry } : frozen.payload,
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, pairedEntry || draft.incoming ? 'money' : 'type') },
        }), transferAmount?.([frozen.transactionId]))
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
