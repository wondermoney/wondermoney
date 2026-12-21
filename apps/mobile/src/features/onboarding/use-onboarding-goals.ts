import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  normalizeOnboardingGoals,
  type OnboardingGoal,
  onboardingGoalsToUpload,
} from '@wondermoney/shared/onboarding-goals'
import { useCallback, useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import {
  preferencesEndpoint,
  updatePreferencesEndpoint,
  type UserPreferencesDto,
} from '@/features/preferences/preview-features-contract'
import { userPreferencesQueryKey } from '@/features/preferences/use-user-preferences'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { clearStoredGoals, readStoredGoals } from './goal-options'

type Runtime = NonNullable<ReturnType<typeof useProductRuntime>['runtime']>

/**
 * Saves the person's onboarding goals on their account (`onboardingGoals` in the preferences
 * document, shared with web), records `onboarding_goals_selected` (which also sets the
 * `onboarding_goals` person property, `lib/telemetry/analytics.ts`), and forgets the phone's copy.
 * Nothing is saved or sent without a goal this build knows. Resolves to whether they were saved;
 * a write the session no longer owns rejects, and records nothing.
 */
export async function saveOnboardingGoals(
  runtime: Runtime,
  queryClient: Pick<QueryClient, 'setQueryData'>,
  goals: readonly string[],
): Promise<boolean> {
  const known = normalizeOnboardingGoals(goals)
  if (known.length === 0) return false
  await runtime.apiClient.write(updatePreferencesEndpoint, {
    body: { onboardingGoals: known },
    commit: (state: UserPreferencesDto) => {
      queryClient.setQueryData(userPreferencesQueryKey(runtime.epochId), state)
    },
  })
  captureAnalyticsEvent('onboarding_goals_selected', { goals: known })
  await clearStoredGoals()
  return true
}

/** For the signed-in goals step: saves the chosen goals without holding up the next step. */
export function useSaveOnboardingGoals(): (goals: readonly OnboardingGoal[]) => void {
  const { runtime } = useProductRuntime()
  const queryClient = useQueryClient()
  return useCallback((goals) => {
    if (!runtime) return
    // A failed save keeps the phone's copy, which the upload below sends later.
    void saveOnboardingGoals(runtime, queryClient, goals).catch(() => undefined)
  }, [queryClient, runtime])
}

/**
 * The signed-out intro asks for the goals before the account exists, so they wait on the phone.
 * Once someone is signed in and the account answers that it holds none, the phone's goals are
 * uploaded, once per session; an account that already holds goals keeps them, and the phone's
 * copy is forgotten either way. Not for the shared demo account, which cannot change its settings.
 *
 * Mounted once, above the route guards (`RootRouter`), since onboarding is outside `(app)`.
 */
export function useOnboardingGoalsUpload(): void {
  const { routeState, runtime } = useProductRuntime()
  const signedIn = routeState.status === 'authenticated' && runtime !== null
  const demo = useProfileDemoFlag()
  const queryClient = useQueryClient()
  const attemptedEpoch = useRef<number | null>(null)

  const { data } = useQuery({
    enabled: signedIn,
    queryKey: userPreferencesQueryKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('User preferences require an authenticated runtime')
      return runtime.apiClient.read(preferencesEndpoint)
    },
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (!signedIn || !runtime || !data || demo !== false) return
    if (attemptedEpoch.current === runtime.epochId) return
    attemptedEpoch.current = runtime.epochId
    const serverGoals = data.onboardingGoals
    void (async () => {
      const goals = onboardingGoalsToUpload(serverGoals, await readStoredGoals())
      if (goals) await saveOnboardingGoals(runtime, queryClient, goals)
      else if (serverGoals.length > 0) await clearStoredGoals()
    })().catch(() => undefined)
  }, [data, demo, queryClient, runtime, signedIn])
}
