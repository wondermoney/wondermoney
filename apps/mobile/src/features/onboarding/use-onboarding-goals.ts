import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  normalizeOnboardingGoals,
  type OnboardingGoal,
  onboardingGoalsToUpload,
} from '@wondermoney/shared/onboarding-goals'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import {
  preferencesEndpoint,
  updatePreferencesEndpoint,
  type UserPreferencesDto,
} from '@/features/preferences/preview-features-contract'
import { serviceAnalyticsEndpoint } from '@/features/preferences/service-analytics-contract'
import { serviceAnalyticsQueryKey } from '@/features/preferences/use-service-analytics'
import { userPreferencesQueryKey } from '@/features/preferences/use-user-preferences'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { claimStoredGoals, clearStoredGoals, readStoredGoals } from './goal-options'

type Runtime = NonNullable<ReturnType<typeof useProductRuntime>['runtime']>

/**
 * Whether the account already holds these goals, as the goals step showed them: a goal a newer
 * build stored is not shown here, so leaving the shown goals unchanged is not a change.
 */
function sameGoals(held: readonly string[] | undefined, goals: readonly OnboardingGoal[]): boolean {
  if (held === undefined) return false
  const shown = normalizeOnboardingGoals(held)
  return shown.length === goals.length && shown.every((goal, index) => goal === goals[index])
}

/**
 * Saves the person's onboarding goals on their account (`onboardingGoals` in the preferences
 * document, shared with web), records `onboarding_goals_selected` (which also sets the
 * `onboarding_goals` person property, `lib/telemetry/analytics.ts`), and forgets the phone's copy.
 * Nothing is saved or sent without a goal this build knows, or when the account already holds
 * exactly these goals (Back, then Continue again; the upload below and Continue both). Resolves to
 * whether they were saved; a write the session no longer owns rejects, and records nothing.
 */
export async function saveOnboardingGoals(
  runtime: Runtime,
  queryClient: Pick<QueryClient, 'getQueryData' | 'setQueryData'>,
  goals: readonly string[],
): Promise<boolean> {
  const known = normalizeOnboardingGoals(goals)
  if (known.length === 0) return false
  const key = userPreferencesQueryKey(runtime.epochId)
  if (sameGoals(queryClient.getQueryData<UserPreferencesDto>(key)?.onboardingGoals, known)) {
    await clearStoredGoals()
    return false
  }
  await runtime.apiClient.write(updatePreferencesEndpoint, {
    body: { onboardingGoals: known },
    commit: (state: UserPreferencesDto) => {
      queryClient.setQueryData(key, state)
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
    void saveOnboardingGoals(runtime, queryClient, goals).catch(() => undefined)
  }, [queryClient, runtime])
}

/** The signed-in person's preferences document: the cache entry `useUserPreferences` reads too. */
function preferencesQuery(runtime: Runtime | null, signedIn: boolean) {
  return {
    enabled: signedIn,
    queryKey: userPreferencesQueryKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('User preferences require an authenticated runtime')
      return runtime.apiClient.read(preferencesEndpoint)
    },
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }
}

/**
 * The goals the signed-in account holds (`onboardingGoals`, possibly chosen on another device or
 * an earlier pass through onboarding), for the goals step to start from; undefined until the
 * account answers, or while signed out.
 */
export function useAccountOnboardingGoals(): readonly string[] | undefined {
  const { routeState, runtime } = useProductRuntime()
  const signedIn = routeState.status === 'authenticated' && runtime !== null
  const { data } = useQuery(preferencesQuery(runtime, signedIn))
  return signedIn ? data?.onboardingGoals : undefined
}

const NO_GOALS: readonly OnboardingGoal[] = []

/**
 * The signed-out intro's answer kept on the phone, when the signed-in person may see it (nobody
 * has claimed it, or they did), for the goals step to fall back on; none otherwise.
 */
export function useIntroOnboardingGoals(enabled = true): readonly OnboardingGoal[] | undefined {
  const { routeState, runtime } = useProductRuntime()
  const principalId = enabled && routeState.status === 'authenticated' && runtime ? runtime.principalId : null
  const [read, setRead] = useState<{ principalId: string; goals: OnboardingGoal[] } | null>(null)
  useEffect(() => {
    if (!principalId) return
    let current = true
    void readStoredGoals(principalId).then((goals) => { if (current) setRead({ principalId, goals }) })
    return () => { current = false }
  }, [principalId])
  if (!principalId) return NO_GOALS
  return read?.principalId === principalId ? read.goals : undefined
}

/**
 * The signed-out intro asks for the goals before the account exists, so they wait on the phone
 * (`wondermoney.onboarding.goals`, written only by the intro). The first signed-in session claims
 * them at once, tagging them with the person's id (`claimStoredGoals`), so they can only ever reach
 * that person's account, even if the session then ends unseen (it expires while the app is closed);
 * another person signing in forgets them. Once the account answers that it holds none, the
 * person's goals are uploaded, once per session; an account that already holds goals keeps them,
 * and the phone's copy is forgotten either way. The upload
 * waits for the account's analytics answer, so the person is identified before the goals are
 * recorded. Not for the shared demo account, which cannot change its settings.
 *
 * Signing out forgets the phone's copy too: an answer that was never uploaded belongs to the
 * person who gave it, never to whoever signs in next. Skipping setup leaves it to this upload, so a
 * Skip pressed before the account answered does not lose it.
 *
 * Mounted once, above the route guards (`RootRouter`), since onboarding is outside `(app)`.
 */
export function useOnboardingGoalsUpload(): void {
  const { routeState, runtime } = useProductRuntime()
  const signedIn = routeState.status === 'authenticated' && runtime !== null
  const demo = useProfileDemoFlag()
  const queryClient = useQueryClient()
  const attemptedEpoch = useRef<number | null>(null)
  const claimedEpoch = useRef<number | null>(null)
  const previousStatus = useRef(routeState.status)

  useEffect(() => {
    const before = previousStatus.current
    previousStatus.current = routeState.status
    if (routeState.status === 'signed-out' && before !== 'signed-out') void clearStoredGoals()
  }, [routeState.status])

  // Claimed as soon as the session is known to be the person's own, before any upload can fail.
  useEffect(() => {
    if (!signedIn || !runtime || demo !== false || claimedEpoch.current === runtime.epochId) return
    claimedEpoch.current = runtime.epochId
    void claimStoredGoals(runtime.principalId).catch(() => undefined)
  }, [demo, runtime, signedIn])

  const { data } = useQuery(preferencesQuery(runtime, signedIn))
  // The answer `useTelemetryPreferences` identifies the person with; settled either way.
  const { isFetched: analyticsAnswered } = useQuery({
    enabled: signedIn,
    queryKey: serviceAnalyticsQueryKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('Service analytics require an authenticated runtime')
      return runtime.apiClient.read(serviceAnalyticsEndpoint)
    },
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (!signedIn || !runtime || !data || !analyticsAnswered || demo !== false) return
    if (attemptedEpoch.current === runtime.epochId) return
    attemptedEpoch.current = runtime.epochId
    const serverGoals = data.onboardingGoals
    void (async () => {
      const goals = onboardingGoalsToUpload(serverGoals, await claimStoredGoals(runtime.principalId))
      if (goals) await saveOnboardingGoals(runtime, queryClient, goals)
      else if (serverGoals.length > 0) await clearStoredGoals()
    })().catch(() => undefined)
  }, [analyticsAnswered, data, demo, queryClient, runtime, signedIn])
}
