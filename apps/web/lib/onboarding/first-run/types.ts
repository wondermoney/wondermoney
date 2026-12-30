import type { OnboardingGoal } from "@wondermoney/shared/onboarding-goals";

export const FIRST_RUN_ONBOARDING_STORAGE_KEY =
  "wondermoney:first-run-onboarding:v1";
export const FIRST_RUN_ONBOARDING_SUPPRESS_DRAWERS_KEY =
  "wondermoney:first-run-onboarding:suppress-existing-drawers-once";

export const FIRST_RUN_STEPS = [
  "welcome",
  "goals",
  "privacy",
  "account",
  "sync_value",
  "completion",
] as const;

export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];

export const FIRST_RUN_STEP_ROUTES = {
  welcome: "/onboarding/welcome",
  goals: "/onboarding/goals",
  privacy: "/onboarding/privacy",
  account: "/onboarding/account",
  sync_value: "/onboarding/sync",
  completion: "/onboarding/complete",
} as const satisfies Record<FirstRunStep, string>;

export type FirstRunAccountStep =
  | "not_started"
  | "connected"
  | "manual_added"
  | "skipped";
export type FirstRunBudgetStep = "not_started" | "started" | "skipped";
export type FirstRunPortfolioStep = "not_started" | "started" | "skipped";
export type FirstRunHandoff = "account" | "budget" | "portfolio";

export interface FirstRunOnboardingState {
  status: "not_started" | "in_progress" | "completed";
  currentStep: FirstRunStep;
  /**
   * The goals picked on the goals step (`@wondermoney/shared/onboarding-goals`). They are saved on
   * the account too; this copy is uploaded once when the account holds none, for people who
   * answered before goals were kept there (`components/onboarding/OnboardingGoalsUpload.tsx`).
   */
  selectedGoals: OnboardingGoal[];
  /** This registration already covered the welcome and goal screens before authentication. */
  fromSignup?: true;
  accountStep: FirstRunAccountStep;
  budgetStep: FirstRunBudgetStep;
  portfolioStep: FirstRunPortfolioStep;
  activeHandoff?: FirstRunHandoff;
  /**
   * The account added by hand on the account step, so the completion can lead into its first
   * transactions. Absent when none was, or before this was kept.
   */
  manualAccountKey?: number;
  startedAt?: string;
  completedAt?: string;
}
