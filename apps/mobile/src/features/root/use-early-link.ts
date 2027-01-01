import * as Linking from 'expo-linking'
import { type Href, useRouter } from 'expo-router'
import { useEffect } from 'react'

import { earlyPath } from '@/app/+native-intent'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useLeavingGuardedScreen } from '@/features/auth/use-leaving-guarded-screen'
import { setEarlyLink, setNavigatorMounted, setSignedOut, takeEarlyLink, takeHeldLink, wasMissedAtStart } from '@/lib/navigation/early-link'
import { useAppCovered } from '@/lib/security/app-cover'

/**
 * Follows a page link tapped while the app was loading, once the guards have settled. As with a
 * link that starts the app, a page for signed-in people is left alone for someone signed out: the
 * guards refuse it. A signed-in page opens under `(app)`, so behind the app lock.
 *
 * `signedOut` is the guards' own answer. It tells `+native-intent` to drop a page link tapped from
 * here on, which would take the signed-out screens away and what was typed on them.
 *
 * A page link tapped while the app was locked over an open page is followed after the unlock, and
 * forgotten when the session ends before it.
 */
export function useEarlyLink(signedOut: boolean): void {
  const router = useRouter()
  const { status } = useProductRuntime().routeState
  const leaving = useLeavingGuardedScreen()
  const covered = useAppCovered()

  useEffect(() => {
    setNavigatorMounted(true)
    const latest = Linking.getLinkingURL()
    if (wasMissedAtStart(latest)) setEarlyLink(earlyPath(latest))
    return () => setNavigatorMounted(false)
  }, [])

  useEffect(() => {
    setSignedOut(signedOut)
    return () => setSignedOut(false)
  }, [signedOut])

  useEffect(() => {
    if (leaving || (status !== 'signed-out' && status !== 'authenticated')) return
    const link = takeEarlyLink()
    if (link) router.navigate(link as Href)
  }, [leaving, router, status])

  useEffect(() => {
    if (status === 'signed-out' || status === 'mfa-required' || status === 'sign-out-failed') {
      takeHeldLink()
      return
    }
    if (covered || leaving || status !== 'authenticated') return
    const link = takeHeldLink()
    if (link) router.navigate(link as Href)
  }, [covered, leaving, router, status])
}
