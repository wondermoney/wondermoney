import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import {
  saveTelemetryPreferences,
  setTelemetryUnsaved,
  type TelemetryPreferences,
  type TelemetrySwitch,
  useDeviceTelemetryPreferences,
} from '@/lib/telemetry/telemetry-preference'

import { serviceAnalyticsEndpoint, type ServiceAnalyticsDto, updateServiceAnalyticsEndpoint } from './service-analytics-contract'

export const serviceAnalyticsQueryKey = (epochId: number) => ['service-analytics', epochId] as const

type Change = Readonly<{ enabled?: boolean; crashReportsEnabled?: boolean }>

const deviceChange = (change: Change): Partial<TelemetryPreferences> => ({
  ...(change.enabled === undefined ? {} : { analytics: change.enabled }),
  ...(change.crashReportsEnabled === undefined ? {} : { crashReports: change.crashReportsEnabled }),
})

const switchesIn = (change: Change): TelemetrySwitch[] => [
  ...(change.enabled === undefined ? [] : ['analytics' as const]),
  ...(change.crashReportsEnabled === undefined ? [] : ['crashReports' as const]),
]

/**
 * The signed-in person's analytics and crash report switches, for Settings › Privacy. Both are
 * saved on the account; the device's copy changes at once on a toggle, so the app stops or starts
 * sending straight away (`use-telemetry-preferences.ts` applies it). A save of "off" that fails
 * (offline, a server error) keeps it off on the device, marked unsaved so the account's "on" does
 * not undo it, and shows the error; a failed "on" goes back to off. The switches show the account's
 * choice (the device's for an unsaved "off"), and cannot be changed until it is read. The
 * shared demo account cannot change its settings on the server, so its switches are the device's
 * alone, as is the crash report switch on a server that keeps no such choice (an older one). The
 * PUT returns the authoritative state.
 */
export function useServiceAnalytics() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Service analytics require an authenticated runtime')
  const queryClient = useQueryClient()
  const device = useDeviceTelemetryPreferences()
  const demo = useProfileDemoFlag() === true
  const queryKey = serviceAnalyticsQueryKey(runtime.epochId)

  const query = useQuery({
    queryKey,
    queryFn: () => runtime.apiClient.read(serviceAnalyticsEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (change: Change) => runtime.apiClient.write(updateServiceAnalyticsEndpoint, {
      body: change,
      commit: (state: ServiceAnalyticsDto) => {
        queryClient.setQueryData(queryKey, state)
      },
    }),
    onMutate: (change: Change) => {
      const previous = queryClient.getQueryData<ServiceAnalyticsDto>(queryKey)
      if (previous) queryClient.setQueryData(queryKey, { ...previous, ...change })
      saveTelemetryPreferences(deviceChange(change))
      for (const which of switchesIn(change)) {
        if (!(which === 'analytics' ? change.enabled : change.crashReportsEnabled)) setTelemetryUnsaved(which, true)
      }
      return { previous }
    },
    onSuccess: (_state, change) => {
      for (const which of switchesIn(change)) setTelemetryUnsaved(which, false)
    },
    onError: (_error, change, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous)
      // What was turned off stays off; a failed "on" goes back to off.
      if (change.enabled === true) saveTelemetryPreferences({ analytics: false })
      if (change.crashReportsEnabled === true) saveTelemetryPreferences({ crashReports: false })
    },
  })

  const data = query.data
  const serverKeepsCrashReports = data?.crashReportsEnabled !== undefined

  return {
    /** Whether the account's choice has been read, so the switches can be changed. */
    loaded: data !== undefined,
    loadError: query.isError,
    /** Whether this server records service events. */
    available: data?.available ?? false,
    analyticsEnabled: demo || device.unsaved.includes('analytics') || data === undefined ? device.analytics : data.enabled,
    crashReportsEnabled: demo || device.unsaved.includes('crashReports') || data?.crashReportsEnabled === undefined
      ? device.crashReports
      : data.crashReportsEnabled,
    isSaving: mutation.isPending,
    saveError: mutation.isError,
    setAnalyticsEnabled: (next: boolean) => {
      if (demo) saveTelemetryPreferences({ analytics: next })
      else mutation.mutate({ enabled: next })
    },
    setCrashReportsEnabled: (next: boolean) => {
      if (serverKeepsCrashReports && !demo) mutation.mutate({ crashReportsEnabled: next })
      else saveTelemetryPreferences({ crashReports: next })
    },
  }
}
