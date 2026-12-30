import {
  isOnboardingGoal,
  type OnboardingGoal,
} from "@wondermoney/shared/onboarding-goals";

import {
  patchFirstRunState,
  shouldShowFirstRunOnboarding,
} from "./firstRunOnboarding";

const KEY = "wondermoney:signup-goal";
const MAX_AGE = 30 * 60 * 1000;
export const SIGNUP_FLOW_PARAM = "signup_flow";

/** Called on the first signed-in page, including a signup with an explicit destination. */
export function claimSignupGoal(userId: string) {
  const goal = consumeSignupGoal(userId);
  if (!goal || !shouldShowFirstRunOnboarding(userId)) return;
  patchFirstRunState(
    { selectedGoals: [goal], fromSignup: true, currentStep: "account" },
    userId,
  );
}

/**
 * Email signup already knows the new user ID. For an external provider we only
 * have a round trip, so keep the answer in this tab and send an opaque ID. The
 * callback returns it only when provisioning created a new account.
 */
export function rememberSignupGoal(
  goal: OnboardingGoal,
  destination: { accountId: string } | { callbackURL: URL },
) {
  try {
    const owner =
      "accountId" in destination
        ? { accountId: destination.accountId }
        : { flow: window.crypto.randomUUID() };
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ ...owner, goal, expires: Date.now() + MAX_AGE }),
    );
    if ("callbackURL" in destination && owner.flow) {
      destination.callbackURL.searchParams.set(SIGNUP_FLOW_PARAM, owner.flow);
    }
  } catch {
    // Registration still works with browser storage disabled.
  }
}

export function consumeSignupGoal(userId: string): OnboardingGoal | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const address = new URL(window.location.href);
    const flow = address.searchParams.get(SIGNUP_FLOW_PARAM);
    if (flow) {
      address.searchParams.delete(SIGNUP_FLOW_PARAM);
      window.history.replaceState(window.history.state, "", address);
    }
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const saved = JSON.parse(raw);
    if (
      !saved ||
      typeof saved !== "object" ||
      !("expires" in saved) ||
      typeof saved.expires !== "number" ||
      saved.expires <= Date.now() ||
      !("goal" in saved) ||
      !isOnboardingGoal(saved.goal)
    )
      return null;
    if (
      ("accountId" in saved && saved.accountId === userId) ||
      (flow && "flow" in saved && saved.flow === flow)
    ) {
      return saved.goal;
    }
  } catch {
    // Missing or unreadable local state falls back to signed-in onboarding.
  }
  return null;
}
