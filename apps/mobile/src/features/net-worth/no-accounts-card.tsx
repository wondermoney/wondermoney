import { firstAccountOffer } from '@wondermoney/shared/analytics'
import type { OnboardingGoal } from '@wondermoney/shared/onboarding-goals'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { IMPORT_FIRST_ACCOUNT_HREF } from '@/features/accounts/after-account-created'
import { NoAccountOptionList } from '@/features/accounts/no-account-options'
import { connectBankHref } from '@/features/banking/connect-bank-entry'
import { ExampleDataOption } from '@/features/example-data/example-data-option'
import { GoalChoices } from '@/features/intro/goal-choices'
import { actionIcons, creationPaths, firstAction, type FirstAction, simplefinPath, startingPoints, StartingPoints } from '@/features/onboarding/first-action'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { NoAccountsCardModel } from './home-model'
import { useFirstAccountChoices } from './use-first-account-choices'

const destinations: Record<FirstAction, string> = {
  ...creationPaths,
  manual: '/accounts/create',
  import: IMPORT_FIRST_ACCOUNT_HREF,
  card: '/accounts/create?then=card',
  connect: connectBankHref('home_card'),
}

/** Resume the goal after "Finish later". Existing data and a waiting bank key take precedence. */
export function NoAccountsCard({ importAvailable, goals, enableBanking = true, simplefin = false, onNavigate, onChangeGoal, focused, ready, inView, onLayout }: NoAccountsCardModel & {
  focused: boolean
  ready: boolean
  inView: boolean
  onLayout: (event: LayoutChangeEvent) => void
  onNavigate: (href: string) => void
  onChangeGoal?: (goals: readonly OnboardingGoal[]) => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  // The parent scroll view can outlive this card, including while a bank key is waiting.
  const [measured, setMeasured] = useState(false)
  const [picked, setPicked] = useState<OnboardingGoal | null>(null)
  const [mode, setMode] = useState<'home' | 'goals' | 'all'>('home')
  const actions = startingPoints({ connect: enableBanking || simplefin, fileStorage: importAvailable })
  const action = firstAction(picked ? [picked] : goals, actions)
  const alternative = action === 'manual' ? 'connect' : 'manual'
  const select = useFirstAccountChoices(
    firstAccountOffer(actions, mode === 'home' ? action : null, alternative),
    focused && mode !== 'goals',
    ready,
    measured && inView,
  )
  const start = (next: FirstAction) => {
    select(next)
    if (next === 'connect' && simplefin) onNavigate(enableBanking ? '/more/banking' : simplefinPath)
    else onNavigate(destinations[next])
  }

  if (mode === 'goals') {
    return (
      <View style={styles.page}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={styles.flex} variant="bodyStrong">{t('auth.intro.goals.headline')}</Text>
          <Button label={t('auth.intro.back')} onPress={() => setMode('home')} variant="link" />
        </View>
        <GoalChoices onChoose={(choice) => {
          const selected = choice ?? 'exploring'
          setPicked(selected)
          onChangeGoal?.([selected])
          setMode('home')
        }} />
      </View>
    )
  }

  return (
    <View
      onLayout={(event) => {
        onLayout(event)
        setMeasured(true)
      }}
      style={styles.page}
      testID="home-no-accounts"
    >
      <View style={styles.row}>
        <Text accessibilityRole="header" style={styles.flex} variant="bodyStrong">{t('navigation.home')}</Text>
        {mode === 'all' ? (
          <Button label={t('auth.intro.back')} onPress={() => setMode('home')} variant="link" />
        ) : onChangeGoal ? (
          <Button label={t('onboarding.firstAction.change')} onPress={() => setMode('goals')} variant="link" />
        ) : null}
      </View>
      {action && mode === 'home' ? (
        <>
          <View style={[styles.hero, { backgroundColor: palette.primaryWash }]}>
            <View style={[styles.tile, { backgroundColor: palette.card }]}>
              <Icon color={palette.primary} name={actionIcons[action]} />
            </View>
            <Text accessibilityRole="header" variant="title">{t(`onboarding.firstAction.${action}.title`)}</Text>
            <Text tone="muted" variant="meta">{t(`onboarding.firstAction.${action}.description`)}</Text>
            <Button block icon={actionIcons[action]} label={t(`onboarding.firstAction.${action}.title`)} onPress={() => start(action)} />
          </View>
          <View style={styles.options}>
            <Text accessibilityRole="header" variant="metaStrong">{t('onboarding.firstAction.other')}</Text>
            <NoAccountOptionList options={[
              ...(actions.includes(alternative) ? [{
                key: alternative, icon: actionIcons[alternative], label: t(`home.noAccounts.${alternative}`),
                hint: alternative === 'manual' ? t('home.noAccounts.manualHint') : undefined, onPress: () => start(alternative),
              }] : []),
              { key: 'all', icon: 'layers', label: t('onboarding.firstAction.all'), onPress: () => setMode('all') },
            ]} />
          </View>
        </>
      ) : (
        <View style={styles.options}>
          <Text accessibilityRole="header" variant="metaStrong">{t('onboarding.firstAction.choose.title')}</Text>
          <StartingPoints actions={actions} onStart={start} />
        </View>
      )}
      <ExampleDataOption source="home" />
    </View>
  )
}

const styles = StyleSheet.create({
  page: { gap: themeTokens.spacing[4] },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], minHeight: themeTokens.touchTarget.minimum },
  hero: { padding: themeTokens.spacing[4], gap: themeTokens.spacing[3], borderRadius: themeTokens.radius.lg },
  tile: { width: 36, height: 36, borderRadius: themeTokens.radius.lg, alignItems: 'center', justifyContent: 'center' },
  options: { gap: themeTokens.spacing[2] },
})
