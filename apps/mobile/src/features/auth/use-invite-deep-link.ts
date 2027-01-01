import { type Href, useRouter } from 'expo-router'
import * as Linking from 'expo-linking'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { parseInviteDeepLink } from '@/lib/auth/parse-invite-deep-link'
import { setPendingInviteToken } from '@/lib/auth/invite-token-store'
import { setJoinInviteToken } from '@/lib/auth/join-invite-token-store'
import { useAppCovered } from '@/lib/security/app-cover'

import { useLeavingGuardedScreen } from './use-leaving-guarded-screen'
import { type TappedLink, useTappedLink } from './use-tapped-link'

/** Where the join screen for a signed-in person lives (`app/(app)/settings/household/join`). */
export const HOUSEHOLD_JOIN_HREF = '/settings/household/join'

/**
 * `wondermoney://join?token=…`: signed out, the invite opens sign-up with the invited email
 * (a new account joins as it is created). Signed in, it opens the join confirmation, where the
 * person decides; nothing joins until they tap Join. While the session is still resolving
 * (a cold start from the link), or the app lock covers an open page, the link waits.
 *
 * The phone holds the last link, one tapped while the app was loading included, until it is
 * cleared. Clearing a followed invite keeps it from being read again when a server switch rebuilds
 * the providers, which would hand the old server's token to the new one.
 */
export function useInviteDeepLink(): void {
  const link = useTappedLink()
  const router = useRouter()
  const { routeState } = useProductRuntime()
  const handledLink = useRef<TappedLink | null>(null)
  const status = routeState.status
  const leaving = useLeavingGuardedScreen()
  const covered = useAppCovered()

  useEffect(() => {
    if (!link || leaving || covered) return
    if (link === handledLink.current) return

    const result = parseInviteDeepLink(link.url)
    if (result.type === 'none') return

    if (status === 'signed-out') {
      handledLink.current = link
      Linking.clearInitialURL()
      setPendingInviteToken(result.token)
      router.replace('/sign-up')
      return
    }
    if (status === 'authenticated') {
      handledLink.current = link
      Linking.clearInitialURL()
      setJoinInviteToken(result.token)
      router.replace(HOUSEHOLD_JOIN_HREF as Href)
    }
    // activating, deactivating, mfa-required, sign-out-failed: decide once it settles.
  }, [link, router, status, leaving, covered])
}
