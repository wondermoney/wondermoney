import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { expoPushDevice } from '@/lib/push/push-device'
import { securePushTokenStore } from '@/lib/push/push-token-store'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { pushPreferencesEndpoint, sendTestPushEndpoint, type PushCategory, type PushPreferencesDto } from './push-contract'
import { disablePushCategory, enablePushCategory, type EnablePushOutcome, type PushDeps } from './push-registration'
import { pushPreferencesKey } from './query-keys'

/** The push switches, read only when the server has push on. */
export function usePushPreferences(enabled: boolean) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Push preferences require an authenticated runtime')
  return useGuardedQuery(useQuery({
    enabled,
    queryKey: pushPreferencesKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(pushPreferencesEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}

export type PushToggleResult = EnablePushOutcome | { status: 'disabled'; preferences: PushPreferencesDto }

export function useTogglePushCategory(deps: Omit<PushDeps, 'api'> = { device: expoPushDevice, store: securePushTokenStore }) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('Push preferences require an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ category, next }: { category: PushCategory; next: boolean }): Promise<PushToggleResult> => {
      const api = runtime.apiClient
      if (!next) return { status: 'disabled', preferences: await disablePushCategory({ api, device: deps.device }, category) }
      return enablePushCategory({ ...deps, api }, category)
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
    onSuccess: (result, variables) => {
      if (result.status === 'enabled' || result.status === 'disabled') {
        queryClient.setQueryData(pushPreferencesKey(runtime.epochId), result.preferences)
        captureAnalyticsEvent('push_category_toggled', {
          category: variables.category,
          enabled: result.status === 'enabled',
        })
      }
    },
  })
}

export function useSendTestPush() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('Push preferences require an authenticated runtime')
  return useMutation({
    retry: false,
    networkMode: 'always',
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
    mutationFn: () => runtime.apiClient.write(sendTestPushEndpoint, { commit: () => undefined }),
  })
}
