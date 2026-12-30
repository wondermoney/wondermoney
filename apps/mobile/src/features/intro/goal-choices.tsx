import { ONBOARDING_GOAL_IDS } from '@wondermoney/shared/onboarding-goals'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { IconTile } from '@/features/onboarding/goal-options'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

const choices = ONBOARDING_GOAL_IDS.filter((id) => id !== 'exploring')
export type Choice = typeof choices[number]

const goalIcons = {
  all_in_one: ['layers', 'primary'],
  spending: ['receipt-text', 'chart5'],
  budget: ['pie-chart', 'chart3'],
  credit_card: ['credit-card', 'chart2'],
  investments_net_worth: ['line-chart', 'primary'],
  financial_freedom: ['target', 'chart4'],
} as const satisfies Record<Choice, readonly [IconName, keyof Palette]>

export function GoalChoices({ onChoose }: { onChoose: (choice: Choice | null) => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <>
      <View style={[styles.list, { borderColor: palette.border, backgroundColor: palette.card }]}>
        {choices.map((choice, position) => (
          <Pressable
            key={choice}
            accessibilityLabel={t(`auth.intro.goals.options.${choice}`)}
            accessibilityRole="button"
            onPress={() => onChoose(choice)}
            style={({ pressed }) => [
              styles.option,
              position > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
              pressed && { backgroundColor: palette.primaryWash },
            ]}
          >
            <GoalLabel choice={choice} />
            <Icon color={palette.mutedForeground} name="chevron-right" size={themeTokens.size.iconSmall} />
          </Pressable>
        ))}
      </View>
      <Button block label={t('auth.intro.goals.later')} onPress={() => onChoose(null)} style={styles.bottom} variant="link" />
    </>
  )
}

export function GoalLabel({ choice, selected = false }: { choice: Choice; selected?: boolean }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [icon, color] = goalIcons[choice]
  return (
    <>
      <IconTile color={palette[color]} icon={icon} />
      <View style={styles.label}>
        {selected ? <Text tone="muted" variant="label">{t('auth.intro.goals.selected')}</Text> : null}
        <Text variant="metaStrong">{t(`auth.intro.goals.options.${choice}`)}</Text>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  bottom: { marginTop: 'auto' },
  label: { flex: 1, minWidth: 0, gap: themeTokens.spacing[1] },
  list: { borderWidth: 1, borderRadius: themeTokens.radius.lg, overflow: 'hidden', marginTop: themeTokens.spacing[2] },
  option: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], padding: themeTokens.spacing[3] },
})
