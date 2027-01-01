import { useQuery } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { useFormWriteAccess } from '@/features/household/use-form-write-access'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useProfile } from '@/features/self/use-self-resource'
import { requestReturnAfterSignIn, type ReturnAfterSignInHref } from '@/lib/auth/return-after-sign-in'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { useConfirmedFeature, useEnableBankingSetup, useWebAppUrl } from '@/lib/server/use-instance'

import { bankKeyLinkEmailFailure, bankKeySetupWebUrl } from './bank-key-handoff'
import type { BankKeyHandoff } from './bank-key-handoff-action'
import { BankSetupLoading } from './bank-setup-loading'
import { copyText, openControlPanel, pickKeyFile, readClipboardText, shareCertificate, shareLink } from './enable-banking-setup-device'
import { EnableBankingSetupScreen, type EnableBankingSetupGate } from './enable-banking-setup-screen'
import {
  type ActivationRetries,
  classifyEnableBankingSetupFailure,
  type EnableBankingSetupFailure,
  enableBankingControlPanelValues,
  failureAsksForCode,
  failureNeedsNewCertificate,
  initialEnableBankingSetupStep,
  type EnableBankingSetupScreenStepId,
  pendingCertificateCreatedAt,
  pendingCertificateExpiry,
  pendingCertificatePem,
  retriesRefusedActivation,
  sessionTooOldForSetup,
  startActivationRetries,
} from './enable-banking-setup-view-model'
import {
  useActivateEnableBankingCredential,
  useCreateEnableBankingCertificate,
  useEmailBankKeySetupLink,
  useEnableBankingCredential,
  useInvalidateEnableBankingCredential,
  useSaveEnableBankingCredential,
} from './use-enable-banking-setup'

export type EnableBankingSetupRouteProps = Readonly<{
  sharedUnavailable: boolean
  /** The bank picker as it was opened, to come back to after signing in again. */
  returnHref: ReturnAfterSignInHref
  onboardingVersion?: number | null
  onBack: () => void
  onChooseManual?: () => void
  onChooseImport?: () => void
  /** The step shown, or null behind the "sign in again" notice (`useBankKeySetupAnalytics`). */
  onStepShown: (step: EnableBankingSetupScreenStepId | null) => void
  /** The key is active: the connect screen moves on to the bank list. */
  onActivated: () => void
}>

/**
 * The connect screen's setup for a person without a usable Enable Banking key. Before any step it
 * checks what would stop the person later: a household viewer can't add a key, and a session too
 * old for the server's sensitive actions is renewed first. It resumes from the server's pending
 * credential, sends the authenticator code when the server asks for it, and on a stale session
 * signs out and comes back here afterwards.
 */
export function EnableBankingSetupRoute({ onboardingVersion, sharedUnavailable, returnHref, onBack, onChooseManual, onChooseImport, onStepShown, onActivated }: EnableBankingSetupRouteProps) {
  const { t, i18n } = useTranslation()
  const { runtime, signOut, sessionStartedAt } = useProductRuntime()
  const webAppUrl = useWebAppUrl()
  const emailOffered = useConfirmedFeature((features) => features.bankKeySetupEmail)
  const server = useServerSwitch()?.apiBaseUrl ?? null
  const credential = useEnableBankingCredential()
  const setup = useEnableBankingSetup()
  // The data protection email Enable Banking's form asks for: the person's own.
  const profileQuery = useProfile()
  const profile = profileQuery.data?.profile
  const email = profile?.emailAddress ?? null
  const focused = useIsFocused()
  const providerEnabled = useConfirmedFeature((features) => features.bankSyncProviders?.includes('enable_banking') ?? features.bankSync)
  const writeAccess = useFormWriteAccess()
  const { demo } = useHouseholdWriteAccess()
  const household = useHouseholdMembers()
  const createCertificate = useCreateEnableBankingCertificate()
  const activate = useActivateEnableBankingCredential()
  const saveOwnKey = useSaveEnableBankingCredential()
  const emailLink = useEmailBankKeySetupLink()
  const invalidateCredential = useInvalidateEnableBankingCredential()
  const [failure, setFailure] = useState<EnableBankingSetupFailure | null>(null)
  const scope = profileQuery.isSuccess && profile?.demo === false && profile.reviewScope && runtime
    ? `${runtime.epochId}/${profile.reviewScope}` : null
  const [failureScope, setFailureScope] = useState<string | null>(null)
  const [manualFailures, setManualFailures] = useState(0)
  const [ownKeyFailure, setOwnKeyFailure] = useState<EnableBankingSetupFailure | null>(null)
  const [askForCode, setAskForCode] = useState(false)
  // A refusal of a just-created key, retried on its own for a few minutes (#1591): the run, and
  // whether one is under way. Leaving the screen ends it without a word.
  const retries = useRef<ActivationRetries | null>(null)
  const [retrying, setRetrying] = useState(false)
  useEffect(() => () => retries.current?.dispose(), [])
  const guard = useDiscardGuard({ busy: createCertificate.isPending || activate.isPending || saveOwnKey.isPending || retrying })
  const finishSetup = () => {
    guard.release()
    onActivated()
  }
  const session = useQuery({
    queryKey: ['session-started-at', runtime?.epochId ?? 0],
    queryFn: () => sessionStartedAt(),
    retry: false,
    staleTime: Infinity,
  })

  // The resume point and the gate are read once both are known; the screen keeps its own step after.
  if (credential.isLoading || session.isLoading || writeAccess === 'checking') {
    return <BankSetupLoading onBack={onBack} onboardingVersion={onboardingVersion} />
  }

  // The certificate made in this visit, else the waiting key's as the server keeps it: coming back
  // later copies or shares the same certificate again instead of making a new one.
  const madeHere = createCertificate.data?.certificatePem ?? null
  const certificatePem = madeHere ?? pendingCertificatePem(credential.data ?? undefined)

  // The notice is a viewer's. The demo, which reaches this page by a saved link only, sees the steps
  // and is told on its first save.
  const gate: EnableBankingSetupGate = writeAccess === 'refused' && !demo
    ? 'read-only'
    : sessionTooOldForSetup(session.data ?? null) ? 'sign-in-again' : 'steps'

  const fail = (error: unknown) => {
    const classified = classifyEnableBankingSetupFailure(error)
    if (failureAsksForCode(classified.reason)) setAskForCode(true)
    if (failureNeedsNewCertificate(classified.reason)) {
      // The certificate made earlier is gone on the server: forget it here too, and re-read the
      // credential, so step 2 offers "Create certificate" again.
      createCertificate.reset()
      void invalidateCredential()
    }
    setFailureScope(scope)
    setFailure(classified)
  }

  // Enable Banking may not accept a just-registered application for a few minutes: the same ID is
  // sent again on its own, marked `automatic`, until it is accepted, something else goes wrong, the
  // time is up or the person cancels. Only then is the refusal explained.
  const retryRefusedActivation = (applicationId: string, refusal: unknown) => {
    setRetrying(true)
    const finished = () => {
      retries.current = null
      setRetrying(false)
    }
    retries.current = startActivationRetries({
      firstRefusal: refusal,
      attempt: () => activate.mutateAsync({ applicationId, automatic: true }),
      isRefusal: (error) => classifyEnableBankingSetupFailure(error).reason === 'refused',
      onActivated: () => {
        finished()
        finishSetup()
      },
      onGaveUp: (error) => {
        finished()
        fail(error)
      },
    })
  }

  // The setup's web link: emailed where the server can, else, or when the email does not go, handed
  // to the share sheet; neither without a web address to link to.
  const handoff: BankKeyHandoff | null = bankKeySetupWebUrl(webAppUrl, i18n.language, 'activate') ? {
    onEmail: emailOffered ? async (step) => {
      try {
        const { emailAddress } = await emailLink.mutateAsync({ step })
        return { status: 'sent', emailAddress }
      } catch (error) {
        return bankKeyLinkEmailFailure(error)
      }
    } : undefined,
    onShare: (step) => {
      const url = bankKeySetupWebUrl(webAppUrl, i18n.language, step)
      return url ? shareLink(url, t('banking.keySetup.computer.shareTitle')) : Promise.resolve(false)
    },
  } : null

  return (
    <EnableBankingSetupScreen
      measureHelp={focused && providerEnabled && household.roleConfirmed && !!scope && scope === failureScope}
      gate={gate}
      initialStep={initialEnableBankingSetupStep(credential.data ?? undefined)}
      sharedUnavailable={sharedUnavailable}
      values={enableBankingControlPanelValues(setup.values, email)}
      valuesStatus={setup.status}
      onRetryValues={setup.retry}
      certificatePem={certificatePem}
      pendingExpiresAt={madeHere ? null : pendingCertificateExpiry(credential.data ?? undefined)}
      creatingCertificate={createCertificate.isPending}
      activating={activate.isPending}
      retrying={retrying}
      onStopRetrying={() => retries.current?.stop()}
      failure={failure}
      manualFailures={manualFailures}
      onEditApplicationId={() => setFailure(null)}
      askForCode={askForCode}
      onboardingVersion={onboardingVersion}
      onBack={() => void guard.leave(onBack)}
      onDirtyChange={guard.setDirty}
      onFinished={guard.release}
      onChooseManual={onChooseManual && (() => void guard.leave(onChooseManual))}
      onChooseImport={onChooseImport && (() => void guard.leave(onChooseImport))}
      onStepShown={onStepShown}
      onOpenUrl={openControlPanel}
      onCreateCertificate={(totpCode) => {
        setFailure(null)
        createCertificate.mutate({ totpCode }, { onSuccess: () => setManualFailures(0), onError: fail })
      }}
      onActivate={(applicationId, totpCode) => {
        if (activate.isPending || retrying) return
        setFailure(null)
        // When the key was created, as the server said before this attempt.
        const createdAt = createCertificate.data?.createdAt ?? pendingCertificateCreatedAt(credential.data ?? undefined)
        activate.mutate({ applicationId, totpCode }, {
          onSuccess: finishSetup,
          onError: (error) => {
            // Automatic attempts run through mutateAsync and never increment this count.
            const { reason } = classifyEnableBankingSetupFailure(error)
            if (reason === 'refused' || reason === 'application-not-found') setManualFailures((count) => count + 1)
            if (retriesRefusedActivation(reason, createdAt, Boolean(totpCode))) {
              retryRefusedActivation(applicationId, error)
              return
            }
            fail(error)
          },
        })
      }}
      onCopy={copyText}
      onShareCertificate={() => (certificatePem ? shareCertificate(certificatePem, t('banking.keySetup.create.shareTitle')) : Promise.resolve(false))}
      handoff={handoff}
      ownKey={{
        saving: saveOwnKey.isPending,
        failure: ownKeyFailure,
        onPickFile: pickKeyFile,
        onClose: () => setOwnKeyFailure(null),
        onSave: (applicationId, privateKeyPem, totpCode) => {
          setOwnKeyFailure(null)
          saveOwnKey.mutate({ applicationId, privateKeyPem, totpCode }, {
            onSuccess: finishSetup,
            onError: (error) => {
              const classified = classifyEnableBankingSetupFailure(error)
              if (failureAsksForCode(classified.reason)) setAskForCode(true)
              setOwnKeyFailure(classified)
            },
            // Its input is the key: the form still has it for another try.
            onSettled: () => saveOwnKey.reset(),
          })
        },
      }}
      onReadClipboard={readClipboardText}
      onSignInAgain={() => void guard.leave(() => {
        // Back to the connect screen as it was opened (still inside first run, when that is where it
        // was), which shows this setup again, for this person on this server.
        if (runtime && server) requestReturnAfterSignIn({ href: returnHref, principalId: runtime.principalId, server })
        void signOut()
      })}
    />
  )
}
