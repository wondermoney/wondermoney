import { useEffect, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { requestReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'

import type { DeleteAccountSectionProps } from './delete-account-section'
import {
  classifyDeleteAccountFailure,
  sessionTooOldForAccountDeletion,
  useDeleteAccount,
  type DeleteAccountFailure,
} from './use-delete-account'
import { useMfaFactorStatus } from './use-mfa-factor-status'

/** Everything Settings › Privacy › Delete account needs: the request, its failures and a stale session. */
export function useAccountDeletion(): DeleteAccountSectionProps {
  const mutation = useDeleteAccount()
  const { runtime, signOut, sessionStartedAt } = useProductRuntime()
  const server = useServerSwitch()?.apiBaseUrl ?? null
  const factorStatus = useMfaFactorStatus()
  const [outcome, setOutcome] = useState<DeleteAccountFailure | null>(null)
  const [sessionStale, setSessionStale] = useState(false)
  // The server asked for a code this screen did not know was needed (two-factor turned on elsewhere).
  const [askForTotp, setAskForTotp] = useState(false)
  const twoFactorOn = !factorStatus.isLoading && !factorStatus.isError && factorStatus.data?.hasVerifiedFactor === true

  useEffect(() => {
    if (!sessionStartedAt) return
    let active = true
    void sessionStartedAt()
      .then((startedAt) => {
        if (active) setSessionStale(sessionTooOldForAccountDeletion(startedAt))
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [runtime?.epochId, sessionStartedAt])

  return {
    pending: mutation.isPending,
    outcome,
    needsSignIn: sessionStale || outcome === 'session-not-fresh',
    askForCode: twoFactorOn || askForTotp,
    onSignInAgain: () => {
      if (runtime && server) {
        requestReturnAfterSignIn({ href: '/settings/privacy', principalId: runtime.principalId, server })
      }
      void signOut()
    },
    onDelete: async (totpCode) => {
      setOutcome(null)
      try {
        await mutation.mutateAsync(totpCode ? { totpCode } : undefined)
        // Success is 204. Only now do we retire the local session: this advances the
        // session generation, deactivates the authenticated UI, cancels in-flight
        // requests, and clears queries and sensitive local state before signing out.
        await signOut()
      } catch (error) {
        // The account remains intact; surface a specific, honest failure and keep the
        // user signed in. No partial local purge is performed.
        const failure = classifyDeleteAccountFailure(error)
        if (failure === 'totp-required' || failure === 'invalid-totp') setAskForTotp(true)
        setOutcome(failure)
      }
    },
  }
}
