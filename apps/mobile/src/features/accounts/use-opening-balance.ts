import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { ApiError } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'

import { createSetOpeningBalanceEndpoint } from './account-recalculation-contract'
import { type FollowRecalculationOptions, followAccountRecalculation } from './follow-account-recalculation'
import { type AccountWriteFailure, classifyAccountWriteFailure } from './use-account-metadata-mutation'

/** `rebuild-failed`: the opening balance is saved, but the balances after it were not worked out again. */
export type OpeningBalanceResult = 'success' | 'rebuild-failed' | AccountWriteFailure

/**
 * Changes what a manual account opened on, as web's `useSetOpeningBalance`: the API stores it and
 * rebuilds the running balances in the background, so this follows that run before it refreshes
 * what the account feeds. A run that can't be followed to its end still finishes on its own.
 */
export function useOpeningBalance({ maxPollAttempts, pollIntervalMs, wait }: FollowRecalculationOptions = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useOpeningBalance requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useCallback(async (accountId: number, openingBalance: number): Promise<OpeningBalanceResult> => {
    let operationId: string
    try {
      ({ operationId } = await runtime.apiClient.write(createSetOpeningBalanceEndpoint(accountId), { body: { openingBalance }, commit: () => undefined }))
    } catch (error) {
      noteFailure(error)
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      const failure = classifyAccountWriteFailure(error)
      // It may have been saved: the list would otherwise keep showing the old figure as the stored one.
      if (failure === 'network-ambiguous') refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
      return failure
    }
    const operation = await followAccountRecalculation(runtime.apiClient, operationId, { maxPollAttempts, pollIntervalMs, wait }).catch((error: unknown) => {
      noteFailure(error)
      return null
    })
    refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
    if (!operation || operation.status === 'succeeded') return 'success'
    noteFailure()
    return 'rebuild-failed'
  }, [blockAccess, maxPollAttempts, pollIntervalMs, queryClient, runtime, wait])
}
