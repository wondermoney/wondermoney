import { useRouter } from 'expo-router'
import * as Linking from 'expo-linking'
import { useEffect, useRef } from 'react'

import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'

import { setPendingRecoveryTokens } from './recovery-token-store'
import { useLeavingGuardedScreen } from './use-leaving-guarded-screen'

/**
 * `wondermoney://reset-password?token=…`. A followed link is cleared, as `useInviteDeepLink` does:
 * a server switch must not hand the old server's reset token to the new one.
 */
export function useRecoveryDeepLink(): void {
  const url = Linking.useLinkingURL()
  const router = useRouter()
  const handledUrl = useRef<string | null>(null)
  const leaving = useLeavingGuardedScreen()

  useEffect(() => {
    if (!url || leaving) return
    if (url === handledUrl.current) return

    const result = parseRecoveryDeepLink(url)
    if (result.type === 'none') return

    handledUrl.current = url
    Linking.clearInitialURL()

    if (result.type === 'expired') {
      router.replace({ pathname: '/forgot-password', params: { notice: 'expired' } })
      return
    }

    setPendingRecoveryTokens({ token: result.token })
    router.replace('/reset-password')
  }, [url, router, leaving])
}
