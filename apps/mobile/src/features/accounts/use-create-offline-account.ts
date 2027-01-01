import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'

import { type AuthEpochId, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { netWorthKey } from '@/features/net-worth/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { LostCreateArrivedError } from '@/lib/api/lost-create'
import { useLostCreate } from '@/lib/api/use-lost-create'

import { accountsEndpoint, type AccountsResponseDto } from './accounts-contract'
import { createOfflineAccountEndpoint, offlineAccountPayloadSchema, type OfflineAccountPayload } from './offline-account-contract'
import { accountFamilyKey, accountsKey, offlineAccountCreateGuardKey } from './query-keys'

export type OfflineAccountCreateFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'unknown' | 'arrived' | 'general'
export type OfflineAccountUnknownGuard = Readonly<{ payload: OfflineAccountPayload }>

export function classifyOfflineAccountCreateFailure(error: unknown): OfflineAccountCreateFailure {
  if (error instanceof LostCreateArrivedError) return 'arrived'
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

export function useCreateOfflineAccount() {
  const { runtime, blockAccess } = useProductRuntime()
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const inFlight = useRef(false)
  const epochId = runtime?.epochId ?? unauthenticatedEpochId
  useEffect(() => {
    if (epochId === unauthenticatedEpochId) return
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'account-create' && query.queryKey[2] === 'unknown-outcome' && query.queryKey[1] !== epochId })
  }, [queryClient, epochId])
  const lost = useLostCreate<OfflineAccountPayload, AccountsResponseDto>({
    blockedKey: offlineAccountCreateGuardKey(epochId),
    listKey: accountsKey(epochId),
    read: () => {
      if (!runtime) throw new Error('Reading the accounts requires an authenticated runtime')
      return runtime.apiClient.read(accountsEndpoint)
    },
    entries: ({ accounts }) => accounts.map(({ accountKey, accountName }) => ({ id: accountKey, name: accountName ?? '' })),
    nameOf: ({ name }) => name,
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
      if (lost.isBlocked()) throw new ApiError('network')
      const payload = Object.freeze(offlineAccountPayloadSchema.parse(value))
      inFlight.current = true
      let refresh: Promise<void> | undefined
      try {
        await lost.beforeCreate()
        let created
        try {
          created = await keyedWrite(runtime.apiClient, createOfflineAccountEndpoint, {
            lists: [accountsKey(runtime.epochId)],
            untilSeen: { epochId: runtime.epochId, lookFor: lost.lookFor(payload) },
            // Always asked for: a repeat has to be the same request, or the API refuses its key.
            body: Object.freeze({ ...payload, returnAccountKey: true }),
            commit: () => { refresh = refreshAuthoritativeAccounts() },
          })
        } catch (error) {
          if (classifyOfflineAccountCreateFailure(error) === 'unknown') lost.block(payload)
          throw error
        }
        if (created) lost.answered(created.accountKey)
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

  /** Reads the accounts after one got no answer. Says whether one has its name. */
  const readAccounts = async (name: string) => {
    try {
      const { accounts } = await lost.checkList()
      return accounts.some(({ accountName }) => accountName === name)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      throw error
    }
  }

  return {
    ...mutation,
    unknownGuard: lost.blocked,
    readAccounts,
    createAnother: lost.createAnother,
    reconcile: refreshAuthoritativeAccounts,
  }
}
