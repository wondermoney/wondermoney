import { useSegments } from 'expo-router'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

const SIGNED_OUT = ['welcome', 'sign-in', 'connect-server', 'sign-up', 'forgot-password', 'reset-password']
const SIGNED_IN = ['(app)', 'onboarding']

/**
 * True while the root guards (`RootRouter`) are about to redirect away from the current screen: a
 * start on Home for someone signed out, or on sign-in for someone signed in. A link followed
 * before that redirect would lose to it, so the link hooks wait for it.
 */
export function useLeavingGuardedScreen(): boolean {
  const screen: string | undefined = useSegments()[0]
  const { status } = useProductRuntime().routeState
  if (screen === undefined) return false
  // The two-factor and stopped sign-out screen: nothing opens over it, and once it is done with,
  // the guards send it on to Home or the signed-out screens.
  if (screen === 'access') return true
  if (status === 'signed-out') return SIGNED_IN.includes(screen)
  if (status === 'authenticated') return SIGNED_OUT.includes(screen)
  return false
}
