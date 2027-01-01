import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'

import { accountOwnershipWriteSchema, createAccountOwnershipEndpoint, createUpdateAccountOwnershipEndpoint, type AccountOwnershipWrite } from './account-ownership-contract'
import { isValidAccountId } from './accounts-contract'
import { accountOwnershipKey } from './query-keys'
import { classifyAccountWriteFailure, type AccountWriteFailure } from './use-account-metadata-mutation'

/** Why a split was not saved (`accountEdit.ownership.failures.*`). */
export type AccountOwnershipFailure = AccountWriteFailure | 'manager-required'

export function classifyAccountOwnershipFailure(error: unknown): AccountOwnershipFailure {
  if (error instanceof ApiError && error.serverCode === 'account_ownership_manager_required') return 'manager-required'
  if (error instanceof ApiError && error.serverCode === 'account_ownership_invalid') return 'invalid'
  return classifyAccountWriteFailure(error)
}

/** `GET /v1/account/:id/ownership`: who owns what part of the account. Only a household of several has it. */
export function useAccountOwnership(accountId: number | null, { enabled }: { enabled: boolean }) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAccountOwnership requires an authenticated runtime')
  const validId = accountId !== null && isValidAccountId(accountId)
  const handledError = useRef<unknown>(null)
  const query = useQuery({
    queryKey: accountOwnershipKey(runtime.epochId, validId ? accountId : 0),
    queryFn: validId ? () => runtime.apiClient.read(createAccountOwnershipEndpoint(accountId)) : skipToken,
    enabled,
    // Someone else may have changed it since the last visit.
    refetchOnMount: 'always',
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (query.error === handledError.current) return
    handledError.current = query.error
    if (query.error instanceof ApiError && query.error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess, query.error])

  const error = query.error instanceof ApiError ? query.error : null
  return {
    ...query,
    data: error?.code === 'invalid-response' ? undefined : query.data,
    /** The account itself loaded, so a 404 here is an API from before accounts could be split. */
    isUnsupported: error?.code === 'http' && error.status === 404,
  }
}

/** `PUT /v1/account/:id/ownership`. The split moves each member's net worth, today and over time. */
export function useAccountOwnershipMutation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAccountOwnershipMutation requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ accountId, value }: { accountId: number; value: AccountOwnershipWrite }) => {
      const body = accountOwnershipWriteSchema.parse(value)
      return runtime.apiClient.write(createUpdateAccountOwnershipEndpoint(accountId), {
        body,
        commit: (ownership) => {
          queryClient.setQueryData(accountOwnershipKey(runtime.epochId, accountId), ownership)
          refreshAfterTransactionChange(queryClient, runtime.epochId, 'account-split')
        },
      })
    },
    onError: (error, { accountId }) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // Without an answer the split may be saved all the same, and net worth with it.
      const maybeSaved = mayHaveBeenSaved(error)
      if (maybeSaved) refreshAfterTransactionChange(queryClient, runtime.epochId, 'account-split')
      // A refusal may be about what the form shows, such as a member who has left: with the list read
      // again, the next save can work.
      if (maybeSaved || ['invalid', 'manager-required'].includes(classifyAccountOwnershipFailure(error))) {
        void queryClient.invalidateQueries({ queryKey: accountOwnershipKey(runtime.epochId, accountId) })
      }
    },
  })
}
