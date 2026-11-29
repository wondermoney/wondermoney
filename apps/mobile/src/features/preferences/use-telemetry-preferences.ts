import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useAppSession } from '@/components/providers/app-session-context'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { setAnalyticsEnabled, setAnalyticsIdentity } from '@/lib/telemetry/analytics'
import { setErrorReportingEnabled } from '@/lib/telemetry/error-reporting'
import {
  saveTelemetryPreferences,
  setTelemetryUnsaved,
  type TelemetrySwitch,
  useDeviceTelemetryPreferences,
} from '@/lib/telemetry/telemetry-preference'

import { serviceAnalyticsEndpoint, type ServiceAnalyticsDto, updateServiceAnalyticsEndpoint } from './service-analytics-contract'
import { serviceAnalyticsQueryKey } from './use-service-analytics'

/**
 * Applies the person's analytics and crash report switches (Settings › Privacy) to the app's
 * PostHog and Sentry boundaries, both on until turned off.
 *
 * Signed out, the device's switches apply (`lib/telemetry/telemetry-preference.ts`), on when none
 * was stored. Signed in, the account's (`GET /v1/user/me/service-analytics`) win once the server
 * answers and are copied to the device, so the next launch, and the screens after signing out,
 * keep them; until then the device's last copy applies, and with none (a new device) both wait for
 * the account, so a switch turned off elsewhere is never ignored here. The server is asked again
 * each time the app becomes active, so a switch changed on another device applies without a
 * relaunch.
 *
 * Two exceptions to the account winning: the shared demo account, whose switches are the
 * device's own (it may not change its settings on the server), and a switch turned off here whose
 * save failed, which stays off and is saved again, once per launch, when the account answers.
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
  const { session } = useAppSession()
  const signedIn = routeState.status === 'authenticated' && runtime !== null
  const device = useDeviceTelemetryPreferences()
  const demo = useProfileDemoFlag()
  const queryClient = useQueryClient()
  const retried = useRef(false)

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
  // The demo's switches are the device's; until the profile says whether this is the demo, the
  // account's choice is not applied yet.
  const account = signedIn && demo === false ? data : undefined
  const fromAccount = (which: TelemetrySwitch, value: boolean | undefined) =>
    device.unsaved.includes(which) ? undefined : value

  // The account's choice, once known, becomes the device's; a failed "off" is saved again.
  useEffect(() => {
    if (!account) return
    const analytics = fromAccount('analytics', account.enabled)
    const crashReports = fromAccount('crashReports', account.crashReportsEnabled)
    saveTelemetryPreferences({
      ...(analytics === undefined ? {} : { analytics }),
      ...(crashReports === undefined ? {} : { crashReports }),
    })
    if (retried.current || device.unsaved.length === 0 || !runtime) return
    retried.current = true
    for (const which of device.unsaved) {
      const saved = which === 'analytics' ? account.enabled : account.crashReportsEnabled
      if (saved === false) {
        setTelemetryUnsaved(which, false)
        continue
      }
      void runtime.apiClient.write(updateServiceAnalyticsEndpoint, {
        body: which === 'analytics' ? { enabled: false } : { crashReportsEnabled: false },
        commit: (state: ServiceAnalyticsDto) => {
          queryClient.setQueryData(serviceAnalyticsQueryKey(runtime.epochId), state)
          setTelemetryUnsaved(which, false)
        },
      }).catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the account's answer
  }, [account])

  // Someone signed in, other than the demo, with no choice on this device: wait for the account.
  const waitsForAccount = session !== null && demo !== true
  const resolve = (which: TelemetrySwitch, accountValue: boolean | undefined): boolean => {
    const value = fromAccount(which, accountValue)
    if (value !== undefined) return value
    // Stored here, or the account answered without this switch (an older server): the device's.
    if (device.stored[which] || account !== undefined) return device[which]
    return !waitsForAccount
  }
  const analytics = resolve('analytics', account?.enabled)
  const crashReports = resolve('crashReports', account?.crashReportsEnabled)
  const distinctId = analytics ? account?.distinctId ?? null : null

  useEffect(() => {
    setAnalyticsEnabled(analytics)
    setAnalyticsIdentity(distinctId)
  }, [analytics, distinctId])

  useEffect(() => {
    setErrorReportingEnabled(crashReports)
  }, [crashReports])
}
