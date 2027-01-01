import { type Href, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useRef, useState } from 'react'

import { parseOnboardingVersionParam } from '@/features/onboarding/onboarding-bank-connect'
import { useCompleteOnboarding } from '@/features/onboarding/use-complete-onboarding'
import { useHasWritableAccount } from '@/features/onboarding/use-has-writable-account'
import { useProfile } from '@/features/self/use-self-resource'
import { untilUnlocked } from '@/lib/security/app-cover'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { BANK_CONNECTION_RETURN_URL, bankConnectionsHref, isBankConsentAbandoned, readBankConnectionResult } from './bank-connection-return'
import { BankSetupLoading } from './bank-setup-loading'
import { parseConnectBankEntry } from './connect-bank-entry'
import type { ConnectBankScreenState } from './connect-bank-screen'
import { ConnectBankScreen } from './connect-bank-screen'
import { EnableBankingSetupRoute } from './enable-banking-setup-route'
import { ENABLE_BANKING_APPLICATIONS_URL, ENABLE_BANKING_SETUP_STEP } from './enable-banking-setup-view-model'
import { type BankLinkCredentialState, resolveBankLinkGuidance } from './bank-link-credential-policy'
import { openControlPanel } from './enable-banking-setup-device'
import { mapBankInstitutions } from './institutions-view-model'
import { useBankInstitutions } from './use-bank-institutions'
import { useBankKeySetupAnalytics } from './use-bank-key-setup-analytics'
import { useBankLinkCredential } from './use-bank-link-credential'
import { ENABLE_BANKING_APPLICATION_NOT_ACTIVATED, ENABLE_BANKING_CREDENTIAL_REFUSED } from './start-connection-contract'
import { classifyStartBankConnectionFailure, type StartBankConnectionFailure, useStartBankConnection } from './use-start-bank-connection'

function resolveViewState(credential: BankLinkCredentialState, query: ReturnType<typeof useBankInstitutions>): ConnectBankScreenState {
  if (credential.status !== 'ready') return { status: 'loading' }
  if (query.isAccessTransition) return { status: 'access-transition' }
  if (query.data) return { status: 'loaded', rows: mapBankInstitutions(query.data) }
  if (query.isInitialFailure) {
    const error = query.error as { code?: string; serverCode?: string } | null
    if (error?.serverCode === ENABLE_BANKING_APPLICATION_NOT_ACTIVATED) return { status: 'application-inactive' }
    if (error?.serverCode === ENABLE_BANKING_CREDENTIAL_REFUSED) return { status: 'key-refused' }
    return error?.code === 'invalid-response' ? { status: 'invalid-response' } : { status: 'error' }
  }
  return { status: 'loading' }
}

/**
 * Institution picker → start authorization → consent in an auth session. Without a usable
 * Enable Banking key (their own, or the server's shared one for their household) the screen sets
 * one up first (`enable-banking-setup-route.tsx`), and lists banks once it is active: the setup's
 * last step. A household the shared credential covers goes straight to the list.
 *
 * The connection is started with `returnTo=mobile`, so the API's callback
 * redirects to the app's own return link and the session closes itself.
 * However the session ends (it saw the return link, or the user closed it),
 * this route hands off to the connections list with a `justStarted` marker,
 * plus the callback's outcome when the session saw it. Otherwise the list polls.
 *
 * Opened from onboarding (`?onboarding=<version>`), the journey is still required and waits
 * underneath. A connection that was started completes it before the list opens: the bank
 * confirmed it, or the session closed without saying, in which case consent may have been
 * given and the list finds out by polling. A connection the bank reports failed, or a session
 * that never opened, goes back to the journey's bank step instead.
 */
export function ConnectBankRoute() {
  const router = useRouter()
  const params = useLocalSearchParams<{ onboarding?: string; entry?: string }>()
  const onboardingVersion = parseOnboardingVersionParam(params.onboarding)
  const entry = parseConnectBankEntry(params.entry, onboardingVersion)
  const reportSetupStep = useBankKeySetupAnalytics(entry)
  const completion = useCompleteOnboarding()
  const credential = useBankLinkCredential()
  const focused = useIsFocused()
  const profile = useProfile()
  const provider = useConfirmedFeature(features => features.bankSyncProviders?.includes('enable_banking') ?? features.bankSync)
  const scope = profile.isSuccess && profile.data?.profile.demo === false ? profile.data.profile.reviewScope : undefined
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  const hasWritableAccount = useHasWritableAccount()
  const institutions = useBankInstitutions({ enabled: credential.status === 'ready' })
  const start = useStartBankConnection()
  const consentInFlight = useRef(false)
  const [consentBankId, setConsentBankId] = useState<string | null>(null)
  const [startFailure, setStartFailure] = useState<{ reason: StartBankConnectionFailure; scope?: string } | null>(null)
  const [activated, setActivated] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)

  // The setup's last step is the bank list itself, once the key it just activated is in place.
  const bankListShown = activated && credential.status === 'ready'
  useEffect(() => {
    if (bankListShown) reportSetupStep(ENABLE_BANKING_SETUP_STEP.chooseBank)
  }, [bankListShown, reportSetupStep])

  const leave = () => {
    if (router.canGoBack()) router.back()
    else router.replace((onboardingVersion === null ? '/more/banking' : '/onboarding') as Href)
  }

  // A statement goes into an account: with none to write to, the manual form comes first. Importing
  // into one already there completes a journey still under way, as onboarding's own import does.
  async function importInstead() {
    if (hasWritableAccount) {
      if (onboardingVersion !== null) await completeOnboarding(onboardingVersion)
      router.replace('/accounts/transactions/import' as Href)
      return
    }
    router.replace((onboardingVersion === null
      ? '/accounts/create?then=import'
      : `/onboarding/create-account?version=${onboardingVersion}&then=import&from=account`) as Href)
  }

  if (credential.status === 'loading') return <BankSetupLoading onBack={leave} onboardingVersion={onboardingVersion} />

  if (credential.status === 'credential-required') {
    return (
      <EnableBankingSetupRoute
        onboardingVersion={onboardingVersion}
        sharedUnavailable={credential.sharedUnavailable}
        returnHref={onboardingVersion === null
          ? `/more/banking/connect?entry=${entry}`
          : `/more/banking/connect?onboarding=${onboardingVersion}`}
        onBack={leave}
        onChooseManual={() => router.replace((onboardingVersion === null
          ? '/accounts/create'
          : `/onboarding/create-account?version=${onboardingVersion}&from=account`) as Href)}
        onChooseImport={importAvailable ? () => { void importInstead() } : undefined}
        onStepShown={reportSetupStep}
        onActivated={() => setActivated(true)}
      />
    )
  }

  async function completeOnboarding(version: number): Promise<boolean> {
    try {
      await completion.mutateAsync({ version })
      return true
    } catch {
      // Still required: the journey's bank step, where "Finish later" remains.
      return false
    }
  }

  function backToOnboarding() {
    if (router.canGoBack()) router.back()
    else router.replace('/onboarding' as Href)
  }

  return (
    <ConnectBankScreen
      onboardingVersion={onboardingVersion}
      state={resolveViewState(credential, institutions)}
      keyActivated={activated}
      guidance={resolveBankLinkGuidance(credential, activated)}
      openFailed={openFailed}
      onOpenEnableBanking={() => {
        setOpenFailed(false)
        void openControlPanel(ENABLE_BANKING_APPLICATIONS_URL).then((opened) => setOpenFailed(!opened))
      }}
      pendingBankId={consentBankId ?? (start.isPending ? start.variables?.bankId ?? null : null)}
      measureInactive={focused && provider && !!scope && (!startFailure || startFailure.scope === scope)}
      startFailure={startFailure?.reason ?? null}
      onBack={leave}
      onRetry={() => { void institutions.refetch() }}
      onSelectBank={(row) => {
        if (consentInFlight.current || start.isPending) return
        consentInFlight.current = true
        setConsentBankId(row.id)
        setStartFailure(null)
        const finish = () => {
          consentInFlight.current = false
          setConsentBankId(null)
        }
        start.mutate({ bankId: row.id, reconnectConnectionId: null }, {
          onSuccess: async ({ redirectUrl }) => {
            captureAnalyticsEvent('bank_connection_started', { provider: 'enable_banking' })
            try {
              if (!(await untilUnlocked())) return
              const result = await WebBrowser.openAuthSessionAsync(redirectUrl, BANK_CONNECTION_RETURN_URL)
              if (isBankConsentAbandoned(result)) captureAnalyticsEvent('bank_connection_abandoned', { provider: 'enable_banking' })
              const connection = readBankConnectionResult(result)
              if (onboardingVersion !== null) {
                if (connection !== 'error' && connection !== 'no_accounts' && await completeOnboarding(onboardingVersion)) {
                  router.replace(bankConnectionsHref(connection) as Href)
                } else {
                  backToOnboarding()
                }
              } else {
                router.replace(bankConnectionsHref(connection) as Href)
              }
            } catch {
              if (onboardingVersion !== null) backToOnboarding()
              else router.replace('/more/banking' as Href)
            } finally {
              finish()
            }
          },
          onError: (error) => {
            setStartFailure({ reason: classifyStartBankConnectionFailure(error), scope })
            finish()
          },
        })
      }}
    />
  )
}
