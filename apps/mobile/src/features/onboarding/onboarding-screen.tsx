import type { OnboardingGoal } from '@wondermoney/shared/onboarding-goals'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Image, Pressable, ScrollView, StyleSheet, useColorScheme, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { Icon, type IconName } from '@/components/ui/icon'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { NoAccountOptionList } from '@/features/accounts/no-account-options'
import { ExampleDataOption } from '@/features/example-data/example-data-option'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'
import { GoalOptions, IconTile, toneColor, type Tone, useGoalsDraft } from './goal-options'
import type { OnboardingAccountOrigin } from './onboarding-account-origin'
import type { OnboardingProgress, OnboardingStep } from './onboarding-progress'
import type { OnboardingJourneyView } from './onboarding-view-model'
import type { CompleteOnboardingFailure } from './use-complete-onboarding'

export type OnboardingCompletionFailure = Exclude<CompleteOnboardingFailure, 'access' | 'cancelled'>

type Step = OnboardingStep
const ALL_STEPS: readonly Step[] = ['welcome', 'goals', 'privacy', 'account']
// After the signed-out intro (#799) covered welcome, goals and privacy, only the account is left.
const AFTER_INTRO: readonly Step[] = ['account']

export type OnboardingScreenProps = Readonly<{
  state: { status: 'loading' } | { status: 'invalid-id' } | { status: 'invalid-response' } | { status: 'error' } | { status: 'access-transition' } | { status: 'loaded'; view: OnboardingJourneyView }
  pending: boolean
  /** Why the last skip/complete attempt failed, or null. */
  completionFailure?: OnboardingCompletionFailure | null
  outcome: 'idle' | 'skip' | 'connect-bank'
  onSkip: () => void | Promise<void>
  onConnectBank: () => void | Promise<void>
  /** Opens the manual-account screen, saying which view its Back returns to. */
  onCreateAccount: (from: OnboardingAccountOrigin) => void | Promise<void>
  /** "Import a statement" after skipping the bank: an account to import into, then the import. */
  onImportStatement: (from?: OnboardingAccountOrigin) => void | Promise<void>
  onRetry: () => void | Promise<void>
  /** Where the journey opens when coming back from the manual-account screen; absent, at the start. */
  resumeAt?: OnboardingAccountOrigin
  /** Whether the server stores files: without it a statement upload fails, so no import is offered. */
  importAvailable?: boolean
  /** The signed-out intro was finished before sign-up: open on the account step, alone. */
  afterIntro?: boolean
  /** The goals step was left with Continue: save the chosen goals on the account. */
  onGoalsChosen?: (goals: readonly OnboardingGoal[]) => void
  /** The goals the account already holds, which the goals step starts from; undefined until known. */
  accountGoals?: readonly string[]
  /** The intro's answer this person may see, which the goals step falls back on without account goals. */
  introGoals?: readonly OnboardingGoal[]
  /** Where this person was when the app lock covered the journey; it wins over the start. */
  progress?: OnboardingProgress
  onProgress?: (progress: OnboardingProgress) => void
}>

export function OnboardingScreen({ state, pending, completionFailure = null, onSkip, onConnectBank, onCreateAccount, onImportStatement, onRetry, resumeAt, importAvailable = false, afterIntro = false, onGoalsChosen, accountGoals, introGoals, progress, onProgress }: OnboardingScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (state.status === 'access-transition') return null
  if (state.status === 'loading' || state.status === 'invalid-id') {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
        <OnboardingHeader />
        <View accessible accessibilityLabel={t('onboarding.loading')} accessibilityRole="progressbar" style={styles.loading}>
          <View style={[styles.skeleton, { width: '100%', height: 2, backgroundColor: palette.muted }]} />
          <View style={[styles.skeleton, { width: '80%', height: 32, backgroundColor: palette.muted }]} />
          <View style={[styles.skeleton, { width: '100%', height: 20, backgroundColor: palette.muted }]} />
          <View style={[styles.skeleton, { width: '90%', height: 20, backgroundColor: palette.muted }]} />
        </View>
      </SafeAreaView>
    )
  }
  if (state.status === 'error' || state.status === 'invalid-response') {
    const invalid = state.status === 'invalid-response'
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
        <OnboardingHeader />
        <View style={styles.centered}>
          <Text accessibilityRole="header" variant="welcome">{t(invalid ? 'onboarding.invalidResponse.title' : 'onboarding.error.title')}</Text>
          <Text tone="muted" variant="meta">{t(invalid ? 'onboarding.invalidResponse.message' : 'onboarding.error.message')}</Text>
          <Button label={t('common.retry')} onPress={() => void onRetry()} />
        </View>
      </SafeAreaView>
    )
  }
  return <OnboardingJourney palette={palette} view={state.view} pending={pending} completionFailure={completionFailure} onSkip={onSkip} onConnectBank={onConnectBank} onCreateAccount={onCreateAccount} onImportStatement={onImportStatement} resumeAt={resumeAt} importAvailable={importAvailable} afterIntro={afterIntro} onGoalsChosen={onGoalsChosen} accountGoals={accountGoals} introGoals={introGoals} progress={progress} onProgress={onProgress} />
}

/**
 * Web's first-run shell (`FirstRunOnboardingShell`): a 56pt bar with the wordmark and a
 * hairline, a segmented progress line with "Step n of N" and the step's name, the step,
 * and a footer bar with Back on the left and the step's action on the right.
 */
function OnboardingHeader({ action }: { action?: React.ReactNode }) {
  const palette = usePalette()
  const dark = useColorScheme() === 'dark'
  return (
    <View style={[styles.header, { borderBottomColor: palette.border }]}>
      <Image
        accessible={false}
        resizeMode="contain"
        source={dark ? require('@/assets/images/wondermoney-logo-dark.png') : require('@/assets/images/wondermoney-logo.png')}
        style={styles.logo}
      />
      {action}
    </View>
  )
}

const WELCOME_FACTS: readonly { key: 'connected' | 'readOnly' | 'netWorth'; icon: IconName; tone: Tone }[] = [
  { key: 'connected', icon: 'layers', tone: 'violet' },
  { key: 'readOnly', icon: 'shield-check', tone: 'slate' },
  { key: 'netWorth', icon: 'trending-up', tone: 'green' },
]

function OnboardingJourney({ palette, view, pending, completionFailure, onSkip, onConnectBank, onCreateAccount, onImportStatement, resumeAt, importAvailable, afterIntro, onGoalsChosen, accountGoals, introGoals, progress, onProgress }: { palette: Palette; view: OnboardingJourneyView; pending: boolean; completionFailure: OnboardingCompletionFailure | null; onSkip: () => void | Promise<void>; onConnectBank: () => void | Promise<void>; onCreateAccount: (from: OnboardingAccountOrigin) => void | Promise<void>; onImportStatement: (from?: OnboardingAccountOrigin) => void | Promise<void>; resumeAt?: OnboardingAccountOrigin; importAvailable: boolean; afterIntro: boolean; onGoalsChosen?: (goals: readonly OnboardingGoal[]) => void; accountGoals?: readonly string[]; introGoals?: readonly OnboardingGoal[]; progress?: OnboardingProgress; onProgress?: (progress: OnboardingProgress) => void }) {
  const { t } = useTranslation()
  const STEPS = afterIntro ? AFTER_INTRO : ALL_STEPS
  const [step, setStep] = useState<Step>(resumeAt || afterIntro ? 'account' : progress?.step ?? 'welcome')
  const viewedStepsRef = useRef(new Set<Step>())
  // Web's no-bank choice (`FirstRunAccountStep`, mode `choice`): skipping on the account step
  // offers importing a statement or adding an account by hand before finishing without one.
  const [noBank, setNoBank] = useState(progress?.noBank ?? resumeAt === 'no-bank')
  const [goals, toggleGoal, ticks] = useGoalsDraft(accountGoals, introGoals, progress?.goals)
  useEffect(() => {
    if (viewedStepsRef.current.has(step)) return
    viewedStepsRef.current.add(step)
    captureAnalyticsEvent('onboarding_step_viewed', { step })
  }, [step])
  useEffect(() => { onProgress?.({ step, noBank, goals: ticks }) }, [noBank, onProgress, step, ticks])
  const index = STEPS.indexOf(step)

  const next = () => {
    if (step === 'goals') onGoalsChosen?.(goals)
    if (index < STEPS.length - 1) setStep(STEPS[index + 1])
  }
  const back = () => { if (noBank) setNoBank(false); else if (index > 0) setStep(STEPS[index - 1]) }
  const finish = () => {
    if (pending) return
    captureAnalyticsEvent('onboarding_step_skipped', { step })
    // The intro's answer kept on the phone is left to `useOnboardingGoalsUpload`, which claimed it
    // for this person and forgets it once the account holds goals (or on sign-out): skipping
    // before that upload ran would otherwise lose it. The ticks made here were never written to
    // the phone.
    void onSkip()
  }
  const accountStep = step === 'account'
  const skip = () => { if (accountStep && view.createAccountActionAvailable) setNoBank(true); else finish() }
  const copyKey = noBank ? 'noBank' : step
  const title = t(`onboarding.firstRun.${copyKey}.headline`)
  // `privacy` makes its case through its own points; its description was a
  // restatement of the list sitting directly underneath it.
  const NO_DESCRIPTION = '\u0000'
  const resolvedDescription = t(`onboarding.firstRun.${copyKey}.description`, { defaultValue: NO_DESCRIPTION })
  const description = resolvedDescription === NO_DESCRIPTION ? '' : resolvedDescription

  return <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
    <OnboardingHeader
      action={view.skipActionAvailable && !noBank ? (
        <Button accessibilityLabel={t('onboarding.firstRun.skip')} disabled={pending} label={t('onboarding.firstRun.skip')} onPress={skip} size="sm" variant="ghost" />
      ) : null}
    />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"><View style={styles.page}>
      {completionFailure ? (
        <View accessible accessibilityLabel={t(`onboarding.completeFailure.${completionFailure}`)} accessibilityRole="alert" style={[styles.failure, { borderColor: palette.destructiveText }]}>
          <Text tone="destructive" variant="meta">{t(`onboarding.completeFailure.${completionFailure}`)}</Text>
        </View>
      ) : null}

      {STEPS.length > 1 ? <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: STEPS.length, now: index + 1 }} style={styles.progress}>
        <View style={styles.segmentRail}>
          {STEPS.map((item, position) => <View key={item} style={[styles.segment, { backgroundColor: position <= index ? palette.primary : palette.border }]} />)}
        </View>
        <View style={styles.progressText}>
          <Text tone="muted" variant="label">{t('onboarding.firstRun.progress', { current: index + 1, total: STEPS.length })}</Text>
          <Text style={styles.stepLabel} variant="label">{t(`onboarding.firstRun.stepLabels.${step}`)}</Text>
        </View>
      </View> : null}

      <View style={styles.intro}>
        <Text accessibilityRole="header" variant="welcome">{title}</Text>
        {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
      </View>

      {step === 'welcome' ? (
        <View style={styles.facts}>
          {WELCOME_FACTS.map((fact) => (
            <View key={fact.key} style={styles.fact}>
              <IconTile color={toneColor(palette, fact.tone)} icon={fact.icon} />
              <View style={styles.factText}>
                <Text variant="metaStrong">{t(`onboarding.firstRun.facts.${fact.key}.title`)}</Text>
                <Text tone="muted" variant="meta">{t(`onboarding.firstRun.facts.${fact.key}.description`)}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {step === 'goals' ? <GoalOptions goals={goals} onToggle={toggleGoal} /> : null}

      {step === 'privacy' ? (
        <View style={styles.facts}>
          {(['readOnly', 'bankAuth', 'revoke'] as const).map((item) => (
            <View key={item} style={styles.fact}>
              <IconTile color={palette.mutedForeground} icon={item === 'readOnly' ? 'shield-check' : item === 'bankAuth' ? 'landmark' : 'x'} />
              <Text style={styles.factText} variant="meta">{t(`onboarding.firstRun.privacy.points.${item}`)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {noBank ? (
        <NoAccountOptionList
          options={[
            // Without file storage the upload fails, after the account it goes into was created.
            ...(importAvailable ? [{ key: 'import', icon: 'file-text' as const, label: t('onboarding.firstRun.noBank.import'), hint: t('onboarding.firstRun.noBank.importHint'), disabled: pending, onPress: () => void onImportStatement('no-bank') }] : []),
            { key: 'manual', icon: 'pencil', label: t('onboarding.firstRun.noBank.manual'), hint: t('onboarding.firstRun.noBank.manualHint'), disabled: pending, onPress: () => void onCreateAccount('no-bank') },
          ]}
          testID="onboarding-no-bank"
        />
      ) : null}

      {accountStep && !noBank ? (
        <NoAccountOptionList
          options={[
            { key: 'manual', icon: 'pencil', label: t('onboarding.firstRun.account.manualCta'), disabled: pending || !view.createAccountActionAvailable, onPress: () => void onCreateAccount('account') },
            ...(importAvailable && view.createAccountActionAvailable ? [{ key: 'import', icon: 'file-text' as const, label: t('onboarding.firstRun.noBank.import'), hint: t('onboarding.firstRun.noBank.importHint'), disabled: pending, onPress: () => void onImportStatement('account') }] : []),
          ]}
        />
      ) : null}

      {/* Below every real way in, on the account step and on its no-bank choice. */}
      {accountStep ? <ExampleDataOption source="first_run" /> : null}
    </View></ScrollView>

    <View style={[styles.footer, { borderTopColor: palette.border, backgroundColor: palette.background }]}>
      {index > 0 ? (
        <Pressable accessibilityLabel={t('onboarding.firstRun.back')} accessibilityRole="button" hitSlop={4} onPress={back} style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
          <Icon color={palette.mutedForeground} name="arrow-left" />
          <Text tone="muted" variant="metaStrong">{t('onboarding.firstRun.back')}</Text>
        </Pressable>
      ) : null}
      <View style={styles.spacer} />
      {noBank ? (
        <Button
          accessibilityLabel={t('onboarding.firstRun.noBank.skip')}
          disabled={pending || !view.skipActionAvailable}
          label={t('onboarding.firstRun.noBank.skip')}
          onPress={finish}
          variant="ghost"
        />
      ) : accountStep ? (
        <Button
          accessibilityLabel={t('onboarding.firstRun.account.cta')}
          disabled={pending || !view.primaryActionAvailable}
          label={t('onboarding.firstRun.account.cta')}
          onPress={() => void onConnectBank()}
        />
      ) : (
        <Button
          disabled={step === 'goals' && goals.length === 0}
          label={t(`onboarding.firstRun.${step}.cta`, { defaultValue: t('onboarding.firstRun.continue') })}
          onPress={next}
        />
      )}
    </View>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: themeTokens.layout.screenPadding,
    borderBottomWidth: 1,
  },
  logo: { width: 87, height: 32 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingTop: themeTokens.spacing[6] },
  page: { ...pageColumn, gap: themeTokens.spacing[6] },
  progress: { gap: themeTokens.spacing[2] },
  segmentRail: { flexDirection: 'row', gap: themeTokens.spacing[1] },
  segment: { flex: 1, height: 2 },
  progressText: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[4] },
  stepLabel: { fontWeight: '500' },
  intro: { gap: themeTokens.spacing[2] },
  facts: { gap: themeTokens.spacing[4] },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: themeTokens.spacing[3] },
  factText: { flex: 1, minWidth: 0, gap: 2 },
  footer: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[2],
    paddingHorizontal: themeTokens.layout.screenPadding,
    paddingVertical: themeTokens.spacing[2],
    borderTopWidth: 1,
  },
  back: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], paddingHorizontal: themeTokens.spacing[3] },
  spacer: { flex: 1 },
  pressed: { opacity: 0.72 },
  loading: { flex: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[6] },
  skeleton: { maxWidth: '100%', borderRadius: themeTokens.radius.sm },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'flex-start', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  failure: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3] },
})
