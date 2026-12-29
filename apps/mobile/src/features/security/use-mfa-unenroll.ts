import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useRenewPushRegistration } from '@/features/notifications/use-push-lifecycle'
import type { MfaUnenrollOutcome } from '@/lib/auth/app-auth'

import { mfaFactorsKey } from './query-keys'
import { usePasswordOnce } from './use-password-once'

/**
 * Removes a TOTP factor while the user is still authenticated, with the account password the
 * server asks for. A user who has lost
 * their authenticator device signs in with one of the backup codes shown at enrolment
 * ("Use a backup code" on the second-factor screen), then turns two-factor off here
 * and on again with the new device, as on web.
 */
export function useMfaUnenroll() {
  const { runtime, mfaUnenroll } = useProductRuntime()
  if (!runtime) throw new Error('useMfaUnenroll requires an authenticated runtime')
  const queryClient = useQueryClient()

  const password = usePasswordOnce()
  const renewPushRegistration = useRenewPushRegistration()

  const unenroll = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (factorId: string): Promise<MfaUnenrollOutcome> => {
      const outcome = await mfaUnenroll(factorId, password.take())
      if (outcome.status === 'unenrolled') {
        renewPushRegistration()
        await queryClient.invalidateQueries({ queryKey: mfaFactorsKey(runtime.epochId), exact: true })
      }
      return outcome
    },
  })

  const turnOff = (factorId: string, typed: string) => {
    password.hold(typed)
    return unenroll.mutateAsync(factorId)
  }

  return { turnOff, unenroll }
}
