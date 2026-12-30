import { skipToken, useQuery } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router'

import { useOptionalProductRuntime } from '@/components/providers/product-runtime-provider'
import { serviceAnalyticsQueryKey } from '@/features/preferences/use-service-analytics'
import type { ServiceAnalyticsDto } from '@/features/preferences/service-analytics-contract'

import { isAnalyticsInstalled } from './analytics'
import { useDeviceTelemetryPreferences } from './telemetry-preference'

/** Observe the current session's existing consent answer, without another request. */
export function useInspectionScope() {
  const focused = useIsFocused()
  const session = useOptionalProductRuntime()
  const epoch = session?.runtime?.epochId
  const device = useDeviceTelemetryPreferences()
  const service = useQuery<ServiceAnalyticsDto>({
    queryKey: serviceAnalyticsQueryKey(epoch ?? -1),
    queryFn: skipToken,
  })
  // The server withholds distinctId for the demo, objections and unconfigured instances.
  const allowed = epoch !== undefined && session?.routeState.status === 'authenticated' && !session.joinScope
    && device.analytics && isAnalyticsInstalled() && service.isSuccess
    && service.data.available && service.data.enabled && service.data.distinctId
  return { focused, scope: allowed ? epoch : null }
}
