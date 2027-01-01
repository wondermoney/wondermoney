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

export type PlanStep = 'budget' | 'card' | 'goal' | 'portfolio';
export type FirstAction = PlanStep | 'connect' | 'manual' | 'import';

const firstActionForGoal: Record<OnboardingGoal, FirstAction | null> = {
  all_in_one: 'connect',
  spending: 'import',
  budget: 'budget',
  credit_card: 'card',
  investments_net_worth: 'portfolio',
  financial_freedom: 'goal',
  exploring: null,
};

/** Earlier clients saved a list. Respect its order without replacing that list on the account. */
export function firstAction(
  goals: readonly string[] | null | undefined,
  available: readonly FirstAction[],
): FirstAction | null {
  const [goal] = normalizeOnboardingGoals(goals);
  if (!goal) return null;
  const preferred = firstActionForGoal[goal];
  if (preferred && available.includes(preferred)) return preferred;
  // A server without file storage can still start tracking spending in a manual account.
  return (preferred === 'import' || preferred === 'connect') && available.includes('manual') ? 'manual' : null;
}

/** Only offer starting points that the server permits and the app can currently open. */
export function startingPoints({
  connect = true, manual = true, fileStorage, canLeave = true,
}: {
  connect?: boolean;
  manual?: boolean;
  fileStorage: boolean;
  canLeave?: boolean;
}): FirstAction[] {
  const actions: FirstAction[] = [];
  if (connect) actions.push('connect');
  if (manual) {
    if (fileStorage) actions.push('import');
    actions.push('manual');
  }
  if (canLeave) actions.push('portfolio');
  if (manual) actions.push('card');
  if (canLeave) actions.push('budget', 'goal');
  return actions;
}

export type SetupStep = 'account' | 'transactions' | PlanStep;

const planForGoal: Record<OnboardingGoal, PlanStep> = {
  all_in_one: 'budget',
  spending: 'budget',
  budget: 'budget',
  credit_card: 'card',
  investments_net_worth: 'portfolio',
  financial_freedom: 'goal',
  exploring: 'budget',
};

/** Stored order decides the primary action in both Home and the email. */
export function planSteps(goals: unknown): PlanStep[] {
  const choices = normalizeOnboardingGoals(goals).map((goal) => planForGoal[goal]);
  return choices.length ? [...new Set(choices)] : ['budget'];
}

/** Open the wizard at its required visibility choice. Suggestions need the budget it creates. */
export const planPaths: Record<PlanStep, string> = {
  budget: '/budgets/wizard/visibility?from=spending',
  portfolio: '/portfolio?create=true',
  goal: '/goals?create=true',
  card: '/accounts?add=true',
};

/**
 * Keep setup unchanged until data arrives. Only offer a shortcut for a known unfinished choice.
 * A step another card on Home already asks for is left out (`hideAccount`, `hideTransactions`).
 */
export function setupChecklist(
  goals: readonly string[] | undefined,
  done: Partial<Record<SetupStep, boolean>>,
  hideAccount = false,
  hideTransactions = false,
) {
  const choices = done.transactions ? planSteps(goals) : [];
  const next = choices.find((step) => done[step] !== true);
  const steps = new Set<SetupStep>(choices);
  if (!hideAccount) steps.add('account');
  if (!hideTransactions) steps.add('transactions');
  steps.add('budget');
  steps.add('portfolio');
  return {
    choices,
    next: next && done[next] === false ? next : undefined,
    steps: [...steps].sort((a, b) => choices.length ? Number(!!done[a]) - Number(!!done[b]) : 0),
  };
}
