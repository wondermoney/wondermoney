import * as SecureStore from 'expo-secure-store'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Icon, type IconName } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * "What do you want to improve first?": the goals step of the first-run journey, which the
 * signed-out intro (#799) asks before sign-up. The answers stay on the phone, under one key both
 * read, so a goal picked before the account exists is still ticked after it.
 */

export const GOAL_OPTIONS = ['all_in_one', 'spending', 'budget', 'investments_net_worth', 'financial_freedom', 'exploring'] as const
export type Goal = (typeof GOAL_OPTIONS)[number]
export const MAX_GOALS = 2
const GOALS_KEY = 'wondermoney.onboarding.goals'

export type Tone = 'violet' | 'sky' | 'green' | 'slate'
const GOAL_ICONS: Record<Goal, { icon: IconName; tone: Tone }> = {
  all_in_one: { icon: 'wallet-cards', tone: 'violet' },
  spending: { icon: 'bar-chart', tone: 'sky' },
  budget: { icon: 'piggy-bank', tone: 'sky' },
  investments_net_worth: { icon: 'line-chart', tone: 'violet' },
  financial_freedom: { icon: 'circle-dollar-sign', tone: 'green' },
  exploring: { icon: 'compass', tone: 'slate' },
}

export function toneColor(palette: Palette, tone: Tone): string {
  return { violet: palette.primary, sky: palette.chart5, green: palette.chart3, slate: palette.mutedForeground }[tone]
}

/** The saved goals and a toggle that keeps at most `MAX_GOALS`, saving each change. */
export function useSavedGoals(): readonly [string[], (goal: string) => void] {
  const [goals, setGoals] = useState<string[]>([])
  useEffect(() => {
    if (process.env.NODE_ENV === 'test') return
    void SecureStore.getItemAsync(GOALS_KEY)
      .then((value) => { if (value) setGoals(JSON.parse(value) as string[]) })
      .catch(() => undefined)
  }, [])
  const toggle = (goal: string) => {
    setGoals((current) => {
      const next = current.includes(goal)
        ? current.filter((item) => item !== goal)
        : current.length < MAX_GOALS ? [...current, goal] : current
      void SecureStore.setItemAsync(GOALS_KEY, JSON.stringify(next)).catch(() => undefined)
      return next
    })
  }
  return [goals, toggle] as const
}

export function GoalOptions({ goals, onToggle }: { goals: readonly string[]; onToggle: (goal: string) => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.goals}>
      <View style={styles.options}>
        {GOAL_OPTIONS.map((goal) => {
          const selected = goals.includes(goal)
          const disabled = !selected && goals.length >= MAX_GOALS
          const label = t(`onboarding.firstRun.goals.options.${goal}`)
          return (
            <Pressable
              key={goal}
              accessibilityLabel={label}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => onToggle(goal)}
              style={({ pressed }) => [
                styles.option,
                { borderColor: selected ? palette.primary : palette.border, backgroundColor: selected ? palette.primaryWash : palette.card },
                disabled && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <IconTile color={toneColor(palette, GOAL_ICONS[goal].tone)} icon={GOAL_ICONS[goal].icon} />
              <View style={styles.text}>
                <Text variant="metaStrong">{label}</Text>
                <Text tone="muted" variant="label">{t(`onboarding.firstRun.goals.helpers.${goal}`)}</Text>
              </View>
              <View style={[styles.checkbox, { borderColor: selected ? palette.primary : palette.input, backgroundColor: selected ? palette.primary : 'transparent' }]}>
                {selected ? <Icon color={palette.primaryForeground} name="check" size={14} weight="bold" /> : null}
              </View>
            </Pressable>
          )
        })}
      </View>
      <View style={styles.hint}>
        <Icon color={palette.mutedForeground} name="info" />
        <Text tone="muted" variant="label">{t('onboarding.firstRun.goals.maxSelected')}</Text>
      </View>
    </View>
  )
}

/** Web `FirstRunIconTile`: a 36pt muted rounded tile with an 18pt glyph in the step's tone. */
export function IconTile({ icon, color }: { icon: IconName; color: string }) {
  const palette = usePalette()
  return (
    <View style={[styles.tile, { backgroundColor: palette.muted }]}>
      <Icon color={color} name={icon} size={18} />
    </View>
  )
}

const styles = StyleSheet.create({
  goals: { gap: themeTokens.spacing[3] },
  options: { gap: themeTokens.spacing[2] },
  option: {
    minHeight: themeTokens.touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[3],
    borderWidth: 1,
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[2],
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  checkbox: { width: 20, height: 20, borderRadius: themeTokens.radius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  hint: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  tile: { width: 36, height: 36, borderRadius: themeTokens.radius.lg, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
})
