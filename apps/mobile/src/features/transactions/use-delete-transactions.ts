import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { withPairedEntryChoice } from './paired-entry-choice'
import { refreshAfterTransactionChange } from './transaction-changes'
import type { TransferAmount } from './use-transfer-amount'
import { createDeleteTransactionEndpoint, deleteTransactionsEndpoint, type DeleteTransactionsResult } from './transactions-contract'
import { bulkSelectionBody, type TransactionBulkSelection } from './use-mark-reviewed'

/** The bank-synced rows a bulk delete skipped, which the app offers to hide. */
export const skippedBankSyncedIds = (result: DeleteTransactionsResult): number[] => result.skipped
  .filter((entry) => entry.reason === 'bank_synced')
  .flatMap((entry) => entry.transactionIds)

/**
 * Delete transactions: one row by id, or a bulk selection (ids or the list's filter). A
 * bank-synced row is never deleted: alone it is a 409, and in a bulk request it is skipped and reported.
 * `transferAmount` names the payment in the question about its added entry.
 */
export function useDeleteTransactions(transferAmount?: TransferAmount) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteTransactions requires an authenticated runtime')
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  const commit = () => { refreshAfterTransactionChange(queryClient, runtime.epochId, 'money') }
  const guarded = async <T,>(run: () => Promise<T>): Promise<T> => {
    if (inFlight.current) throw new Error('A transaction change is already pending.')
    inFlight.current = true
    try {
      return await run()
    } finally {
      inFlight.current = false
    }
  }
  const bulk = useMutation({
    retry: 0,
    mutationFn: (selection: TransactionBulkSelection) => guarded(() => withPairedEntryChoice(t, (pairedEntry) => runtime.apiClient.write(deleteTransactionsEndpoint, {
      body: { ...bulkSelectionBody(selection), ...(pairedEntry && { pairedEntry }) }, commit,
    }), selection.transactionIds && transferAmount?.(selection.transactionIds))),
  })
  const single = useMutation({
    retry: 0,
    mutationFn: (transactionId: number) => guarded(() => withPairedEntryChoice(t, (pairedEntry) => runtime.apiClient.write(createDeleteTransactionEndpoint(transactionId, pairedEntry), { commit }), transferAmount?.([transactionId]))),
  })
  return { bulk, single }
}
