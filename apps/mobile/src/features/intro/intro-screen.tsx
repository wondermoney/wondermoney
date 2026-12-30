import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { AuthLink, AuthLogo } from '@/features/auth/auth-form-styles'
import { externalDestinations } from '@/features/more/link-policy'
import { openApprovedExternalOrAlert } from '@/features/more/open-external'
import { formatMoneyForDisplay } from '@/lib/formatters/money-display'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { type Choice, GoalChoices, GoalLabel } from './goal-choices'
import { IntroSecurity } from './intro-security'

// Keep the existing analytics identifiers. The fourth step belongs to the signed-in journey.
const STEPS = ['welcome', 'goals', 'save'] as const
type IntroStep = typeof STEPS[number]
const TOTAL = STEPS.length + 1

export type IntroScreenProps = Readonly<{
  onSignIn: () => void
  /** Live Apple, Google, SSO and email actions, gated by the route. */
  saveActions: (goal: Choice | null) => ReactNode
  demoAction?: ReactNode
  /** A sign-up or sign-in pushed over the intro must get Android back presses. */
  focused?: boolean
}>

export function IntroScreen({ onSignIn, saveActions, demoAction, focused = true }: IntroScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  // These terms are wonder.money's, as on the sign-up form.
  const asksForTerms = useServerSwitch()?.usesDefaultServer !== false
  const [step, setStep] = useState<IntroStep>('welcome')
  const [goal, setGoal] = useState<Choice | null>(null)
  const [security, setSecurity] = useState(false)
  const viewed = useRef(new Set<IntroStep | 'privacy'>())
  const index = STEPS.indexOf(step)

  useEffect(() => {
    const current = security ? 'privacy' : step
    if (viewed.current.has(current)) return
    viewed.current.add(current)
    captureAnalyticsEvent('onboarding_step_viewed', { step: current })
  }, [security, step])

  useEffect(() => {
    if (!focused || security || index === 0) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setStep(STEPS[index - 1])
      return true
    })
    return () => subscription.remove()
  }, [index, focused, security])

  const choose = (choice: Choice | null) => {
    if (!choice) captureAnalyticsEvent('onboarding_step_skipped', { step: 'goals' })
    setGoal(choice)
    setStep('save')
  }

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: palette.background }]}>
      <View style={[styles.bar, { borderBottomColor: palette.border }]}>
        {step === 'welcome' ? <AuthLogo compact /> : (
          <Button
            icon="arrow-left"
            label={t('auth.intro.back')}
            onPress={() => setStep(STEPS[index - 1])}
            size="icon"
            style={styles.back}
            variant="ghost"
          />
        )}
        <Text
          accessible
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: TOTAL, now: index + 1 }}
          tone="muted"
          variant="label"
        >
          {t('auth.intro.progress', { current: index + 1, total: TOTAL })}
        </Text>
      </View>
      <ScrollView key={step} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step === 'welcome' ? (
          <>
            <NetWorthExample />
            <Heading title={t('auth.intro.welcome.headline')} description={t('auth.intro.welcome.description')} />
            <SecurityLink label={t('auth.intro.security.reassurance')} onPress={() => setSecurity(true)} />
            <View style={styles.actions}>
              <Button block label={t('auth.intro.welcome.start')} onPress={() => setStep('goals')} trailingIcon="arrow-right" />
              <Button block label={t('auth.intro.welcome.haveAccount')} onPress={onSignIn} variant="link" />
            </View>
          </>
        ) : null}
        {step === 'goals' ? (
          <>
            <Heading title={t('auth.intro.goals.headline')} description={t('auth.intro.goals.description')} />
            <GoalChoices onChoose={choose} />
          </>
        ) : null}
        {step === 'save' ? (
          <>
            <Heading title={t('auth.signup.title')} description={t(`auth.intro.save.next.${goal ?? 'exploring'}`)} />
            {goal ? (
              <View style={[styles.choice, { borderColor: palette.border, backgroundColor: palette.card }]}>
                <GoalLabel choice={goal} selected />
              </View>
            ) : null}
            <SecurityLink label={t('auth.intro.security.title')} onPress={() => setSecurity(true)} />
            <View style={styles.registration}>
              {saveActions(goal)}
              {asksForTerms ? (
                <View>
                  <Text align="center" tone="muted" variant="meta">{t('auth.intro.save.termsBefore')}</Text>
                  <View style={styles.terms}>
                    <AuthLink label={t('auth.signup.termsLink')} onPress={() => void openApprovedExternalOrAlert(externalDestinations.terms, t)} />
                    <Text tone="muted" variant="meta">{t('auth.intro.save.termsBetween')}</Text>
                    <AuthLink
                      accessibilityLabel={t('auth.signup.privacyLink')}
                      label={t('auth.signup.privacyLink') + t('auth.intro.save.termsAfter')}
                      onPress={() => void openApprovedExternalOrAlert(externalDestinations.privacy, t)}
                    />
                  </View>
                </View>
              ) : null}
              <Button block label={t('auth.intro.save.signIn')} onPress={onSignIn} variant="link" />
              {demoAction}
            </View>
          </>
        ) : null}
      </ScrollView>
      <IntroSecurity onClose={() => setSecurity(false)} visible={security} />
    </SafeAreaView>
  )
}

function Heading({ title, description }: { title: string; description: string }) {
  return (
    <View style={styles.intro}>
      <Text accessibilityRole="header" variant="welcome">{title}</Text>
      <Text tone="muted">{description}</Text>
    </View>
  )
}

function SecurityLink({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button icon="shield-check" label={label} onPress={onPress} trailingIcon="chevron-right" variant="link" />
}

/** Static illustration, independent of the person's own balances and privacy setting. */
function NetWorthExample() {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const money = (value: number) => formatMoneyForDisplay(value, { locale: i18n.language, currency: 'EUR' }, false)
  const trend = 'M1 77 L18 73 38 75 54 62 70 66 86 55 102 58 120 48 138 52 154 44 179 36 195 43 214 32 235 36 250 31 270 18 287 21 297 12'
  return (
    <View style={[styles.scene, { backgroundColor: palette.primarySoft }]}>
      <View style={[styles.card, { backgroundColor: palette.background, borderColor: palette.border }]}>
        <View style={styles.cardHead}>
          <Text variant="metaStrong">{t('auth.intro.welcome.netWorth')}</Text>
          <View style={[styles.tag, { borderColor: palette.border, backgroundColor: palette.muted }]}>
            <Text tone="muted" variant="label">{t('auth.intro.welcome.example')}</Text>
          </View>
        </View>
        <Text variant="figure">{money(2530)}</Text>
        <Svg accessibilityElementsHidden importantForAccessibility="no-hide-descendants" height={88} width="100%" viewBox="0 0 300 94">
          <Path d="M1 22H299M1 52H299M1 82H299" stroke={palette.border} />
          <Path d={trend + ' V93H1Z'} fill={palette.primarySoft} />
          <Path d={trend} stroke={palette.primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.6} fill="none" />
          <Circle cx={297} cy={12} r={3} fill={palette.primary} />
        </Svg>
        <View style={styles.split}>
          <View style={styles.label}>
            <Text tone="muted" variant="label">{t('auth.intro.welcome.accounts.everyday')}</Text>
            <Text variant="amount">{money(1280)}</Text>
          </View>
          <View style={styles.label}>
            <Text tone="muted" variant="label">{t('auth.intro.welcome.accounts.portfolio')}</Text>
            <Text variant="amount">{money(1250)}</Text>
          </View>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: {
    minHeight: themeTokens.size.topBar,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    paddingHorizontal: themeTokens.layout.screenPadding,
  },
  back: { marginLeft: -themeTokens.spacing[3] },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 512,
    alignSelf: 'center',
    gap: themeTokens.spacing[4],
    paddingHorizontal: themeTokens.layout.screenPadding,
    paddingVertical: themeTokens.spacing[5],
  },
  intro: { gap: themeTokens.spacing[2] },
  actions: { gap: themeTokens.spacing[1] },
  registration: { marginTop: 'auto', gap: themeTokens.spacing[3] },
  scene: { flexGrow: 1, justifyContent: 'center', padding: themeTokens.spacing[5], borderRadius: themeTokens.radius.xl },
  card: { borderWidth: 1, borderRadius: themeTokens.radius.xl, padding: themeTokens.layout.cardPadding, gap: themeTokens.spacing[3] },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  tag: { borderWidth: 1, borderRadius: themeTokens.radius.sm, paddingHorizontal: themeTokens.spacing[2], paddingVertical: 2 },
  split: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  label: { flex: 1, minWidth: 0, gap: themeTokens.spacing[1] },
  choice: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.layout.cardPadding },
  terms: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: themeTokens.spacing[1] },
})
