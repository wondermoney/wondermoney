import { type Href, usePathname, useRouter } from 'expo-router'
import { type ReactNode, useEffect, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { HouseholdJoinGuide } from '@/features/household/household-join-guide'
import { useFirstScreenReady } from '@/features/root/first-screen'

import { isOnboardingBankConnectPath } from './onboarding-bank-connect'
import { useOnboardingGate } from './onboarding-gate.hook'

/**
 * Wrapper that runs inside the (app) authenticated layout. While the
 * bootstrap is loading it lets children render and load, under the launch cover
 * (`features/root/first-screen.ts`), which comes off by itself when the answer is
 * slow or fails (the gate never blocks legal/support/data-export/deletion routes
 * that live under More). Once the
 * bootstrap is loaded and the user is required but not complete, the
 * underlying hook navigates to `/onboarding`.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const { runtime, joinScope, setJoinScope } = useProductRuntime()
  const router = useRouter()
  const pathname = usePathname()
  // Let the selected page open before first run. Moving on resumes the normal gate.
  const [destination, setDestination] = useState<string>()
  useEffect(() => {
    if (destination && pathname === destination && joinScope) setJoinScope(undefined)
  }, [destination, joinScope, pathname, setJoinScope])
  if (destination && !joinScope && pathname !== destination) setDestination(undefined)
  const deferred = !!joinScope || !!destination
  const gate = useOnboardingGate(deferred)
  // Someone on their way to onboarding is not there yet: its own screen says when it is ready.
  const leaving = gate.required && !gate.completed && !isOnboardingBankConnectPath(pathname)
  useFirstScreenReady(!!runtime && (deferred || (gate.settled && !leaving)))
  return (
    <>
      {children}
      {runtime && joinScope && !destination ? (
        <HouseholdJoinGuide
          key={joinScope}
          runtime={runtime}
          scope={joinScope}
          onDismiss={() => setJoinScope(undefined)}
          onFollow={(path) => {
            setDestination(path)
            router.replace(path as Href)
          }}
        />
      ) : null}
    </>
  )
}
