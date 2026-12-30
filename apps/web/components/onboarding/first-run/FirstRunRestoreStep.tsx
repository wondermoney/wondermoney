"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect } from "react";

import DataRestore, { currentRestore } from "@/components/settings/DataRestore";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/Typography";
import { useRouter } from "@/i18n/navigation";
import { useDataRestoreOverview } from "@/lib/api/user/useDataRestore";
import { useUser } from "@/lib/auth/user-context";
import { getFirstRunState, getFirstRunStepRoute } from "@/lib/onboarding/firstRunOnboarding";

import { useFirstRunOnboardingFooter } from "./FirstRunOnboardingRouteShell";
import { FirstRunCentered, FirstRunStepIntro } from "./FirstRunStepScaffold";
import { useRecordFirstRunCompletion } from "./useRecordFirstRunCompletion";

/**
 * Onboarding's other start: restore a WonderMoney export into the new, empty household instead of
 * setting up from scratch. Once the data is back, onboarding is done.
 */
export default function FirstRunRestoreStep() {
  const t = useTranslations();
  const tFirstRun = useTranslations("onboarding.firstRun");
  const setFooter = useFirstRunOnboardingFooter();
  const router = useRouter();
  const user = useUser();
  const { data: overview } = useDataRestoreOverview();
  const recordCompletion = useRecordFirstRunCompletion();
  const restored = currentRestore(overview)?.status === "restored";

  useEffect(() => {
    setFooter(
      restored ? null : (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            router.push(getFirstRunStepRoute(getFirstRunState(user?.id).fromSignup ? "account" : "welcome"));
          }}
        >
          {tFirstRun("restore.back")}
        </Button>
      ),
    );
    return () => setFooter(null);
  }, [restored, router, setFooter, tFirstRun, user?.id]);

  // A restore completes onboarding as the completion step does, and is counted the same way.
  const userId = user?.id;
  const onRestored = useCallback(() => {
    if (!userId) return;
    recordCompletion(userId);
  }, [recordCompletion, userId]);

  const reason = overview?.availability.reason;
  const unavailable =
    overview &&
    !overview.availability.eligible &&
    !restored &&
    currentRestore(overview)?.status !== "restoring";

  return (
    <FirstRunCentered>
      <div className="space-y-8">
        <FirstRunStepIntro
          headline={tFirstRun("restore.headline")}
          sub={tFirstRun("restore.description")}
        />
        {unavailable && reason ? (
          <Text variant="mutedText" role="status">
            {t(`privacy-data-restore-unavailable-${reason}`)}
          </Text>
        ) : (
          <DataRestore
            onRestored={onRestored}
            restoredAction={
              <Button
                type="button"
                className="min-h-11"
                onClick={() => router.replace("/")}
              >
                {tFirstRun("restore.done")}
              </Button>
            }
          />
        )}
      </div>
    </FirstRunCentered>
  );
}
