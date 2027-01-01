"use client";

import { type OnboardingGoal } from "@wondermoney/shared/onboarding-goals";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  SignupGoalPicker,
  SignupJourneyFrame,
} from "@/components/auth/SignupJourney";
import OnboardingGoalsUpload from "@/components/onboarding/OnboardingGoalsUpload";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { patchFirstRunState } from "@/lib/onboarding/firstRunOnboarding";

import FirstActionSetup from "./FirstActionSetup";
import { useChooseGoal } from "./useChooseGoal";
import { useRecordFirstRunCompletion } from "./useRecordFirstRunCompletion";

export default function FirstAction({
  initialGoal,
  userId,
}: {
  initialGoal: OnboardingGoal;
  userId: string;
}) {
  const t = useTranslations("onboarding.firstAction");
  const router = useRouter();
  const recordCompletion = useRecordFirstRunCompletion();
  const { viewer } = useHouseholdWriteAccess();
  const [goal, setGoal] = useState(initialGoal);
  const [picking, setPicking] = useState(false);

  const finish = (destination = "/") => {
    recordCompletion(userId);
    router.replace(destination);
  };

  const { choose, saving } = useChooseGoal((choice) => {
    setGoal(choice);
    setPicking(false);
  });

  return (
    <SignupJourneyFrame
      step={4}
      page={picking ? "goals" : goal}
      title={t("step")}
      onBack={
        viewer
          ? undefined
          : () => {
              if (!saving) setPicking(!picking);
            }
      }
      headerAction={
        <Button
          data-testid="finish-later"
          variant="ghost"
          className="text-muted-foreground -mr-3 min-h-11"
          disabled={saving}
          onClick={() => {
            track("onboarding_step_skipped", { step: "account" });
            patchFirstRunState({ accountStep: "skipped" }, userId);
            finish();
          }}
        >
          {t("later")}
        </Button>
      }
    >
      <OnboardingGoalsUpload />
      {picking && !viewer ? (
        <SignupGoalPicker onSelect={choose} />
      ) : (
        <FirstActionSetup goal={goal} userId={userId} finish={finish} />
      )}
    </SignupJourneyFrame>
  );
}
