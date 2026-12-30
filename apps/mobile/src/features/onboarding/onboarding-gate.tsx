import { type Href, usePathname, useRouter } from 'expo-router'
import { type ReactNode, useEffect, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { HouseholdJoinGuide } from '@/features/household/household-join-guide'

import { useOnboardingGate } from './onboarding-gate.hook'

/**
 * Wrapper that runs inside the (app) authenticated layout. While the
 * bootstrap is loading or in a transitional error state it lets children
 * render so the existing (app) tabs stay interactive (the gate never blocks
 * legal/support/data-export/deletion routes that live under More). Once the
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
  useOnboardingGate(!!joinScope || !!destination)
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
