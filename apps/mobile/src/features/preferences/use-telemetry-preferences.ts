import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { setAnalyticsEnabled, setAnalyticsIdentity } from '@/lib/telemetry/analytics'
import { setErrorReportingEnabled } from '@/lib/telemetry/error-reporting'
import { saveTelemetryPreferences, useDeviceTelemetryPreferences } from '@/lib/telemetry/telemetry-preference'

import { serviceAnalyticsEndpoint } from './service-analytics-contract'
import { serviceAnalyticsQueryKey } from './use-service-analytics'

/**
 * Applies the person's analytics and crash report switches (Settings › Privacy) to the app's
 * PostHog and Sentry boundaries, both on until turned off.
 *
 * Signed out, the device's switches apply (`lib/telemetry/telemetry-preference.ts`). Signed in,
 * the account's (`GET /v1/user/me/service-analytics`) win once the server answers and are copied
 * to the device, so the next launch, and the screens after signing out, keep them; until then the
 * device's last copy applies. The server is asked again each time the app becomes active, so a
 * switch changed on another device applies without a relaunch.
 *
 * Who the events belong to: with analytics on, the signed-in person's account distinct id as the
 * server gives it, so onboarding, the bank key setup and every screen view join their signup and
 * activation events as one person; anonymous when signed out, for the demo account and until the
 * server has answered. With analytics off, nothing is sent at all.
 *
 * Mounted once, above the route guards (`RootRouter`).
 */
export function useTelemetryPreferences(): void {
  const { routeState, runtime } = useProductRuntime()
  const signedIn = routeState.status === 'authenticated' && runtime !== null
  const device = useDeviceTelemetryPreferences()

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
    // `app-providers.tsx`), so a switch changed on another device applies without a relaunch.
    refetchOnWindowFocus: 'always',
  })
  const account = signedIn ? data : undefined

  // The account's choice, once known, becomes the device's.
  useEffect(() => {
    if (!account) return
    saveTelemetryPreferences({
      analytics: account.enabled,
      ...(account.crashReportsEnabled === undefined ? {} : { crashReports: account.crashReportsEnabled }),
    })
  }, [account])

  const analytics = account?.enabled ?? device.analytics
  const crashReports = account?.crashReportsEnabled ?? device.crashReports
  const distinctId = analytics ? account?.distinctId ?? null : null

  useEffect(() => {
    setAnalyticsEnabled(analytics)
    setAnalyticsIdentity(distinctId)
  }, [analytics, distinctId])

  useEffect(() => {
    setErrorReportingEnabled(crashReports)
  }, [crashReports])
}
