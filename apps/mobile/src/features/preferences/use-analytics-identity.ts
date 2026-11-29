import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { setAnalyticsIdentity } from '@/lib/telemetry/analytics'

import { serviceAnalyticsEndpoint } from './service-analytics-contract'
import { serviceAnalyticsQueryKey } from './use-service-analytics'

/**
 * Who the app's analytics events belong to (`lib/telemetry/analytics.ts`): while a person is
 * signed in, their account's distinct id as the server gives it (`GET /v1/user/me/service-analytics`),
 * so onboarding, the bank key setup and every screen view join their signup and activation events
 * as one person; anonymous when signed out, after an objection to service analytics, for the demo
 * account, and until the server has answered; asked again each time the app becomes active.
 * Mounted once, above the route guards (`RootRouter`).
 */
export function useAnalyticsIdentity(): void {
  const { routeState, runtime } = useProductRuntime()
  const signedIn = routeState.status === 'authenticated' && runtime !== null

  const { data } = useQuery({
    enabled: signedIn,
    queryKey: serviceAnalyticsQueryKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('Service analytics require an authenticated runtime')
      return runtime.apiClient.read(serviceAnalyticsEndpoint)
    },
    retry: false,
    refetchOnReconnect: false,
    // Every time the app becomes active (React Query's focus manager follows AppState,
    // `app-providers.tsx`), so an objection made on another device applies without a relaunch.
    refetchOnWindowFocus: 'always',
  })
  const distinctId = signedIn ? data?.distinctId ?? null : null

  useEffect(() => {
    setAnalyticsIdentity(distinctId)
  }, [distinctId])
}
