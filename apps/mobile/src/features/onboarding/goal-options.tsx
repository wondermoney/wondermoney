import {
  MAX_ONBOARDING_GOALS,
  normalizeOnboardingGoals,
  ONBOARDING_GOAL_IDS,
  type OnboardingGoal,
  toggleOnboardingGoal,
} from '@wondermoney/shared/onboarding-goals'
import * as SecureStore from 'expo-secure-store'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Icon, type IconName } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * "What do you want to improve first?": the goals step of the first-run journey, which the
 * signed-out intro (#799) asks before sign-up. The goal list is shared with web
 * (`@wondermoney/shared/onboarding-goals`). Only the signed-out intro keeps its answer on the
 * phone (`useSavedGoals`), since no account exists yet; once someone signs in it is saved on the
 * account and the phone's copy is forgotten, as it is on sign-out (`use-onboarding-goals.ts`); until
 * then the first signed-in person claims it, so it never reaches anyone else's account. The
 * signed-in journey's ticks stay in the screen (`useGoalsDraft`), so they can never reach whoever
 * signs in next on this phone.
 */

const GOALS_KEY = 'wondermoney.onboarding.goals'

/**
 * What the phone keeps under `GOALS_KEY`. The signed-out intro writes a plain array: an answer
 * nobody has claimed yet (`owner` null). The first signed-in session to see it claims it, rewriting
 * it as `{ goals, principalId }`, so it can only ever reach that person's account, even when the
 * session ends without the app seeing the sign-out (it expired while the app was closed).
 */
type StoredGoals = { goals: OnboardingGoal[]; owner: string | null }

async function readStoredEntry(): Promise<StoredGoals | null> {
  try {
    const value = await SecureStore.getItemAsync(GOALS_KEY)
    if (!value) return null
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) return { goals: normalizeOnboardingGoals(parsed), owner: null }
    if (parsed && typeof parsed === 'object') {
      const { goals, principalId } = parsed as { goals?: unknown; principalId?: unknown }
      if (typeof principalId === 'string' && principalId) return { goals: normalizeOnboardingGoals(goals), owner: principalId }
    }
    return null
  } catch {
    return null
  }
}

/**
 * The goals kept on this phone that `principalId` may see, known ids only: the intro's answer while
 * nobody has claimed it, or the one this person claimed. Without `principalId` (the signed-out
 * intro), only an unclaimed answer. None when nothing is stored or it is unreadable.
 */
export async function readStoredGoals(principalId?: string): Promise<OnboardingGoal[]> {
  const entry = await readStoredEntry()
  if (!entry) return []
  return entry.owner === null || entry.owner === principalId ? entry.goals : []
}

/**
 * For a signed-in person: claims the intro's answer for them (tagging it with their id) and
 * returns it, returns the answer they claimed before, or forgets one another person claimed and
 * returns none.
 */
export async function claimStoredGoals(principalId: string): Promise<OnboardingGoal[]> {
  const entry = await readStoredEntry()
  if (!entry) return []
  if (entry.owner === principalId) return entry.goals
  if (entry.owner !== null) {
    await clearStoredGoals()
    return []
  }
  try {
    await SecureStore.setItemAsync(GOALS_KEY, JSON.stringify({ goals: entry.goals, principalId }))
  } catch {
    // Still this person's answer to upload; only the tag could not be written.
  }
  return entry.goals
}

/** Forgets the phone's copy once the account holds the answer. */
export async function clearStoredGoals(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(GOALS_KEY)
  } catch {
    // Nothing kept, or no storage: nothing to forget.
  }
}

export type Tone = 'violet' | 'sky' | 'green' | 'slate'
const GOAL_ICONS: Record<OnboardingGoal, { icon: IconName; tone: Tone }> = {
  all_in_one: { icon: 'wallet-cards', tone: 'violet' },
  spending: { icon: 'bar-chart', tone: 'sky' },
  budget: { icon: 'piggy-bank', tone: 'sky' },
  credit_card: { icon: 'credit-card', tone: 'sky' },
  investments_net_worth: { icon: 'line-chart', tone: 'violet' },
  financial_freedom: { icon: 'circle-dollar-sign', tone: 'green' },
  exploring: { icon: 'compass', tone: 'slate' },
}

export function toneColor(palette: Palette, tone: Tone): string {
  return { violet: palette.primary, sky: palette.chart5, green: palette.chart3, slate: palette.mutedForeground }[tone]
}

/**
 * The signed-in goals step: ticks kept in the screen only, never written to the phone. Until the
 * person ticks something it shows the goals the account already holds (`accountGoals`, from another
 * device or an earlier pass), or else the intro's answer this person may see (`introGoals`,
 * `useIntroOnboardingGoals`). Showing them saves nothing: Continue saves only goals the account
 * does not already hold.
 *
 * `keptTicks` are the ticks made before the app lock covered the journey; the third value is what
 * to keep, null while nothing was ticked (`onboarding-progress.ts`).
 */
export function useGoalsDraft(accountGoals?: readonly string[], introGoals: readonly OnboardingGoal[] = [], keptTicks: readonly OnboardingGoal[] | null = null): readonly [OnboardingGoal[], (goal: OnboardingGoal) => void, OnboardingGoal[] | null] {
  const [picked, setPicked] = useState<OnboardingGoal[] | null>(() => (keptTicks ? [...keptTicks] : null))
  const held = useMemo(() => normalizeOnboardingGoals(accountGoals), [accountGoals])
  const fallback = useMemo(() => normalizeOnboardingGoals(introGoals), [introGoals])
  const seed = held.length > 0 ? held : fallback
  const goals = picked ?? seed
  const toggle = (goal: OnboardingGoal) => {
    setPicked((current) => toggleOnboardingGoal(current ?? seed, goal))
  }
  return [goals, toggle, picked] as const
}

/** The signed-out intro: the goals kept on the phone and a toggle that saves each change there. */
export function useSavedGoals(): readonly [OnboardingGoal[], (goal: OnboardingGoal) => void] {
  const [goals, setGoals] = useState<OnboardingGoal[]>([])
  useEffect(() => {
    if (process.env.NODE_ENV === 'test') return
    void readStoredGoals().then((stored) => { if (stored.length > 0) setGoals(stored) })
  }, [])
  const toggle = (goal: OnboardingGoal) => {
    setGoals((current) => {
      const next = toggleOnboardingGoal(current, goal)
      void SecureStore.setItemAsync(GOALS_KEY, JSON.stringify(next)).catch(() => undefined)
      return next
    })
  }
  return [goals, toggle] as const
}

export function GoalOptions({ goals, onToggle }: { goals: readonly OnboardingGoal[]; onToggle: (goal: OnboardingGoal) => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.goals}>
      <View style={styles.options}>
        {ONBOARDING_GOAL_IDS.map((goal) => {
          const selected = goals.includes(goal)
          const disabled = !selected && goals.length >= MAX_ONBOARDING_GOALS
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

/** Web `FirstRunIconTile`: a 36pt muted rounded tile with an 16pt glyph in the step's tone. */
export function IconTile({ icon, color }: { icon: IconName; color: string }) {
  const palette = usePalette()
  return (
    <View style={[styles.tile, { backgroundColor: palette.muted }]}>
      <Icon color={color} name={icon} size={themeTokens.size.iconSmall} />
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
