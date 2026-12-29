"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { OnboardingGoal } from "@wondermoney/shared/onboarding-goals";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { useUser } from "@/lib/auth/user-context";
import { patchFirstRunState } from "@/lib/onboarding/firstRunOnboarding";
import { saveOnboardingGoals } from "@/lib/onboarding/onboarding-goals";

/** An explicit change replaces the saved answer, including when revisiting it from Home. */
export function useChooseGoal(onSaved: (goal: OnboardingGoal) => void) {
  const t = useTranslations("onboarding.firstAction");
  const user = useUser();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const choose = async (choice: OnboardingGoal) => {
    if (saving || !user?.id) return;
    setSaving(true);
    try {
      await saveOnboardingGoals([choice], { queryClient });
      patchFirstRunState({ selectedGoals: [choice] }, user.id);
      onSaved(choice);
    } catch {
      toast.error(t("saveError"));
    } finally {
      setSaving(false);
    }
  };

  return { choose, saving };
}
