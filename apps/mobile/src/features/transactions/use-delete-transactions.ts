import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isGoalProgressQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { isManualAssetQueryOfEpoch } from '@/features/manual-assets/query-keys'
import { isLoanQueryOfEpoch } from '@/features/manual-assets/use-manual-asset-writes'

import { createDeleteTransactionEndpoint, deleteTransactionsEndpoint, type DeleteTransactionsResult } from './transactions-contract'
import { isTransferEditAffectedQuery } from './use-edit-transaction-transfer'
import { bulkSelectionBody, type TransactionBulkSelection } from './use-mark-reviewed'

/** The bank-synced rows a bulk delete skipped, which the app offers to hide. */
export const skippedBankSyncedIds = (result: DeleteTransactionsResult): number[] => result.skipped
  .filter((entry) => entry.reason === 'bank_synced')
  .flatMap((entry) => entry.transactionIds)

/**
 * What deleting transactions changes: what creating one did (running and account balances, the
 * forecast, net worth, budgets, cash flow, recurring), the reports and home's insights, the goals
 * that read account balances, and, for a loan repayment (whose link the delete removes), the
 * loans and the equity of the assets secured by them.
 */
export const isTransactionDeleteAffectedQuery = (queryKey: QueryKey, epochId: number): boolean => (
  isTransferEditAffectedQuery(queryKey, epochId)
  || (queryKey[0] === 'installment-plans' && queryKey[1] === epochId)
  || isInsightsQueryForEpoch(queryKey, epochId)
  || isGoalProgressQueryForEpoch(queryKey, epochId)
  || isLoanQueryOfEpoch(epochId)({ queryKey })
  || isManualAssetQueryOfEpoch(epochId)({ queryKey })
)

/**
 * Delete transactions: one row by id, or a bulk selection (ids or the list's filter). Everything
 * `isTransactionDeleteAffectedQuery` names refetches once it commits. A bank-synced row is never
 * deleted: alone it is a 409, and in a bulk request it is skipped and reported.
 */
export function useDeleteTransactions() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteTransactions requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  const commit = () => {
    void queryClient.invalidateQueries({ predicate: (query) => isTransactionDeleteAffectedQuery(query.queryKey, runtime.epochId) })
  }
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
    mutationFn: (selection: TransactionBulkSelection) => guarded(() => runtime.apiClient.write(deleteTransactionsEndpoint, { body: bulkSelectionBody(selection), commit })),
  })
  const single = useMutation({
    retry: 0,
    mutationFn: (transactionId: number) => guarded(() => runtime.apiClient.write(createDeleteTransactionEndpoint(transactionId), { commit })),
  })
  return { bulk, single }
}
