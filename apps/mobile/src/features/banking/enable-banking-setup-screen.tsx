import { looksLikePem } from '@wondermoney/shared/enable-banking'
import { type ComponentRef, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, Alert, AppState, Platform, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView, type FormScrollViewRef } from '@/components/ui/form-scroll-view'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { type NoAccountOption, NoAccountOptionList } from '@/features/accounts/no-account-options'
import { SettingsField, SettingsInput, SettingsNotice } from '@/features/more/settings-ui'
import { normalizeTotpCode } from '@/lib/auth/mfa-code'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useCardViewport, useSetupImpression } from '@/lib/telemetry/use-card-viewport'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BankSetupNavigation } from './bank-setup-navigation'
import { BankSetupProgress } from './bank-setup-progress'
import { type BankKeyHandoff, BankKeyHandoffAction } from './bank-key-handoff-action'
import { type BankKeyOwnKey, BankKeyOwnKeyForm } from './bank-key-own-key-form'
import {
  ENABLE_BANKING_APPLICATIONS_URL,
  ENABLE_BANKING_SETUP_STEP,
  ENABLE_BANKING_SIGN_IN_URL,
  type EnableBankingControlPanelValue,
  type EnableBankingSetupFailure,
  type EnableBankingSetupScreenStepId,
  enableBankingSetupFailureLanding,
  enableBankingSetupFailureMessageKey,
  enableBankingSetupStepNumber,
  extractApplicationId,
  nextEnableBankingSetupStep,
  previousEnableBankingSetupStep,
} from './enable-banking-setup-view-model'

/**
 * What the screen shows: the steps; or, before any step, why the person can't do them now. A
 * household viewer can't add a key; a session too old for the server's sensitive actions is
 * renewed first, so nobody does steps 1 and 2 only to be sent to sign in.
 */
export type EnableBankingSetupGate = 'steps' | 'read-only' | 'sign-in-again'

/** Where the Control Panel values stand (`useEnableBankingSetup`). */
export type EnableBankingSetupValuesStatus = 'loading' | 'failed' | 'missing' | 'ready'

export type EnableBankingSetupScreenProps = Readonly<{
  measureHelp?: boolean
  gate: EnableBankingSetupGate
  /** Where the setup opens (`initialEnableBankingSetupStep`). */
  initialStep: EnableBankingSetupScreenStepId
  /** The server's shared credential serves another household, so this one needs its own key. */
  sharedUnavailable: boolean
  /** This server's Control Panel values, in the form's order. */
  values: readonly EnableBankingControlPanelValue[]
  valuesStatus: EnableBankingSetupValuesStatus
  onRetryValues: () => void
  /**
   * The waiting key's certificate: the one made in this visit, or the one the server keeps for a
   * key made earlier, to copy or share again. Null when none is waiting, or the server can't
   * show it again.
   */
  certificatePem: string | null
  /** When a certificate made earlier lapses (ISO), if one is waiting for its application ID. */
  pendingExpiresAt: string | null
  creatingCertificate: boolean
  activating: boolean
  manualFailures?: number
  onEditApplicationId?: () => void
  /**
   * Enable Banking refused a just-created key, and the activation is being retried on its own
   * (#1591): said on the application-ID step, with Cancel (`onStopRetrying`).
   */
  retrying?: boolean
  onStopRetrying?: () => void
  failure: EnableBankingSetupFailure | null
  /** Two-factor is on: the server asked for the code, so each sensitive step shows the field. */
  askForCode: boolean
  onboardingVersion?: number | null
  onBack: () => void
  /** Whether anything was typed here. Only that leaves this screen, never what it was. */
  onDirtyChange?: (dirty: boolean) => void
  /** "Finish later" ended first run: Home opens next. */
  onFinished?: () => void
  onChooseManual?: () => void
  /** "Import a statement", for someone who would rather not set up a key now; absent when the server takes no files. */
  onChooseImport?: () => void
  /**
   * Reports what the setup shows, for analytics: the step, or null while the "sign in again"
   * notice stands in front of the steps. Not called for the read-only notice.
   */
  onStepShown?: (step: EnableBankingSetupScreenStepId | null) => void
  /** Opens Enable Banking beside the app; false when no browser would take it. */
  onOpenUrl: (url: string) => Promise<boolean>
  onCreateCertificate: (totpCode: string | undefined) => void
  onActivate: (applicationId: string, totpCode: string | undefined) => void
  onCopy: (value: string) => Promise<boolean>
  onShareCertificate: () => Promise<boolean>
  /**
   * The web app's link to the step, for someone who would rather carry on in a browser elsewhere:
   * by email or the share sheet, on every step. Null when the server has no web address to link to.
   */
  handoff?: BankKeyHandoff | null
  /** Adding a key Enable Banking made, from its `.pem` file, instead of the one made here. */
  ownKey: BankKeyOwnKey
  onReadClipboard: () => Promise<string | null>
  onSignInAgain: () => void
}>

/**
 * What was copied on this visit to the step, so each value keeps its tick and the person sees
 * what is left; and the one copy that just failed, said on its own row.
 */
type CopyState = Readonly<{ copied: ReadonlySet<string>; failed: string | null }>

const NO_COPIES: CopyState = { copied: new Set(), failed: null }

/**
 * One thing to do per step: what it is, in a sentence, then the button for it. Whatever is not that
 * step's own action (another key, a computer, another way to add an account, replacing the
 * certificate) waits behind "Other options", so it can be found without being read first.
 *
 * The Enable Banking key setup, step by step beside the Control Panel, which opens in Safari on
 * iOS and a Custom Tab on Android (`enable-banking-setup-device.ts`). The web wizard's steps
 * (#696): sign in, create the application, activate it by linking accounts, paste the
 * application ID; the fifth, choosing the bank, is the connect screen's bank list, which takes
 * over once the key is active. A flow route, without the shell bar.
 */
export function EnableBankingSetupScreen(props: EnableBankingSetupScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const { failure, askForCode } = props
  const [step, setStep] = useState<EnableBankingSetupScreenStepId>(props.initialStep)
  const [applicationId, setApplicationId] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [copyState, setCopyState] = useState<CopyState>(NO_COPIES)
  const [notice, setNotice] = useState<string | null>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const [shareFailed, setShareFailed] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  // Enable Banking was opened from this step: having been there, going on is the main action.
  const [visited, setVisited] = useState(false)
  // The form for a key Enable Banking made, in place of the steps; the step waits behind it.
  const [ownKeyOpen, setOwnKeyOpen] = useState(false)
  const [ownKeyDirty, setOwnKeyDirty] = useState(false)
  const dirty = ownKeyDirty || applicationId !== '' || totpCode !== ''
  useReportDirty(dirty, props.onDirtyChange)
  // iOS opens Safari, Android a Custom Tab: the copy says how to go back and forth with each.
  const browser = Platform.OS === 'ios' ? 'ios' : 'android'

  const stepTitle = (id: EnableBankingSetupScreenStepId) => t(`banking.keySetup.steps.${id}`)
  const formatDate = (iso: string) => {
    const date = new Date(iso)
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })
  }
  const code = () => {
    const normalized = normalizeTotpCode(totpCode)
    return normalized.length > 0 ? normalized : undefined
  }

  const copy = async (key: string, value: string) => {
    setNotice(null)
    const ok = await props.onCopy(value)
    setCopyState((current) => {
      const copied = new Set(current.copied)
      if (ok) copied.add(key)
      return { copied, failed: ok ? null : key }
    })
  }

  const editId = (value: string) => {
    props.onEditApplicationId?.()
    setNotice(null)
    setApplicationId(value)
  }

  const invalidId = (value: string) => {
    props.onEditApplicationId?.()
    setNotice(t(looksLikePem(value) ? 'banking.keySetup.applicationId.pem' : 'banking.keySetup.applicationId.invalid'))
  }

  const goTo = (next: EnableBankingSetupScreenStepId) => {
    // "Copied." and a paste or browser notice belong to the step they were said on.
    setNotice(null)
    setCopyState(NO_COPIES)
    setOpenFailed(false)
    setShareFailed(false)
    setVisited(false)
    setStep(next)
  }

  const { gate, onStepShown } = props
  useEffect(() => {
    if (gate === 'read-only') return
    onStepShown?.(gate === 'steps' ? step : null)
  }, [gate, onStepShown, step])

  // Every step after the first one shown opens at its top, where its title is, and the screen
  // reader goes to that title: Continue is at the end of a step, and the scroll view stays.
  const scroll = useRef<FormScrollViewRef>(null)
  const stepTitleRef = useRef<ComponentRef<typeof View>>(null)
  const shown = ownKeyOpen ? 'own_key' : step
  const openedStep = useRef<string>(shown)
  useLayoutEffect(() => {
    if (openedStep.current === shown) return
    openedStep.current = shown
    scroll.current?.scrollTo({ y: 0, animated: false })
    if (stepTitleRef.current) AccessibilityInfo.sendAccessibilityEvent(stepTitleRef.current, 'focus')
  }, [shown])

  // An unknown application or a refusal is explained on the step where it is fixed: when one
  // arrives, the screen goes there by itself, with the application ID kept in its field for the
  // retry. (State adjusted while rendering, as React advises for a prop change, not in an effect.)
  const [shownFailure, setShownFailure] = useState(failure)
  if (failure !== shownFailure) {
    setShownFailure(failure)
    const landing = failure ? enableBankingSetupFailureLanding(failure.reason) : null
    if (landing) {
      setNotice(null)
      setCopyState(NO_COPIES)
      setVisited(false)
      setStep(landing)
    }
  }

  const previous = previousEnableBankingSetupStep(step)

  // The two failures explained on their own step (below) have no one-line notice.
  const failureNotice = failure && !enableBankingSetupFailureLanding(failure.reason) ? (
    <SettingsNotice
      alert
      message={t(enableBankingSetupFailureMessageKey(failure.reason))}
      tone="destructive"
      action={failure.reason === 'session-not-fresh' ? (
        <Button label={t('banking.keySetup.signInAgain')} onPress={props.onSignInAgain} size="sm" variant="outline" />
      ) : failure.revisit && failure.revisit !== step ? (
        <Button
          label={t('banking.keySetup.revisit', { number: enableBankingSetupStepNumber(failure.revisit), title: stepTitle(failure.revisit) })}
          onPress={() => { if (failure.revisit) goTo(failure.revisit) }}
          size="sm"
          variant="outline"
        />
      ) : undefined}
    />
  ) : null

  const share = async () => {
    setCopyState((current) => ({ ...current, failed: null }))
    setShareFailed(!(await props.onShareCertificate()))
  }

  const shareFailedNotice = shareFailed ? (
    <Text accessibilityRole="alert" tone="destructive" variant="label">{t('banking.keySetup.create.shareFailed')}</Text>
  ) : null

  const actionable = failure && enableBankingSetupFailureLanding(failure.reason) === step
  const help = actionable && props.gate === 'steps' && !ownKeyOpen && !props.retrying ? failure : null
  const viewport = useCardViewport({ display: help })
  const recovery = useRef(0)
  const beginRecovery = useCallback(() => { recovery.current = Date.now() + 30 * 60_000 }, [])
  useSetupImpression('bank_setup_help', help, !!props.measureHelp && viewport.inView, beginRecovery)
  useEffect(() => {
    if (!props.measureHelp || !props.manualFailures || props.gate !== 'steps') recovery.current = 0
  }, [props.gate, props.manualFailures, props.measureHelp])
  function chooseRecovery(choice: 'retry' | 'existing_key' | 'add' | 'import') {
    if (Date.now() >= recovery.current || !props.measureHelp || AppState.currentState !== 'active') return
    recovery.current = 0
    captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'bank_setup_help', action: 'clicked', choice })
  }

  /** An explained failure: what it usually means, as a list, under its title. */
  const explainedFailure = (title: string, items: readonly string[], after: ReactNode) => (
    <View onLayout={viewport.onCardLayout} testID="bank-setup-help">
      <SettingsNotice
        alert
        action={after}
        message={items.map((item) => `\u2022 ${item}`).join('\n')}
        title={title}
        tone="destructive"
      />
    </View>
  )

  // Replacing a waiting certificate stops the one already uploaded from working: confirmed first.
  const confirmReplace = () => {
    Alert.alert(t('banking.keySetup.create.replaceTitle'), t('banking.keySetup.create.replaceMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('banking.keySetup.create.replaceConfirm'),
        style: 'destructive',
        onPress: () => {
          const totp = code()
          setTotpCode('')
          setOptionsOpen(false)
          recovery.current = 0
          props.onCreateCertificate(totp)
        },
      },
    ])
  }

  const codeField = askForCode ? (
    <SettingsField label={t('banking.keySetup.totpLabel')}>
      <SettingsInput
        accessibilityHint={t('banking.keySetup.totpHint')}
        accessibilityLabel={t('banking.keySetup.totpLabel')}
        autoComplete="one-time-code"
        inputMode="numeric"
        keyboardType="number-pad"
        maxLength={8}
        onChangeText={setTotpCode}
        placeholder="123456"
        textContentType="oneTimeCode"
        value={totpCode}
      />
      <Text tone="muted" variant="label">{t('banking.keySetup.totpHint')}</Text>
    </SettingsField>
  ) : null

  const copiedLine = (key: string) => copyState.failed === key || copyState.copied.has(key) ? (
    <Text accessibilityLiveRegion="polite" tone={copyState.failed === key ? 'destructive' : 'muted'} variant="label">
      {t(copyState.failed === key ? 'banking.keySetup.copyFailed' : 'banking.keySetup.copied')}
    </Text>
  ) : null

  const open = async (url: string) => {
    const opened = await props.onOpenUrl(url)
    setOpenFailed(!opened)
    if (opened) setVisited(true)
  }

  const openEnableBanking = (url: string, variant: 'primary' | 'outline') => (
    <>
      <Button
        accessibilityHint={t(`banking.keySetup.openHint.${browser}`)}
        block
        icon="external-link"
        label={t('banking.keySetup.signIn.open')}
        onPress={() => open(url)}
        variant={variant}
      />
      {openFailed ? (
        <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('banking.keySetup.openFailed')}</Text>
      ) : null}
    </>
  )

  const refused = step === ENABLE_BANKING_SETUP_STEP.activate && failure?.reason === 'refused'

  /**
   * A step done in Enable Banking: open it, then say it is done. Both are always there, in the same
   * place; the one to press next is the filled one.
   */
  const openVariant = visited || refused ? 'outline' : 'primary'
  const continueButton = (done: string) => (
    <Button
      block
      label={refused ? t('banking.keySetup.applicationId.review') : done}
      onPress={() => goTo(nextEnableBankingSetupStep(step))}
      variant={visited || refused ? 'primary' : 'outline'}
    />
  )
  const visitThenContinue = (url: string, done: string) => (
    <View style={styles.actions}>
      {openEnableBanking(url, openVariant)}
      {continueButton(done)}
    </View>
  )

  const stepsShown = props.gate === 'steps' && !ownKeyOpen
  const busy = props.creatingCertificate || props.activating || props.ownKey.saving

  const openOwnKey = () => {
    if (help) chooseRecovery('existing_key')
    setNotice(null)
    setCopyState(NO_COPIES)
    setShareFailed(false)
    setOptionsOpen(false)
    setOwnKeyOpen(true)
  }
  const ownKeyButton = (variant: 'ghost' | 'outline', label = t('banking.keySetup.ownKey.action')) => (
    <Button disabled={busy || props.retrying} label={label} onPress={openOwnKey} variant={variant} />
  )

  const manualFailures = props.manualFailures ?? 0
  const retry = manualFailures > 0 || failure?.reason === 'network' || failure?.reason === 'unavailable'
  const alternativeAction = props.onChooseImport ?? props.onChooseManual
  const alternative = actionable && manualFailures < 2 && alternativeAction ? (
    <Button
      disabled={busy}
      label={t(props.onChooseImport ? 'banking.keySetup.troubleshooting.import' : 'banking.keySetup.manual.action')}
      onPress={() => {
        chooseRecovery(props.onChooseImport ? 'import' : 'add')
        alternativeAction()
      }}
      variant="ghost"
    />
  ) : null

  const troubleshooting = manualFailures >= 2 && actionable ? (
    <View onLayout={viewport.onCardLayout} testID="bank-setup-help">
      <SettingsNotice
        title={t('banking.keySetup.troubleshooting.title')}
        message={[
          t('banking.keySetup.troubleshooting.delay'),
          t('banking.keySetup.troubleshooting.environment'),
          t('banking.keySetup.troubleshooting.link'),
        ].map((item) => `• ${item}`).join('\n')}
        action={(
          <View style={styles.group}>
            {ownKeyButton('ghost', t('banking.keySetup.troubleshooting.paste'))}
            {props.onChooseImport ? (
              <Button disabled={busy} label={t('banking.keySetup.troubleshooting.import')} onPress={() => { chooseRecovery('import'); props.onChooseImport?.() }} variant="ghost" />
            ) : null}
          </View>
        )}
      />
    </View>
  ) : null

  const creating = step === ENABLE_BANKING_SETUP_STEP.createApplication
  const hasCertificate = Boolean(props.certificatePem || props.pendingExpiresAt)
  const pem = props.certificatePem
  // Replacing the certificate is a side road, unless it is the way on: the server can't show the
  // waiting one again, or it asked for the authenticator code to replace it.
  const replaceOnPage = creating && hasCertificate
    && (!pem || failure?.reason === 'totp-required' || failure?.reason === 'invalid-totp')
  const replaceCertificate = (
    <View style={styles.group}>
      {codeField}
      <Button
        label={t('banking.keySetup.create.recreate')}
        loading={props.creatingCertificate}
        onPress={confirmReplace}
        variant="outline"
      />
    </View>
  )

  const options: NoAccountOption[] = [
    ...(creating && pem ? [{ key: 'share-certificate', icon: 'share' as const, label: t('banking.keySetup.create.shareCertificate'), onPress: () => { void share() } }] : []),
    { key: 'own-key', icon: 'file-text', label: t('banking.keySetup.ownKey.action'), onPress: openOwnKey },
    ...(props.onChooseImport ? [{
      key: 'import',
      icon: 'upload' as const,
      label: t('banking.keySetup.import.action'),
      hint: t('banking.keySetup.import.hint'),
      onPress: () => {
        setOptionsOpen(false)
        if (help) chooseRecovery('import')
        props.onChooseImport?.()
      },
    }] : []),
    ...(props.onChooseManual ? [{
      key: 'manual',
      icon: 'pencil' as const,
      label: t('banking.keySetup.manual.action'),
      hint: t('banking.keySetup.manual.hint'),
      onPress: () => {
        setOptionsOpen(false)
        if (help) chooseRecovery('add')
        props.onChooseManual?.()
      },
    }] : []),
  ]

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView onLayout={viewport.onLayout} onScroll={viewport.onScroll} ref={scroll} contentContainerStyle={styles.content}>
        <View style={styles.page} testID={`enable-banking-setup-${props.gate === 'steps' ? shown : props.gate}`}>
          <BankSetupNavigation
            dirty={dirty}
            disabled={busy || props.retrying}
            onBack={props.onBack}
            onFinished={props.onFinished}
            onPrevious={stepsShown && previous ? () => goTo(previous) : undefined}
            onboardingVersion={props.onboardingVersion}
          />
          {props.gate === 'sign-in-again' ? (
            <>
              <PageHeader title={t('banking.keySetup.staleSessionTitle')} instruction={t('banking.keySetup.staleSessionMessage')} />
              <Button label={t('banking.keySetup.signInAgain')} onPress={props.onSignInAgain} />
            </>
          ) : props.gate === 'read-only' ? (
            <>
              <PageHeader title={t('banking.keySetup.heading')} />
              <SettingsNotice message={t('banking.keySetup.viewerNotice')} title={t('banking.keySetup.viewerTitle')} />
            </>
          ) : (
            <>
              {ownKeyOpen ? null : <BankSetupProgress number={enableBankingSetupStepNumber(step)} />}
              <View ref={stepTitleRef} accessible accessibilityRole="header">
                <Text variant="section">{ownKeyOpen ? t('banking.keySetup.ownKey.title') : stepTitle(step)}</Text>
              </View>
            </>
          )}

          {props.gate === 'steps' && ownKeyOpen ? (
            <BankKeyOwnKeyForm
              askForCode={askForCode}
              initialApplicationId={extractApplicationId(applicationId) ?? ''}
              onBack={() => {
                setOwnKeyOpen(false)
                props.ownKey.onClose()
              }}
              onDirtyChange={setOwnKeyDirty}
              onSignInAgain={props.onSignInAgain}
              ownKey={props.ownKey}
            />
          ) : null}

          {stepsShown && step === ENABLE_BANKING_SETUP_STEP.signIn ? (
            <>
              <Text variant="body">{t('banking.keySetup.signIn.why')}</Text>
              <Text variant="body">{t('banking.keySetup.signIn.body')}</Text>
              {props.sharedUnavailable ? (
                <Text tone="muted" variant="meta">{t('banking.connect.credentialRequired.sharedUnavailable')}</Text>
              ) : null}
              {visitThenContinue(ENABLE_BANKING_SIGN_IN_URL, t('banking.keySetup.signIn.done'))}
            </>
          ) : null}

          {stepsShown && creating && !hasCertificate ? (
            <>
              <Text variant="body">{t('banking.keySetup.create.certificateIntro')}</Text>
              {codeField}
              {failureNotice}
              <View style={styles.actions}>
                <Button
                  block
                  label={t('banking.keySetup.create.createCertificate')}
                  loading={props.creatingCertificate}
                  onPress={() => {
                    const totp = code()
                    setTotpCode('')
                    props.onCreateCertificate(totp)
                  }}
                />
              </View>
            </>
          ) : null}

          {stepsShown && creating && hasCertificate ? (
            <>
              <Text variant="body">{t('banking.keySetup.create.formIntro')}</Text>
              {/* Above the values: the form they go into is opened first. */}
              <View style={styles.group}>
                {openEnableBanking(ENABLE_BANKING_APPLICATIONS_URL, openVariant)}
                <Text tone="muted" variant="label">{t(`banking.keySetup.create.switchHint.${browser}`)}</Text>
              </View>
              {failureNotice}
              {props.valuesStatus !== 'ready' ? (
                <SettingsNotice
                  action={props.valuesStatus === 'loading' ? undefined : (
                    <Button label={t('common.retry')} onPress={props.onRetryValues} size="sm" variant="outline" />
                  )}
                  message={t(`banking.keySetup.values.${props.valuesStatus}`)}
                  tone={props.valuesStatus === 'loading' ? 'default' : 'destructive'}
                />
              ) : null}
              <View style={[styles.values, { borderColor: palette.border }]}>
                <ValueRow
                  first
                  label={t('banking.keySetup.fields.environment')}
                  value={t('banking.keySetup.fields.production')}
                  hint={t('banking.keySetup.create.productionMessage')}
                />
                {props.values.map(({ field, value }) => {
                  const label = t(`banking.keySetup.fields.${field}`)
                  return (
                    <ValueRow
                      key={field}
                      label={label}
                      value={value}
                      copied={copyState.copied.has(field) && copyState.failed !== field}
                      copiedText={t('banking.keySetup.copied')}
                      copyLabel={t('banking.keySetup.copyValue', { field: label })}
                      onCopy={() => copy(field, value)}
                      status={copyState.failed === field ? t('banking.keySetup.copyFailed') : null}
                    />
                  )
                })}
                <ValueRow
                  label={t('banking.keySetup.create.keyChoiceLabel')}
                  value={'Generate outside the browser and import public certificate'}
                  hint={t('banking.keySetup.create.keyChoiceHint')}
                />
                {pem ? (
                  <ValueRow
                    label={'Public certificate in PEM format'}
                    value={'-----BEGIN CERTIFICATE-----\u2026'}
                    copied={copyState.copied.has('certificate') && copyState.failed !== 'certificate'}
                    copiedText={t('banking.keySetup.copied')}
                    copyLabel={t('banking.keySetup.create.copyCertificate')}
                    onCopy={() => copy('certificate', pem)}
                    status={copyState.failed === 'certificate' ? t('banking.keySetup.create.copyCertificateFailed') : null}
                  />
                ) : null}
              </View>
              {!pem && props.pendingExpiresAt ? (
                <Text tone="muted" variant="meta">{t('banking.keySetup.create.pendingNotice', { date: formatDate(props.pendingExpiresAt) })}</Text>
              ) : null}
              {replaceOnPage ? replaceCertificate : null}
              <Text variant="body">{t('banking.keySetup.create.register')}</Text>
              {continueButton(t('banking.keySetup.create.done'))}
            </>
          ) : null}

          {stepsShown && step === ENABLE_BANKING_SETUP_STEP.activate ? (
            <>
              {troubleshooting ?? (refused ? explainedFailure(
                t('banking.keySetup.activate.refused.title'),
                [t('banking.keySetup.activate.refused.unfinished'), t('banking.keySetup.activate.refused.requested'), t('banking.keySetup.activate.refused.linking')],
                <Text variant="meta">{t('banking.keySetup.activate.refused.then')}</Text>,
              ) : null)}
              {alternative}
              <Text variant="body">{t('banking.keySetup.activate.body')}</Text>
              <Text tone="muted" variant="meta">{t('banking.keySetup.activate.warning')}</Text>
              {failureNotice}
              {visitThenContinue(ENABLE_BANKING_APPLICATIONS_URL, t('banking.keySetup.activate.done'))}
            </>
          ) : null}

          {stepsShown && step === ENABLE_BANKING_SETUP_STEP.applicationId ? (
            <>
              <Text variant="body">{t('banking.keySetup.applicationId.body')}</Text>
              <SettingsField label={t('banking.keySetup.applicationId.label')}>
                <View style={styles.inputRow}>
                  <View style={styles.inputGrow}>
                    <SettingsInput
                      accessibilityLabel={t('banking.keySetup.applicationId.label')}
                      autoCapitalize="none"
                      autoComplete="off"
                      autoCorrect={false}
                      editable={!props.activating && !props.retrying}
                      importantForAutofill="no"
                      onChangeText={editId}
                      placeholder={t('banking.keySetup.applicationId.placeholder')}
                      spellCheck={false}
                      testID="enable-banking-application-id"
                      value={applicationId}
                    />
                  </View>
                  <Button
                    disabled={props.activating || props.retrying}
                    icon="clipboard-paste"
                    label={t('banking.keySetup.applicationId.paste')}
                    onPress={async () => {
                      const pasted = await props.onReadClipboard()
                      const extracted = pasted ? extractApplicationId(pasted) : null
                      if (extracted) {
                        editId(extracted)
                      } else if (pasted) {
                        invalidId(pasted)
                      } else {
                        setNotice(t('banking.keySetup.applicationId.pasteEmpty'))
                      }
                    }}
                    variant="outline"
                  />
                </View>
                {notice ? <Text accessibilityRole="alert" tone="destructive" variant="label">{notice}</Text> : null}
              </SettingsField>
              {codeField}
              {props.retrying ? (
                <SettingsNotice
                  action={<Button label={t('banking.keySetup.applicationId.stopRetrying')} onPress={props.onStopRetrying ?? (() => undefined)} size="sm" variant="outline" />}
                  message={t('banking.keySetup.applicationId.retrying')}
                />
              ) : null}
              {troubleshooting ?? (failure?.reason === 'application-not-found' ? explainedFailure(
                t('banking.keySetup.applicationId.notFound.title'),
                [
                  t('banking.keySetup.applicationId.notFound.id'),
                  // "Copy or share it again below" only when there is a certificate to copy.
                  pem
                    ? `${t('banking.keySetup.applicationId.notFound.certificate')} ${t('banking.keySetup.applicationId.notFound.certificateAgain')}`
                    : t('banking.keySetup.applicationId.notFound.certificate'),
                  t('banking.keySetup.applicationId.notFound.production'),
                ],
                <View style={styles.group}>
                  {pem ? (
                    <>
                      <Button icon="copy" label={t('banking.keySetup.create.copyCertificate')} onPress={() => copy('certificate', pem)} variant="outline" />
                      <Button icon="share" label={t('banking.keySetup.create.shareCertificate')} onPress={share} variant="outline" />
                      {copiedLine('certificate')}
                      {shareFailedNotice}
                    </>
                  ) : null}
                  {/* Registered with "Generate in the browser", the application has the key in that
                      file, not this certificate: it works as it is, with no bank to link again. */}
                  <Text variant="meta">{t('banking.keySetup.applicationId.notFound.pem')}</Text>
                  {ownKeyButton('outline')}
                </View>,
              ) : null)}
              {alternative}
              {failureNotice}
              <View style={styles.actions}>
                <Button
                  block
                  disabled={applicationId.trim().length === 0 || props.retrying}
                  label={t(props.activating ? 'banking.keySetup.applicationId.submitting' : retry ? 'banking.keySetup.applicationId.retry' : 'banking.keySetup.applicationId.submit')}
                  loading={props.activating}
                  onPress={() => {
                    // The first UUID in the field is the ID; without one, nothing is sent.
                    const extracted = extractApplicationId(applicationId)
                    if (!extracted) {
                      invalidId(applicationId)
                      return
                    }
                    setNotice(null)
                    setApplicationId(extracted)
                    const totp = code()
                    setTotpCode('')
                    chooseRecovery('retry')
                    props.onActivate(extracted, totp)
                  }}
                />
                {openEnableBanking(ENABLE_BANKING_APPLICATIONS_URL, 'outline')}
              </View>
            </>
          ) : null}

          {stepsShown ? (
            <Button disabled={busy || props.retrying} label={t('banking.keySetup.options.action')} onPress={() => setOptionsOpen(true)} variant="ghost" />
          ) : null}
        </View>
      </FormScrollView>
      <Sheet
        closeLabel={t('common.close')}
        onClose={() => setOptionsOpen(false)}
        testID="enable-banking-setup-options"
        title={t('banking.keySetup.options.action')}
        visible={stepsShown && optionsOpen}
      >
        <NoAccountOptionList options={options} />
        {shareFailedNotice}
        {props.handoff ? <BankKeyHandoffAction handoff={props.handoff} step={step} /> : null}
        {creating && pem && !replaceOnPage ? replaceCertificate : null}
        <Text tone="muted" variant="label">
          {t('banking.keySetup.options.resume')}
          {props.pendingExpiresAt ? ` ${t('banking.keySetup.options.keptUntil', { date: formatDate(props.pendingExpiresAt) })}` : ''}
        </Text>
      </Sheet>
    </SafeAreaView>
  )
}

/** One Control Panel value: its label, the value in Mono (selectable), and a copy button. */
function ValueRow({ first = false, label, value, hint = null, copied = false, copiedText, copyLabel, onCopy, status = null }: {
  first?: boolean
  label: string
  value: string
  /** A line under the value saying what it is, where the label alone doesn't. */
  hint?: string | null
  /** Copied on this visit to the step: the tick stays, with the words beside it. */
  copied?: boolean
  copiedText?: string
  copyLabel?: string
  onCopy?: () => void
  status?: string | null
}) {
  const palette = usePalette()
  return (
    <View style={[styles.valueRow, first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}>
      <View style={styles.valueText}>
        <Text tone="muted" variant="label">{label}</Text>
        <Text selectable variant="amountSmall">{value}</Text>
        {hint ? <Text tone="muted" variant="label">{hint}</Text> : null}
        {status ? <Text accessibilityRole="alert" tone="destructive" variant="label">{status}</Text> : null}
        {!status && copied && copiedText ? <Text tone="muted" variant="label">{copiedText}</Text> : null}
      </View>
      {onCopy && copyLabel ? (
        <Button icon={copied ? 'check' : 'copy'} label={copyLabel} onPress={onCopy} size="icon" variant="outline" />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding },
  page: {
    ...pageColumn,
    flexGrow: 1,
    gap: themeTokens.layout.blockGap,
  },
  group: { gap: themeTokens.spacing[2] },
  values: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden' },
  valueRow: {
    minHeight: themeTokens.touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[3],
    paddingHorizontal: themeTokens.spacing[4],
    paddingVertical: themeTokens.spacing[3],
  },
  valueText: { flex: 1, gap: themeTokens.spacing[1] },
  inputRow: { flexDirection: 'row', gap: themeTokens.spacing[2], alignItems: 'center' },
  inputGrow: { flex: 1 },
  // At the foot of a short step, where the screens before it have theirs; after the content of a long one.
  actions: { gap: themeTokens.spacing[2], marginTop: 'auto' },
})
