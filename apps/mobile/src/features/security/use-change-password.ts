import { useMutation } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useRenewPushRegistration } from '@/features/notifications/use-push-lifecycle'
import type { ChangePasswordOutcome } from '@/lib/auth/app-auth'

export type ChangePasswordPayload = Readonly<{
  email: string
  currentPassword: string
  newPassword: string
}>

/**
 * Re-verifies the current password via a fresh sign-in before applying the new one
 * (matching web's confirm-then-update flow). Neither password is ever logged.
 */
export function useChangePassword() {
  const { changePassword } = useProductRuntime()
  const renewPushRegistration = useRenewPushRegistration()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ email, currentPassword, newPassword }: ChangePasswordPayload): Promise<ChangePasswordOutcome> => {
      const outcome = await changePassword(email, currentPassword, newPassword)
      if (outcome.status === 'updated') renewPushRegistration()
      return outcome
    },
  })
}
