import { type Href, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useBankLinkCredential } from '@/features/banking/use-bank-link-credential'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { wasIntroCompleted } from '@/lib/auth/first-run-intro'

import { useFirstScreenReady } from '@/features/root/first-screen'
import { useConfirmedFeature } from '@/lib/server/use-instance'

import { creationPaths, simplefinPath } from './first-action'
import { parseAccountOrigin } from './onboarding-account-origin'
import { onboardingBankConnectHref } from './onboarding-bank-connect'
import { keepOnboardingProgress, type OnboardingProgress, readOnboardingProgress } from './onboarding-progress'
import { OnboardingScreen } from './onboarding-screen'
import { classifyCompleteOnboardingFailure, useCompleteOnboarding } from './use-complete-onboarding'
import { useHasWritableAccount } from './use-has-writable-account'
import { useAccountOnboardingGoals, useIntroOnboardingGoals, useSaveOnboardingGoals } from './use-onboarding-goals'
import { useOnboardingBootstrap } from './use-onboarding-bootstrap'
import { mapOnboardingState, type OnboardingJourneyView } from './onboarding-view-model'

type Outcome = 'idle' | 'skip' | 'connect-bank'

const IMPORT_PATH = '/accounts/transactions/import' as Href

export function OnboardingRoute() {
  const { runtime } = useProductRuntime()
  // The navigator can keep this route mounted while the authenticated runtime is gone.
  if (!runtime) return null
  return <AuthenticatedOnboarding principalId={runtime.principalId} />
}

function AuthenticatedOnboarding({ principalId }: { principalId: string }) {
  const router = useRouter()
  const focused = useIsFocused()
  // Back from the manual-account screen returns to the view it was opened from.
  const params = useLocalSearchParams<{ resume?: string }>()
  const resumeAt = parseAccountOrigin(params.resume)
  const enableBanking = useConfirmedFeature((features) => features.bankSyncProviders?.includes('enable_banking') ?? features.bankSync)
  const simplefin = useConfirmedFeature((features) => features.bankSyncProviders?.includes('simplefin'))
  // A statement upload needs the server's file storage.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  // With an account to write to already, the import opens on it instead of creating one.
  const hasWritableAccount = useHasWritableAccount()
  const bootstrap = useOnboardingBootstrap()
  const completion = useCompleteOnboarding()
  const saveGoals = useSaveOnboardingGoals()
  const accountGoals = useAccountOnboardingGoals()
  const introGoals = useIntroOnboardingGoals()
  const [outcome, setOutcome] = useState<Outcome>('idle')
  // The hosted journey covered welcome and goals before registration (app/welcome.tsx).
  const [afterIntro] = useState(wasIntroCompleted)
  // Read once: afterwards the screen is ahead of it.
  const [progress] = useState(() => readOnboardingProgress(principalId))
  const keepProgress = useCallback((next: OnboardingProgress) => {
    keepOnboardingProgress(principalId, next)
  }, [principalId])
  const hasLeft = useRef(false)
  // An explicit choice goes straight to its destination. A stale journey uses Back or Home.
  const leaveTo = useRef<Href | null>(null)

  const state = resolveViewState(bootstrap)
  // `access` hands over to the MFA/sign-in gate and `cancelled` is the user's
  // own doing; everything else is a failure the screen must say out loud,
  // or "Skip setup" looks like it did nothing.
  const failure = completion.error ? classifyCompleteOnboardingFailure(completion.error) : null
  const completionFailure = failure === 'access' || failure === 'cancelled' ? null : failure

  // If the user is no longer required (legacy / re-fetched completed), leave
  // the journey and go back to the app. This keeps the route idempotent
  // across re-entry and after a stale completion.
  const shouldLeave = state.status === 'loaded' && (!state.view.required || state.view.completed)

  // In an effect, not in the render body. `router.back()` and
  // `router.replace()` write to the router store, so calling them while this
  // component renders schedules a state update on another component mid-render
  // and React throws every time the route is entered by a user who does not
  // need it. The ref makes it fire once rather than on every render that still
  // satisfies the condition, matching `useOnboardingGate`'s `lastAction` guard.
  //
  // Only the journey on screen leaves. A second journey under it (or the manual-account screen
  // on top) sees the same completed state in the same render; when every mounted copy called
  // `router.back()` at once, the stack lost the screen it was going back to and the person was
  // left on this route's empty render, a blank screen. A copy underneath leaves when it is
  // uncovered, if ever.
  useEffect(() => {
    if (!shouldLeave || !focused || hasLeft.current) return
    hasLeft.current = true
    if (leaveTo.current) router.replace(leaveTo.current)
    else if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [focused, router, shouldLeave])

  // The journey as it was last shown. Finishing it leaves that on screen until the next one opens.
  const journey = state.status === 'loaded' && !shouldLeave && introGoals !== undefined ? state.view : null
  const [shown, setShown] = useState<OnboardingJourneyView | null>(null)
  if (journey && journey !== shown && journey.version !== shown?.version) setShown(journey)
  // The bank step's main button depends on whether a key is needed: known before it is first seen.
  const credential = useBankLinkCredential()
  useFirstScreenReady((journey !== null && credential.status !== 'loading') || (state.status !== 'loading' && state.status !== 'loaded'))

  if (bootstrap.isAccessTransition) return null

  // Nothing to show on the way out to someone who never saw the journey: rendering it for a
  // frame while navigating away from it is what made the redirect visible as a flash.
  if (shouldLeave && !shown) return null

  const finish = async (destination: Href) => {
    if (state.status !== 'loaded' || !state.view.skipActionAvailable || completion.isPending) return
    leaveTo.current = destination
    setOutcome('skip')
    completion.reset()
    try {
      await completion.mutateAsync({ version: state.view.version })
    } catch {
      // Stay here so completionFailure can explain the error and the person can retry.
      leaveTo.current = null
    } finally {
      setOutcome('idle')
    }
  }

  // A pass through the browser or a process restart can lose the in-memory intro marker.
  // The principal's saved answer still takes them directly to their first action.
  const activation = afterIntro || progress?.activation || (!progress && Boolean(accountGoals?.length || introGoals?.length))

  return (
    <OnboardingScreen
      state={shouldLeave && shown ? { status: 'loaded', view: shown }
        : state.status === 'loaded' && introGoals === undefined ? { status: 'loading' } : state}
      pending={completion.isPending || shouldLeave}
      completionFailure={completionFailure}
      outcome={outcome}
      resumeAt={resumeAt}
      importAvailable={importAvailable}
      afterIntro={activation}
      focused={focused}
      hasWritableAccount={hasWritableAccount}
      enableBanking={enableBanking}
      onSimplefin={simplefin ? () => finish(simplefinPath) : undefined}
      onGoalsChosen={saveGoals}
      accountGoals={accountGoals}
      introGoals={introGoals}
      progress={progress}
      onProgress={keepProgress}
      onRetry={() => { void bootstrap.refetch() }}
      onConnectBank={async () => {
        if (state.status !== 'loaded') return
        setOutcome('connect-bank')
        // Bank linking owns its HTTP handoff and read-only consent boundary.
        // Do not mark onboarding complete before the user has connected it: the picker
        // completes it, with this version, once the bank reports the connection went through.
        router.push(onboardingBankConnectHref(state.view.version))
        setOutcome('idle')
      }}
      onSkip={() => finish('/')}
      onCreate={(action) => finish(creationPaths[action])}
      onCreateAccount={(from, then) => {
        // Pure navigation — no mutation happens here. The destination screen
        // creates the account first and only then completes onboarding, so a
        // user who backs out mid-flow is left in the same required state.
        //
        // Pushed as an explicit query string rather than the
        // object form ({ pathname, params }). Reproduced in production
        // builds: object-form params were not reaching this screen at all
        // (useLocalSearchParams saw an empty {}), landing on the invalid-
        // version fallback on every single sign-in. The query-string form
        // is the same shape `parseVersion` on the receiving end already
        // expects, and matches the existing recovery/invite deep-link
        // pushes elsewhere in the app.
        if (state.status !== 'loaded') return
        router.push(`/onboarding/create-account?version=${state.view.version}&from=${from}${then === 'card' ? '&then=card' : ''}` as Href)
      }}
      onImportStatement={async (from = 'no-bank') => {
        if (state.status !== 'loaded') return
        if (!hasWritableAccount) {
          // A statement goes into an account: the same manual-account screen first, which then
          // opens the import on it (`then=import`) instead of going home.
          router.push(`/onboarding/create-account?version=${state.view.version}&then=import&from=${from}` as Href)
          return
        }
        // An account to import into is already there (a shared one, say): choosing to import
        // into it completes onboarding, as creating one does, and the import opens on the
        // person's accounts. A completed journey leaves through the effect above, which goes
        // to `leaveTo`; should completing fail, the import still opens, as the manual-account
        // screen goes on after a failed completion. `hasLeft` keeps it to one navigation.
        leaveTo.current = IMPORT_PATH
        completion.reset()
        try {
          await completion.mutateAsync({ version: state.view.version })
        } catch {
          // Gone on to the import regardless, below.
        }
        if (!hasLeft.current) {
          hasLeft.current = true
          router.replace(IMPORT_PATH)
        }
      }}
    />
  )
}



function resolveViewState(bootstrap: ReturnType<typeof useOnboardingBootstrap>) {
  if (bootstrap.isAccessTransition) return { status: 'access-transition' as const }
  if (bootstrap.data) {
    return { status: 'loaded' as const, view: mapOnboardingState(bootstrap.data.onboarding) }
  }
  if (bootstrap.isInitialFailure) {
    const code = (bootstrap.error as { code?: string } | null)?.code
    if (code === 'invalid-response') return { status: 'invalid-response' as const }
    return { status: 'error' as const }
  }
  if (bootstrap.isNotFound) return { status: 'invalid-id' as const }
  return { status: 'loading' as const }
}
