import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { createManualTransactionEndpoint, type FrozenManualTransaction } from './manual-transaction-contract'
import { transactionsRootKey } from './query-keys'
import { refreshAfterTransactionChange } from './transaction-changes'

export type ManualTransactionFailure = 'unknown' | 'demo' | 'read-only' | 'account-read-only' | 'access' | 'mfa' | 'validation' | 'charged-amount' | 'cancelled'

/** An amount in another currency than the account's, on a day no exchange rate converts it (422). */
export const isChargedAmountRequired = (error: ApiError): boolean => error.serverCode === 'account_amount_required'

export function classifyManualTransactionFailure(error: unknown): ManualTransactionFailure {
  if (!(error instanceof ApiError)) return 'validation'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (isChargedAmountRequired(error)) return 'charged-amount'
  if (error.code === 'http' && error.status !== undefined && error.status >= 400 && error.status < 500) return 'validation'
  if (isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'cancelled') return isPostDispatchCancellation(error) ? 'unknown' : 'cancelled'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  return 'unknown'
}

export function useCreateManualTransaction(entryPoint?: 'onboarding') {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateManualTransaction requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const dispatched = useRef(false)

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (frozen: FrozenManualTransaction) => {
      if (dispatched.current) throw new Error('This reviewed transaction has already been submitted.')
      dispatched.current = true
      try {
        return await keyedWrite(runtime.apiClient, createManualTransactionEndpoint(frozen.accountId), {
          lists: [transactionsRootKey(runtime.epochId)],
          body: entryPoint ? { ...frozen.payload, entryPoint } : frozen.payload,
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, 'added') },
        })
      } catch (error) {
        if (classifyManualTransactionFailure(error) !== 'unknown') dispatched.current = false
        throw error
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })

  return mutation
}
