"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { useUser } from "@/lib/auth/user-context";
import { getFirstRunState } from "@/lib/onboarding/firstRunOnboarding";
import { uploadStoredOnboardingGoals } from "@/lib/onboarding/onboarding-goals";

/** One attempt per person and page load; a failed one is tried again on the next load. */
const attempted = new Set<string>();

/** Test seam: forget the attempts made so far. */
export function resetOnboardingGoalsUploadAttempts() {
  attempted.clear();
}

/**
 * Uploads the goals this browser kept from onboarding once the account answers that it holds
 * none, so people who answered before goals were kept on the account are not lost. Renders
 * nothing; mounted in the signed-in layout.
 */
export default function OnboardingGoalsUpload() {
  const user = useUser();
  const userId = user?.id;
  const queryClient = useQueryClient();
  const preferences = useUserPreferences({ enabled: Boolean(userId) });
  const loaded = preferences.isSuccess;
  const serverGoals = preferences.data?.onboardingGoals;

  useEffect(() => {
    if (!userId || !loaded || attempted.has(userId)) return;
    attempted.add(userId);
    void uploadStoredOnboardingGoals(
      serverGoals,
      getFirstRunState(userId).selectedGoals,
      { queryClient },
    ).catch(() => undefined);
  }, [userId, loaded, serverGoals, queryClient]);

  return null;
}
