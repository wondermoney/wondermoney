import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import {
  readTelemetryPreferences,
  saveTelemetryPreferences,
  type TelemetryPreferences,
  useDeviceTelemetryPreferences,
} from '@/lib/telemetry/telemetry-preference'

import { serviceAnalyticsEndpoint, type ServiceAnalyticsDto, updateServiceAnalyticsEndpoint } from './service-analytics-contract'

export const serviceAnalyticsQueryKey = (epochId: number) => ['service-analytics', epochId] as const

type Change = Readonly<{ enabled?: boolean; crashReportsEnabled?: boolean }>

const deviceChange = (change: Change): Partial<TelemetryPreferences> => ({
  ...(change.enabled === undefined ? {} : { analytics: change.enabled }),
  ...(change.crashReportsEnabled === undefined ? {} : { crashReports: change.crashReportsEnabled }),
})

/**
 * The signed-in person's analytics and crash report switches, for Settings › Privacy. Both are
 * saved on the account; the device's copy changes at once on a toggle, so the app stops or starts
 * sending straight away (`use-telemetry-preferences.ts` applies it), and goes back if the save
 * fails. Until the account's choice is read, the switches show the device's copy and cannot be
 * changed. A server that keeps no crash report choice (an older one) leaves that switch to the
 * device alone. The PUT returns the authoritative state.
 */
export function useServiceAnalytics() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Service analytics require an authenticated runtime')
  const queryClient = useQueryClient()
  const device = useDeviceTelemetryPreferences()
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
      const previousDevice = readTelemetryPreferences()
      if (previous) queryClient.setQueryData(queryKey, { ...previous, ...change })
      saveTelemetryPreferences(deviceChange(change))
      return { previous, previousDevice }
    },
    onError: (_error, _change, context) => {
      if (!context) return
      if (context.previous) queryClient.setQueryData(queryKey, context.previous)
      saveTelemetryPreferences(context.previousDevice)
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
    analyticsEnabled: data?.enabled ?? device.analytics,
    crashReportsEnabled: data?.crashReportsEnabled ?? device.crashReports,
    isSaving: mutation.isPending,
    saveError: mutation.isError,
    setAnalyticsEnabled: (next: boolean) => mutation.mutate({ enabled: next }),
    setCrashReportsEnabled: (next: boolean) => {
      if (serverKeepsCrashReports) mutation.mutate({ crashReportsEnabled: next })
      else saveTelemetryPreferences({ crashReports: next })
    },
  }
}
