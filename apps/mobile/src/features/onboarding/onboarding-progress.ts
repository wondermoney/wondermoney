import type { OnboardingGoal } from '@wondermoney/shared/onboarding-goals'

export type OnboardingStep = 'welcome' | 'goals' | 'privacy' | 'account'

export type OnboardingProgress = Readonly<{
  step: OnboardingStep
  noBank: boolean
  /** Resume the fourth step when a goal was chosen before registration. */
  activation?: boolean
  /** The goals ticked and not saved yet; null until something is ticked. */
  goals: readonly OnboardingGoal[] | null
}>

/**
 * How far one person got in the first-run journey. A second-factor demand takes the journey off the
 * screen, and without this it began again at Welcome afterwards. (The app lock covers it and leaves
 * it open.) In memory only, and read back only for the person it belongs to.
 */
let kept: { principalId: string; progress: OnboardingProgress } | null = null

export function keepOnboardingProgress(principalId: string, progress: OnboardingProgress): void {
  kept = { principalId, progress }
}

export function readOnboardingProgress(principalId: string): OnboardingProgress | undefined {
  return kept?.principalId === principalId ? kept.progress : undefined
}
