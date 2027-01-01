import { useRouter } from 'expo-router'
import * as Linking from 'expo-linking'
import { useEffect, useRef } from 'react'

import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'
import { useAppCovered } from '@/lib/security/app-cover'

import { setPendingRecoveryTokens } from './recovery-token-store'
import { useLeavingGuardedScreen } from './use-leaving-guarded-screen'
import { type TappedLink, useTappedLink } from './use-tapped-link'

/**
 * `wondermoney://reset-password?token=…`. A followed link is cleared, as `useInviteDeepLink` does:
 * a server switch must not hand the old server's reset token to the new one. While the app lock
 * covers an open page the link waits for the unlock.
 */
export function useRecoveryDeepLink(): void {
  const link = useTappedLink()
  const router = useRouter()
  const handledLink = useRef<TappedLink | null>(null)
  const leaving = useLeavingGuardedScreen()
  const covered = useAppCovered()

  useEffect(() => {
    if (!link || leaving || covered) return
    if (link === handledLink.current) return

    const result = parseRecoveryDeepLink(link.url)
    if (result.type === 'none') return

    handledLink.current = link
    Linking.clearInitialURL()

    if (result.type === 'expired') {
      router.replace({ pathname: '/forgot-password', params: { notice: 'expired' } })
      return
    }

    setPendingRecoveryTokens({ token: result.token })
    router.replace('/reset-password')
  }, [link, router, leaving, covered])
}
