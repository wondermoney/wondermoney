import { ONBOARDING_GOAL_IDS, type OnboardingGoal } from '@wondermoney/shared/onboarding-goals'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { AuthLink, AuthLogo } from '@/features/auth/auth-form-styles'
import { externalDestinations } from '@/features/more/link-policy'
import { openApprovedExternalOrAlert } from '@/features/more/open-external'
import { GoalOptions, IconTile } from '@/features/onboarding/goal-options'
import { formatMoneyForDisplay } from '@/lib/formatters/money-display'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * What a signed-out person sees first (#799): the app before the account. Welcome, two short
 * steps on what it does and how it treats your data, the goals question, then "Save your setup",
 * where the account is asked for. Skip on any middle step goes straight there.
 *
 * Everything on these steps is an example and says so; nothing here talks to the server except
 * the sign-up buttons the route passes in (`saveActions`).
 */

export type IntroStep = 'welcome' | 'budget' | 'privacy' | 'goals' | 'save'
const STEPS: readonly IntroStep[] = ['welcome', 'budget', 'privacy', 'goals', 'save']
/** The steps with a progress line: the ones between welcome and the account. */
const TOUR: readonly IntroStep[] = ['budget', 'privacy', 'goals']

export type IntroScreenProps = Readonly<{
  goals: readonly OnboardingGoal[]
  onToggleGoal: (goal: OnboardingGoal) => void
  /** "I already have an account". */
  onSignIn: () => void
  /** Called once each time "Save your setup" opens, before any sign-up button can be pressed. */
  onReachSave?: () => void
  /** Apple, Google and email sign-up, composed by the route. */
  saveActions: ReactNode
  /** "Not ready? Explore with sample data", when the server offers the demo. */
  demoAction?: ReactNode
  initialStep?: IntroStep
  /**
   * Whether this screen is the one showing. Android's back button walks the steps only then: a
   * sign-up or sign-in pushed over the intro must get the press, not the hidden intro.
   */
  focused?: boolean
}>

export function IntroScreen({ goals, onToggleGoal, onSignIn, onReachSave, saveActions, demoAction, initialStep = 'welcome', focused = true }: IntroScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [step, setStep] = useState<IntroStep>(initialStep)
  const viewedStepsRef = useRef(new Set<IntroStep>())
  const index = STEPS.indexOf(step)

  useEffect(() => {
    if (!viewedStepsRef.current.has(step)) {
      viewedStepsRef.current.add(step)
      captureAnalyticsEvent('onboarding_step_viewed', { step })
    }
    if (step === 'save') onReachSave?.()
    // Only on arrival at the step, not on every render of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  // Android's back button walks the steps before it leaves the app.
  useEffect(() => {
    if (index === 0 || !focused) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setStep(STEPS[index - 1])
      return true
    })
    return () => subscription.remove()
  }, [index, focused])

  const next = () => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)])
  const back = () => setStep(STEPS[Math.max(index - 1, 0)])

  if (step === 'welcome') {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <AuthLogo />
          <NetWorthExample />
          <View style={styles.grow} />
          <View style={styles.intro}>
            <Text accessibilityRole="header" variant="welcome">{t('auth.intro.welcome.headline')}</Text>
            <Text tone="muted" variant="body">{t('auth.intro.welcome.description')}</Text>
          </View>
          <View style={styles.actions}>
            <Button block label={t('auth.intro.welcome.start')} onPress={next} />
            <Button block label={t('auth.intro.welcome.haveAccount')} onPress={onSignIn} variant="ghost" />
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }

  const tourIndex = TOUR.indexOf(step)
  const onSave = step === 'save'

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <View style={styles.bar}>
        <Pressable
          accessibilityLabel={t('auth.intro.back')}
          accessibilityRole="button"
          hitSlop={8}
          onPress={back}
          style={({ pressed }) => [styles.barButton, pressed && styles.pressed]}
        >
          <Icon color={palette.foreground} name="arrow-left" size={themeTokens.size.icon} />
        </Pressable>
        {tourIndex >= 0 ? (
          <View
            accessible
            accessibilityLabel={t('auth.intro.progress', { current: tourIndex + 1, total: TOUR.length })}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 1, max: TOUR.length, now: tourIndex + 1 }}
            style={styles.progress}
          >
            {TOUR.map((item, position) => (
              <View key={item} style={[styles.segment, { backgroundColor: position <= tourIndex ? palette.primary : palette.border }]} />
            ))}
          </View>
        ) : <View style={styles.grow} />}
        {onSave ? <View style={styles.barButton} /> : (
          <Button
            label={t('auth.intro.skip')}
            onPress={() => {
              captureAnalyticsEvent('onboarding_step_skipped', { step })
              setStep('save')
            }}
            size="sm"
            variant="ghost"
          />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step === 'budget' ? <BudgetExample /> : null}

        {step === 'privacy' ? (
          <>
            <Text accessibilityRole="header" variant="welcome">{t('onboarding.firstRun.privacy.headline')}</Text>
            <View style={styles.points}>
              {PRIVACY_POINTS.map((point) => (
                <View key={point.key} style={styles.point}>
                  <IconTile color={palette.primary} icon={point.icon} />
                  <Text style={styles.pointText} variant="meta">{t(point.key)}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {step === 'goals' ? (
          <>
            <View style={styles.intro}>
              <Text accessibilityRole="header" variant="welcome">{t('onboarding.firstRun.goals.headline')}</Text>
              <Text tone="muted" variant="meta">{t('onboarding.firstRun.goals.description')}</Text>
            </View>
            <GoalOptions goals={goals} onToggle={onToggleGoal} />
          </>
        ) : null}

        {onSave ? (
          <>
            <View style={styles.intro}>
              <Text accessibilityRole="header" variant="welcome">{t('auth.intro.save.headline')}</Text>
              <Text tone="muted" variant="body">{t('auth.intro.save.description')}</Text>
            </View>
            <ChosenGoals goals={goals} />
          </>
        ) : null}

        <View style={styles.grow} />

        {step === 'budget' ? (
          <View style={styles.intro}>
            <Text accessibilityRole="header" variant="welcome">{t('auth.intro.budget.headline')}</Text>
            <Text tone="muted" variant="body">{t('auth.intro.budget.description')}</Text>
          </View>
        ) : null}

        {onSave ? (
          <>
            <View style={styles.actions}>{saveActions}</View>
            <View style={styles.terms}>
              <Text tone="muted" variant="meta">{t('auth.intro.save.termsBefore')}</Text>
              <AuthLink label={t('auth.signup.termsLink')} onPress={() => void openApprovedExternalOrAlert(externalDestinations.terms, t)} />
              <Text tone="muted" variant="meta">{t('auth.intro.save.termsBetween')}</Text>
              <AuthLink label={t('auth.signup.privacyLink')} onPress={() => void openApprovedExternalOrAlert(externalDestinations.privacy, t)} />
              <Text tone="muted" variant="meta">{t('auth.intro.save.termsAfter')}</Text>
            </View>
            {demoAction}
          </>
        ) : (
          <Button block label={t('auth.intro.continue')} onPress={next} />
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const PRIVACY_POINTS: readonly { key: string; icon: IconName }[] = [
  { key: 'onboarding.firstRun.privacy.points.readOnly', icon: 'eye' },
  { key: 'onboarding.firstRun.privacy.points.bankAuth', icon: 'landmark' },
  { key: 'onboarding.firstRun.privacy.points.revoke', icon: 'rotate-ccw' },
  { key: 'auth.intro.privacy.openSource', icon: 'code' },
]

/**
 * The figures on the example cards, in the reader's language and euros. Never masked: they are
 * examples shown before there is an account, so privacy mode has nothing to hide.
 */
function useExampleMoney() {
  const { i18n } = useTranslation()
  return (value: number) => formatMoneyForDisplay(value, { locale: i18n.language, currency: 'EUR' }, false)
}

/** An example of Home's net worth figure: what the app is for, before anything is asked. */
function NetWorthExample() {
  const { t } = useTranslation()
  const palette = usePalette()
  const money = useExampleMoney()
  const rows = [
    { key: 'everyday', value: 2318.4 },
    { key: 'savings', value: 12500 },
    { key: 'etf', value: 33391.95 },
  ] as const
  return (
    <View style={[styles.card, { borderColor: palette.border }]}>
      <CardHead label={t('auth.intro.welcome.netWorth')} />
      <Text variant="figure">{money(48210.35)}</Text>
      <Text tone="success" variant="amountSmall">{t('auth.intro.welcome.thisMonth', { amount: `+${money(1204.1)}` })}</Text>
      <View style={styles.rows}>
        {rows.map((row) => (
          <View key={row.key} style={[styles.row, { borderTopColor: palette.border }]}>
            <Text variant="meta">{t(`auth.intro.welcome.accounts.${row.key}`)}</Text>
            <Text variant="amount">{money(row.value)}</Text>
          </View>
        ))}
      </View>
    </View>
  )
}

/** An example month of budget categories, one of them over. */
function BudgetExample() {
  const { t } = useTranslation()
  const palette = usePalette()
  const money = useExampleMoney()
  const lines = [
    { key: 'groceries', spent: 312, planned: 400 },
    { key: 'eatingOut', spent: 148, planned: 120 },
    { key: 'transport', spent: 64, planned: 90 },
    { key: 'subscriptions', spent: 41, planned: 45 },
  ] as const
  return (
    <View style={[styles.card, { borderColor: palette.border }]}>
      <CardHead label={t('auth.intro.budget.title')} />
      <View style={styles.budget}>
        {lines.map((line) => {
          const over = line.spent > line.planned
          return (
            <View key={line.key} style={styles.budgetLine}>
              <View style={styles.budgetText}>
                <Text variant="meta">{t(`auth.intro.budget.categories.${line.key}`)}</Text>
                <Text tone={over ? 'destructive' : 'muted'} variant="amountSmall">
                  {t('auth.intro.budget.of', { spent: money(line.spent), planned: money(line.planned) })}
                </Text>
              </View>
              <View style={[styles.track, { backgroundColor: palette.muted }]}>
                <View style={[styles.fill, { width: `${Math.min(100, (line.spent / line.planned) * 100)}%`, backgroundColor: over ? palette.destructive : palette.primary }]} />
              </View>
            </View>
          )
        })}
      </View>
    </View>
  )
}

function CardHead({ label }: { label: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.cardHead}>
      <Text tone="muted" variant="label">{label}</Text>
      <View style={[styles.tag, { borderColor: palette.border }]}>
        <Text tone="muted" variant="label">{t('auth.intro.welcome.example')}</Text>
      </View>
    </View>
  )
}

function ChosenGoals({ goals }: { goals: readonly OnboardingGoal[] }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const chosen = ONBOARDING_GOAL_IDS.filter((goal) => goals.includes(goal))
  if (chosen.length === 0) return null
  return (
    <View style={styles.chips}>
      {chosen.map((goal) => (
        <View key={goal} style={[styles.chip, { borderColor: palette.border }]}>
          <Text variant="label">{t(`onboarding.firstRun.goals.options.${goal}`)}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 512,
    alignSelf: 'center',
    gap: themeTokens.spacing[6],
    paddingHorizontal: themeTokens.spacing[6],
    paddingVertical: themeTokens.spacing[6],
  },
  grow: { flex: 1 },
  intro: { gap: themeTokens.spacing[2] },
  actions: { gap: themeTokens.spacing[3] },
  bar: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[4],
    paddingHorizontal: themeTokens.layout.screenPadding,
  },
  barButton: { minWidth: themeTokens.touchTarget.minimum, minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center' },
  progress: { flex: 1, flexDirection: 'row', gap: themeTokens.spacing[1], maxWidth: 160, alignSelf: 'center', marginHorizontal: 'auto' },
  segment: { flex: 1, height: 3, borderRadius: 2 },
  pressed: { opacity: 0.72 },
  card: { borderWidth: 1, borderRadius: themeTokens.radius.xl, padding: themeTokens.spacing[4], gap: themeTokens.spacing[1] },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: themeTokens.spacing[1] },
  tag: { borderWidth: 1, borderRadius: themeTokens.radius.sm, paddingHorizontal: themeTokens.spacing[2], paddingVertical: 2 },
  rows: { marginTop: themeTokens.spacing[3] },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[3], borderTopWidth: 1, paddingVertical: themeTokens.spacing[2] },
  budget: { gap: themeTokens.spacing[4], marginTop: themeTokens.spacing[2] },
  budgetLine: { gap: themeTokens.spacing[2] },
  budgetText: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  points: { gap: themeTokens.spacing[4] },
  point: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  pointText: { flex: 1, minWidth: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[1] },
  terms: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: themeTokens.spacing[1] },
})
