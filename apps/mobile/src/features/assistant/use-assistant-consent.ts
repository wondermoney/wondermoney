import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useAiHiddenPreferenceState } from '@/features/preferences/use-ai-hidden'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature } from '@/lib/server/use-instance'

import { assistantConsentEndpoint, updateAssistantConsentEndpoint, type AssistantConsentDto } from './assistant-contract'

export const assistantConsentKey = (epochId: number) => ['assistant-consent', epochId] as const

/**
 * Whether a request failed on the way to the server. `auth-session` is one of them: the session is
 * checked before each request, and that check got no answer (one that has ended signs out instead).
 */
export function isConnectionFailure(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'network' || error.code === 'auth-session')
}

/** Whether to offer the assistant: the server has one, and the person is known not to have hidden AI. */
export function useAssistantAvailable(): boolean {
  const offered = useConfirmedFeature((features) => features.ai.assistant)
  const preference = useAiHiddenPreferenceState()
  return offered && preference.known && !preference.hidden
}

export function useAssistantConsent({ enabled = true }: { enabled?: boolean } = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('The assistant requires an authenticated runtime')
  const queryClient = useQueryClient()
  const key = assistantConsentKey(runtime.epochId)
  const query = useQuery({
    enabled,
    queryKey: key,
    queryFn: () => runtime.apiClient.read(assistantConsentEndpoint),
    retry: false,
  })
  const mutation = useMutation({
    retry: false,
    mutationFn: (assistantEnabled: boolean) => runtime.apiClient.write(updateAssistantConsentEndpoint, {
      body: { assistantEnabled },
      commit: (saved) => { queryClient.setQueryData<AssistantConsentDto>(key, saved) },
    }),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
  // Offline, the read waits for a connection instead of failing.
  const waiting = query.fetchStatus === 'paused'
  let loadFailure: 'general' | 'network' | null = null
  if (!query.data && (query.isError || waiting)) loadFailure = waiting || isConnectionFailure(query.error) ? 'network' : 'general'
  return {
    enabled: query.data?.consent.assistantEnabled,
    loadFailure,
    refetch: query.refetch,
    isSaving: mutation.isPending,
    saveError: mutation.error,
    setEnabled: mutation.mutate,
  }
}
