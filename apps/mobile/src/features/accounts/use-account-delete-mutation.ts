import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isGoalProgressQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { isTransferEditAffectedQuery } from '@/features/transactions/use-edit-transaction-transfer'
import { ApiError } from '@/lib/api/errors'

import { createDeleteAccountEndpoint, isValidAccountId } from './accounts-contract'

export type AccountDeleteFailure = 'demo' | 'read-only' | 'account-read-only' | 'access' | 'cancelled' | 'not-found' | 'network-ambiguous' | 'invalid' | 'general'

export function classifyAccountDeleteFailure(error: unknown): AccountDeleteFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'mfa-required' || error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'cancelled') return 'cancelled'
  if (error.code === 'network') return 'network-ambiguous'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'invalid-response') return 'invalid'
  return 'general'
}

/**
 * What deleting an account changes: its rows leave every list, total and report (net worth and its
 * history, the review count, budgets, cash flow, recurring), home's insights, and the goals it
 * counted towards.
 */
export const isAccountDeleteAffectedQuery = (queryKey: readonly unknown[], epochId: number): boolean => (
  isTransferEditAffectedQuery(queryKey, epochId)
  || isInsightsQueryForEpoch(queryKey, epochId)
  || isGoalProgressQueryForEpoch(queryKey, epochId)
)

export function useAccountDeleteMutation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAccountDeleteMutation requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (accountId: number) => {
      if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
      return runtime.apiClient.write(createDeleteAccountEndpoint(accountId), {
        commit: () => {
          void queryClient.invalidateQueries({ predicate: (query) => isAccountDeleteAffectedQuery(query.queryKey, runtime.epochId) })
        },
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
