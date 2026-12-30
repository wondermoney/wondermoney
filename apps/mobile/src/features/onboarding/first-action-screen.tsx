import type { OnboardingGoal } from '@wondermoney/shared/onboarding-goals'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { Icon } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { useBankLinkCredential } from '@/features/banking/use-bank-link-credential'
import { ExampleDataOption } from '@/features/example-data/example-data-option'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { GoalChoices } from '@/features/intro/goal-choices'
import { IntroSecurity } from '@/features/intro/intro-security'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { actionIcons, firstAction, type FirstAction, startingPoints, StartingPoints } from './first-action'
import { IconTile } from './goal-options'
import type { OnboardingScreenProps } from './onboarding-screen'
import type { OnboardingJourneyView } from './onboarding-view-model'

type Props = Omit<OnboardingScreenProps, 'state'> & { view: OnboardingJourneyView }

/** Registration is already complete. Back edits the goal here, without returning to sign-up. */
export function FirstActionScreen(props: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { pending, completionFailure, view, progress, onProgress, accountGoals, introGoals } = props
  const { readOnly } = useHouseholdMembers()
  const [picked, setPicked] = useState(progress?.goals ?? null)
  const [choosing, setChoosing] = useState(progress?.step === 'goals')
  const [security, setSecurity] = useState(false)
  const goals = picked ?? (accountGoals?.length ? accountGoals : introGoals)
  const enableBanking = props.enableBanking ?? true
  const simplefin = view.skipActionAvailable ? props.onSimplefin : undefined
  const actions = readOnly ? [] : startingPoints({
    connect: view.primaryActionAvailable && (enableBanking || !!simplefin),
    manual: view.createAccountActionAvailable,
    fileStorage: Boolean(props.importAvailable),
    canLeave: view.skipActionAvailable && !!props.onCreate,
  })
  const action = firstAction(goals, actions)
  const step = choosing ? 'goals' : 'account'

  useEffect(() => {
    captureAnalyticsEvent('onboarding_step_viewed', { step: 'account' })
  }, [])
  useEffect(() => {
    onProgress?.({ step, goals: picked, noBank: false, activation: true })
  }, [onProgress, picked, step])
  useEffect(() => {
    if (props.focused === false || security || !choosing) return
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      setChoosing(false)
      return true
    })
    return () => handler.remove()
  }, [choosing, props.focused, security])

  const choose = (goal: OnboardingGoal) => {
    setPicked([goal])
    props.onGoalsChosen?.([goal])
    setChoosing(false)
  }
  const finish = () => {
    if (pending || !view.skipActionAvailable) return
    captureAnalyticsEvent('onboarding_step_skipped', { step: 'account' })
    void props.onSkip()
  }
  const start = (next: FirstAction) => {
    if (pending || !actions.includes(next)) return
    switch (next) {
      case 'connect': return enableBanking ? void props.onConnectBank() : void simplefin?.()
      case 'manual': return void props.onCreateAccount('account')
      case 'card': return void props.onCreateAccount('account', 'card')
      case 'import': return void props.onImportStatement('account')
      default: return void props.onCreate?.(next)
    }
  }

  if (security) return <IntroSecurity focused={props.focused} onClose={() => setSecurity(false)} />

  const copy = action ?? (readOnly ? 'viewer' : 'choose')
  return (
    <SafeAreaView style={[styles.page, { backgroundColor: palette.background }]}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <View style={styles.side}>
          {!readOnly && (
            <IconButton
              accessibilityLabel={t('auth.intro.back')}
              disabled={pending}
              icon="arrow-left"
              onPress={() => setChoosing(!choosing)}
            />
          )}
        </View>
        <Text accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: 4, now: 4 }} align="center" style={styles.progress} tone="muted" variant="label">
          {t('auth.intro.progress', { current: 4, total: 4 })}
        </Text>
        <View style={styles.side}>
          {view.skipActionAvailable && !choosing && !readOnly ? (
            <Pressable
              accessibilityLabel={t('onboarding.firstAction.later')}
              accessibilityRole="button"
              disabled={pending}
              onPress={finish}
              style={({ pressed }) => [styles.later, (pressed || pending) && styles.dim]}
            >
              <Text align="right" tone="muted" variant="meta">{t('onboarding.firstAction.later')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <ScrollView key={choosing ? 'goals' : copy} contentContainerStyle={styles.content}>
        {completionFailure ? (
          <Text accessibilityRole="alert" tone="destructive" variant="meta">{t(`onboarding.completeFailure.${completionFailure}`)}</Text>
        ) : null}
        <View style={styles.copy}>
          <Text accessibilityRole="header" variant="welcome">
            {choosing ? t('auth.intro.goals.headline') : t(`onboarding.firstAction.${copy}.title`)}
          </Text>
          <Text tone="muted" variant="meta">
            {choosing ? t('auth.intro.goals.description') : action === 'import' && props.hasWritableAccount
              ? t('onboarding.firstAction.import.ready')
              : t(`onboarding.firstAction.${copy}.description`)}
          </Text>
        </View>
        {choosing ? (
          <GoalChoices onChoose={(goal) => choose(goal ?? 'exploring')} />
        ) : readOnly ? (
          view.skipActionAvailable && <Button block label={t('onboarding.firstAction.viewer.cta')} loading={pending} onPress={finish} style={styles.bottom} />
        ) : !action ? (
          <>
            <StartingPoints actions={actions} onStart={start} pending={pending} />
            <ExampleDataOption source="first_run" />
          </>
        ) : action === 'connect' && !enableBanking ? (
          <>
            <Text variant="meta">{t('banking.simplefin.helper')}</Text>
            <View style={[styles.bottom, styles.copy]}>
              <Button block label={t('banking.simplefin.heading')} loading={pending} onPress={() => start('connect')} />
              {actions.includes('manual') && <Button block disabled={pending} label={t('onboarding.firstAction.manual.title')} onPress={() => start('manual')} variant="secondary" />}
            </View>
          </>
        ) : action === 'connect' ? (
          <BankIntro manual={actions.includes('manual')} onSecurity={() => setSecurity(true)} onSimplefin={simplefin} onStart={start} pending={pending} />
        ) : (
          <>
            <View style={[styles.guide, { backgroundColor: palette.primaryWash }]}>
              <Icon color={palette.primary} name={actionIcons[action]} />
              <Text style={styles.flex} variant="meta">{t(`onboarding.firstAction.${action}.hint`)}</Text>
            </View>
            <Button
              block
              label={action === 'import' && props.hasWritableAccount ? t('home.noAccounts.import') : t(`onboarding.firstAction.${action}.cta`)}
              loading={pending}
              onPress={() => start(action)}
              style={styles.bottom}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

function BankIntro({ manual, pending, onSecurity, onStart, onSimplefin }: {
  onSimplefin?: () => void | Promise<void>
  manual: boolean; pending: boolean; onSecurity: () => void; onStart: (action: FirstAction) => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const credential = useBankLinkCredential()
  const needsKey = credential.status === 'credential-required'
  return (
    <>
      <View style={[styles.notice, { backgroundColor: palette.primaryWash }]}>
        <View style={styles.row}>
          <Icon color={palette.primary} name="shield-check" />
          <Text style={styles.flex} variant="metaStrong">{t('onboarding.firstAction.connect.readOnly')}</Text>
        </View>
        <Text variant="meta">{t('onboarding.firstAction.connect.consent')}</Text>
        <Button label={t('auth.intro.security.title')} onPress={onSecurity} trailingIcon="chevron-right" variant="link" />
      </View>
      <View>
        {needsKey ? (
          <View style={[styles.instruction, styles.setup, { borderBottomColor: palette.border }]}>
            <IconTile color={palette.primary} icon="link" />
            <View style={styles.flex}>
              <Text variant="metaStrong">{t('onboarding.firstAction.connect.setup')}</Text>
              <Text tone="muted" variant="label">{t('onboarding.firstAction.connect.setupHint')}</Text>
            </View>
          </View>
        ) : null}
        <View style={styles.instruction}>
          <IconTile color={palette.chart5} icon="landmark" />
          <View style={styles.flex}>
            <Text variant="metaStrong">{t('onboarding.firstAction.connect.approve')}</Text>
            <Text tone="muted" variant="label">{t('onboarding.firstAction.connect.approveHint')}</Text>
          </View>
        </View>
      </View>
      <View style={[styles.bottom, styles.copy]}>
        <Button
          block
          disabled={pending}
          label={t(needsKey ? 'onboarding.firstAction.connect.setupCta' : 'onboarding.firstAction.connect.cta')}
          loading={credential.status === 'loading'}
          onPress={() => onStart('connect')}
        />
        {onSimplefin ? <Button block disabled={pending} label={t('banking.simplefin.heading')} onPress={onSimplefin} variant="secondary" /> : null}
        {manual ? <Button block disabled={pending} label={t('onboarding.firstAction.manual.title')} onPress={() => onStart('manual')} variant="secondary" /> : null}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    minHeight: themeTokens.size.topBar,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: themeTokens.spacing[1],
    borderBottomWidth: 1,
  },
  side: { flex: 1, minWidth: themeTokens.touchTarget.minimum },
  progress: { flexShrink: 1, maxWidth: '36%' },
  later: { minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center', paddingRight: themeTokens.spacing[3] },
  dim: { opacity: 0.6 },
  content: {
    ...paddedPageColumn,
    flexGrow: 1,
    padding: themeTokens.layout.screenPadding,
    paddingTop: themeTokens.spacing[6],
    gap: themeTokens.spacing[6],
  },
  flex: { flex: 1, gap: themeTokens.spacing[1] },
  copy: { gap: themeTokens.spacing[2] },
  bottom: { marginTop: 'auto' },
  row: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  guide: { flexDirection: 'row', gap: themeTokens.spacing[3], padding: themeTokens.spacing[4], borderRadius: themeTokens.radius.lg },
  notice: { alignItems: 'flex-start', padding: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[2], gap: themeTokens.spacing[2], borderRadius: themeTokens.radius.lg },
  instruction: { flexDirection: 'row', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[3] },
  setup: { borderBottomWidth: 1 },
})
