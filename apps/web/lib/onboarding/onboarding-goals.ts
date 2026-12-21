import {
  normalizeOnboardingGoals,
  type OnboardingGoal,
  onboardingGoalsToUpload,
} from "@wondermoney/shared/onboarding-goals";

import { track } from "@/lib/analytics/track";
import { userPreferencesQueryKeys } from "@/lib/api/user-preferences/queryKeys";
import type { UserPreferences } from "@/lib/api/user-preferences/types";
import {
  updateUserPreferences,
  type UserPreferencesPatchClient,
} from "@/lib/api/user-preferences/useUpdateUserPreferences";

export interface OnboardingGoalsSaveDeps {
  queryClient: {
    getQueryData: (key: readonly unknown[]) => UserPreferences | undefined;
    setQueryData: (key: readonly unknown[], data: UserPreferences) => unknown;
  };
  apiClient?: UserPreferencesPatchClient;
  capture?: (goals: OnboardingGoal[]) => void;
}

/**
 * Whether the account already holds these goals, as the goals step showed them: a goal a newer
 * release stored is not shown here, so leaving the shown goals unchanged is not a change.
 */
function sameGoals(
  held: readonly string[] | undefined,
  goals: readonly OnboardingGoal[],
): boolean {
  if (held === undefined) return false;
  const shown = normalizeOnboardingGoals(held);
  return (
    shown.length === goals.length &&
    shown.every((goal, index) => goal === goals[index])
  );
}

function captureGoalsSelected(goals: OnboardingGoal[]) {
  track("onboarding_goals_selected", { goals });
}

/**
 * Saves the person's onboarding goals on their account (`onboardingGoals` in the preferences
 * document), then sends `onboarding_goals_selected`, which also sets the `onboarding_goals` person
 * property (AnalyticsInit's `before_send`). Nothing is saved or sent without a goal this release
 * knows, or when the account already holds exactly these goals (Back, then Continue again).
 * Resolves to whether the goals were saved.
 */
export async function saveOnboardingGoals(
  goals: readonly string[],
  {
    queryClient,
    apiClient,
    capture = captureGoalsSelected,
  }: OnboardingGoalsSaveDeps,
): Promise<boolean> {
  const known = normalizeOnboardingGoals(goals);
  if (known.length === 0) return false;
  const held = queryClient.getQueryData(userPreferencesQueryKeys.all)
    ?.onboardingGoals;
  if (sameGoals(held, known)) return false;
  const preferences = await updateUserPreferences(
    { onboardingGoals: known },
    apiClient,
  );
  queryClient.setQueryData(userPreferencesQueryKeys.all, preferences);
  capture(known);
  return true;
}

/**
 * The goals this browser kept from onboarding, uploaded once: only while the account holds none,
 * so an answer given before goals were kept on the account, or on this browser before another
 * device's, is not lost and never replaces one the account has.
 */
export async function uploadStoredOnboardingGoals(
  serverGoals: readonly string[] | undefined,
  storedGoals: readonly string[],
  deps: OnboardingGoalsSaveDeps,
): Promise<boolean> {
  const goals = onboardingGoalsToUpload(serverGoals, storedGoals);
  if (!goals) return false;
  return saveOnboardingGoals(goals, deps);
}
