/**
 * "What do you want to improve first?": the goals web and mobile offer during onboarding.
 *
 * The server keeps what the person chose (`onboardingGoals` in the per-user preferences
 * document) as plain strings, so a goal a newer client stores survives an older one; this module
 * says which of them this release knows and shows. A client that asked before the account
 * existed (mobile's signed-out intro) or before goals were kept on the server (web's browser
 * storage) uploads its own answer once, while the server holds none (`onboardingGoalsToUpload`).
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/onboarding-goals`).
 */

/** Every goal this release offers, in the order it is shown. */
export const ONBOARDING_GOAL_IDS = [
  'all_in_one',
  'spending',
  'budget',
  'credit_card',
  'investments_net_worth',
  'financial_freedom',
  'exploring',
] as const;

export type OnboardingGoal = (typeof ONBOARDING_GOAL_IDS)[number];

/** A person picks at most this many; the API refuses more. */
export const MAX_ONBOARDING_GOALS = 2;

const knownGoals: ReadonlySet<string> = new Set(ONBOARDING_GOAL_IDS);

export function isOnboardingGoal(value: unknown): value is OnboardingGoal {
  return typeof value === 'string' && knownGoals.has(value);
}

/**
 * The goals this release can show, from whatever was stored (the server's document, browser or
 * device storage): known ids only, each once, in their stored order, at most `MAX_ONBOARDING_GOALS`.
 */
export function normalizeOnboardingGoals(value: unknown): OnboardingGoal[] {
  if (!Array.isArray(value)) return [];
  const goals: OnboardingGoal[] = [];
  for (const item of value) {
    if (isOnboardingGoal(item) && !goals.includes(item)) goals.push(item);
    if (goals.length === MAX_ONBOARDING_GOALS) break;
  }
  return goals;
}

/**
 * The selection after the person taps `goal`: off when it was on, on at the end otherwise, and
 * unchanged when it would make more than `MAX_ONBOARDING_GOALS`.
 */
export function toggleOnboardingGoal(
  goals: readonly OnboardingGoal[],
  goal: OnboardingGoal,
): OnboardingGoal[] {
  if (goals.includes(goal)) return goals.filter((item) => item !== goal);
  if (goals.length >= MAX_ONBOARDING_GOALS) return [...goals];
  return [...goals, goal];
}

/**
 * The goals a client should upload from its own storage, or `null` when it should not: only while
 * the server holds none (absent from an older server's document, or empty), and only when the
 * client has a goal this release knows. Once uploaded, the server holds them, so it happens once.
 */
export function onboardingGoalsToUpload(
  serverGoals: readonly string[] | null | undefined,
  storedGoals: unknown,
): OnboardingGoal[] | null {
  if (serverGoals && serverGoals.length > 0) return null;
  const goals = normalizeOnboardingGoals(storedGoals);
  return goals.length > 0 ? goals : null;
}
