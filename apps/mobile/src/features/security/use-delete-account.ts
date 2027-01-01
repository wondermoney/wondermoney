import { useMutation } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'

import { deleteAccountEndpoint } from './account-deletion-contract'

/**
 * The API gates account deletion on a session from the last 24 hours (`SENSITIVE_SESSION_MAX_AGE_MS`).
 * Offering "Sign in again" after 23 hours avoids a round trip on an almost-stale session; unknown
 * timestamps read as fresh and the server stays authoritative (`session_not_fresh`).
 */
export const ACCOUNT_DELETION_SESSION_MAX_AGE_MS = 23 * 60 * 60 * 1000

export function sessionTooOldForAccountDeletion(startedAt: string | null, now: number = Date.now()): boolean {
  if (!startedAt) return false
  const started = Date.parse(startedAt)
  if (Number.isNaN(started)) return false
  return now - started > ACCOUNT_DELETION_SESSION_MAX_AGE_MS
}

export type DeleteAccountInput = Readonly<{ totpCode?: string }>

/**
 * Outcomes surfaced to the Security screen. Every outcome other than `unknown` is an authoritative
 * server restriction or pre-dispatch cancellation that leaves the account intact; `unknown` covers
 * ambiguous post-dispatch/network failures where no false success may be claimed.
 */
export type DeleteAccountFailure =
  | 'unknown'
  | 'demo'
  | 'access'
  | 'mfa'
  | 'cancelled'
  | 'session-not-fresh'
  | 'totp-required'
  | 'invalid-totp'
  | 'rate-limited'

export function classifyDeleteAccountFailure(error: unknown): DeleteAccountFailure {
  if (!(error instanceof ApiError)) return 'unknown'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'http' && error.status === 403) {
    if (error.serverCode === 'session_not_fresh') return 'session-not-fresh'
    if (error.serverCode === 'totp_required') return 'totp-required'
    if (error.serverCode === 'invalid_totp') return 'invalid-totp'
    return 'access'
  }
  if (error.code === 'http' && error.status === 429) return 'rate-limited'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 401)) return 'access'
  if (isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'cancelled') return isPostDispatchCancellation(error) ? 'unknown' : 'cancelled'
  return 'unknown'
}

/**
 * Generation-scoped account deletion. The guarded write is never automatically
 * replayed; a `dispatched` latch additionally prevents duplicate deletion calls from
 * repeated taps. The latch is only released for outcomes that are proven to have left
 * the account intact (everything other than `unknown`), so an ambiguous
 * failure cannot be blindly retried into a second deletion attempt.
 */
export function useDeleteAccount() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteAccount requires an authenticated runtime')
  const dispatched = useRef(false)

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input?: DeleteAccountInput) => {
      if (dispatched.current) throw new Error('Account deletion has already been requested.')
      dispatched.current = true
      const totpCode = input?.totpCode?.trim()
      try {
        await runtime.apiClient.write(deleteAccountEndpoint, {
          commit: () => undefined,
          ...(totpCode ? { totpCode } : {}),
        })
      } catch (error) {
        if (classifyDeleteAccountFailure(error) !== 'unknown') dispatched.current = false
        throw error
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
