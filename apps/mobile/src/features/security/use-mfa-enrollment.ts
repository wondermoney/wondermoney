import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useRenewPushRegistration } from '@/features/notifications/use-push-lifecycle'
import type { MfaTotpEnrollOutcome, MfaVerifyOutcome } from '@/lib/auth/app-auth'

import { mfaFactorsKey } from './query-keys'
import { usePasswordOnce } from './use-password-once'

/**
 * TOTP enrollment as two guarded steps: `begin` takes the account password the server asks for and
 * runs `start`, which creates a new (unverified) factor and returns its secret for manual entry
 * into an authenticator app, with the one-time backup codes; `confirm` challenges and verifies that
 * same factor with the code the user typed. None of the password, the secret, the backup codes or
 * the code is ever logged. The password goes with the request; the secret and the backup codes live
 * only in `start`'s in-memory state, which the screen resets when setup ends. On a verified
 * confirmation the epoch-scoped factor-status query is invalidated so Security reflects the new
 * state.
 */
export function useMfaEnrollment() {
  const { runtime, mfaEnrollTotp, mfaChallenge, mfaVerify } = useProductRuntime()
  if (!runtime) throw new Error('useMfaEnrollment requires an authenticated runtime')
  const queryClient = useQueryClient()
  const pendingFactorId = useRef<string | null>(null)
  const password = usePasswordOnce()
  const renewPushRegistration = useRenewPushRegistration()

  const start = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (): Promise<MfaTotpEnrollOutcome> => {
      const result = await mfaEnrollTotp(password.take())
      pendingFactorId.current = result.status === 'enrolled' ? result.factorId : null
      if (result.status === 'already-on') {
        await queryClient.invalidateQueries({ queryKey: mfaFactorsKey(runtime.epochId), exact: true })
      }
      return result
    },
  })

  const confirm = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (code: string): Promise<MfaVerifyOutcome> => {
      const factorId = pendingFactorId.current
      if (!factorId) return { status: 'unavailable' }
      const challenge = await mfaChallenge(factorId)
      if (challenge.status !== 'challenged') return { status: 'unavailable' }
      const outcome = await mfaVerify(factorId, challenge.challengeId, code)
      if (outcome.status === 'verified') {
        pendingFactorId.current = null
        renewPushRegistration()
        await queryClient.invalidateQueries({ queryKey: mfaFactorsKey(runtime.epochId), exact: true })
      }
      return outcome
    },
  })

  const begin = (typed: string) => {
    password.hold(typed)
    return start.mutateAsync()
  }

  return { begin, start, confirm }
}
