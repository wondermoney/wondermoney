import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'

import { type AuthEpochId, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { netWorthKey } from '@/features/net-worth/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { createOfflineAccountEndpoint, offlineAccountPayloadSchema, type OfflineAccountPayload } from './offline-account-contract'
import { accountFamilyKey, accountsKey, offlineAccountCreateGuardKey } from './query-keys'

export type OfflineAccountCreateFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'unknown' | 'general'
export type OfflineAccountUnknownGuard = Readonly<{ payload: OfflineAccountPayload }>

export function classifyOfflineAccountCreateFailure(error: unknown): OfflineAccountCreateFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'validation' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled' || isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && (error.status === 400 || error.status === 409 || error.status === 422)) return 'validation'
  return 'general'
}

// Screens that call this hook are gated on an authenticated route state, but
// that gate and `runtime` becoming non-null are not the same render (see
// use-offline-account-options.ts for the full explanation) — most visible on
// OnboardingCreateAccountRoute, the fastest post-sign-in navigation in the
// app. Render-time access below falls back to this sentinel instead of
// throwing; the mutation itself still guards and throws defensively if
// somehow invoked before `runtime` is real (it never should be — nothing
// makes the create button interactive that early).
const unauthenticatedEpochId = -1 as AuthEpochId

export function useCreateOfflineAccount({ returnAccountKey = false } = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const inFlight = useRef(false)
  const guardKey = offlineAccountCreateGuardKey(runtime?.epochId ?? unauthenticatedEpochId)
  const guardQuery = useQuery<OfflineAccountUnknownGuard | null>({
    queryKey: guardKey,
    queryFn: () => Promise.resolve(null),
    enabled: false,
    gcTime: Infinity,
  })

  const refreshAuthoritativeAccounts = useCallback(async () => {
    if (!runtime) return
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: accountsKey(runtime.epochId), exact: true, refetchType: 'all' }),
      queryClient.invalidateQueries({ queryKey: accountFamilyKey(runtime.epochId) }),
      queryClient.invalidateQueries({ queryKey: ['account-insights', runtime.epochId] }),
      queryClient.invalidateQueries({ queryKey: netWorthKey(runtime.epochId) }),
    ])
  }, [queryClient, runtime])

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (value: OfflineAccountPayload) => {
      if (!runtime) throw new Error('useCreateOfflineAccount requires an authenticated runtime')
      if (inFlight.current) throw new Error('Account creation is already pending.')
      if (queryClient.getQueryData(guardKey)) throw new ApiError('network')
      const payload = Object.freeze(offlineAccountPayloadSchema.parse(value))
      inFlight.current = true
      let refresh: Promise<void> | undefined
      try {
        let created
        try {
          created = await keyedWrite(runtime.apiClient, createOfflineAccountEndpoint, {
            lists: [accountsKey(runtime.epochId)],
            body: returnAccountKey ? Object.freeze({ ...payload, returnAccountKey }) : payload,
            commit: () => { refresh = refreshAuthoritativeAccounts() },
          })
        } catch (error) {
          if (classifyOfflineAccountCreateFailure(error) === 'unknown') {
            const guard = Object.freeze({ payload })
            queryClient.setQueryData(guardKey, guard)
          }
          throw error
        }
        // A confirmed 201 remains success even if the subsequent read cannot refresh.
        // Await the attempt, then let Accounts present its own refresh failure state.
        await refresh?.catch(() => undefined)
        // `account_created` and `first_account_created` are recorded by the API
        // (`@wondermoney/shared/analytics`), so the app sends nothing here.
        return created
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })

  const clearUnknownGuard = useCallback(() => {
    queryClient.removeQueries({ queryKey: guardKey, exact: true })
    mutation.reset()
  }, [guardKey, mutation, queryClient])

  return {
    ...mutation,
    unknownGuard: guardQuery.data ?? null,
    clearUnknownGuard,
    reconcile: refreshAuthoritativeAccounts,
  }
}
