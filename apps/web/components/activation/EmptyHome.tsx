"use client";

import { firstAccountOffer } from "@wondermoney/shared/analytics";
import {
  type FirstAction,
  firstAction,
  type OnboardingGoal,
} from "@wondermoney/shared/onboarding-goals";
import { Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { SignupGoalPicker } from "@/components/auth/SignupJourney";
import { ExampleDataOption } from "@/components/example/ExampleDataOption";
import FirstRunIconTile from "@/components/onboarding/first-run/FirstRunIconTile";
import {
  actionIcons,
  StartingPoints,
} from "@/components/onboarding/first-run/StartingPoint";
import { useChooseGoal } from "@/components/onboarding/first-run/useChooseGoal";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/track";

import { useBankKeyWaiting } from "./BankKeyWaitingCard";
import { NoAccountOptionList } from "./NoAccountOptions";
import { useFirstAccountChoices } from "./useFirstAccountChoices";

export function EmptyHome({
  goal,
  actions,
  start: onStart,
  ready,
}: {
  ready: boolean;
  goal: OnboardingGoal;
  actions: FirstAction[];
  start: (action: FirstAction) => void;
}) {
  const t = useTranslations("onboarding.firstAction");
  const common = useTranslations();
  const [mode, setMode] = useState<"home" | "goals" | "all">("home");
  const { choose, saving } = useChooseGoal(() => setMode("home"));
  const action = firstAction([goal], actions);
  const alternative = action === "manual" ? "connect" : "manual";
  const { waiting, enableBanking, isSuccess, loading } = useBankKeyWaiting();
  const { section, select } = useFirstAccountChoices(
    firstAccountOffer(actions, mode === "home" ? action : null, alternative),
    !waiting && mode !== "goals",
    ready && (!enableBanking || (isSuccess && !loading)),
  );
  function start(next: FirstAction) {
    select(next);
    onStart(next);
  }
  if (waiting) {
    // `BankKeyWaitingCard` above leads. An import needs no key, so it stays beside it.
    if (!actions.includes("import")) return null;
    return (
      <NoAccountOptionList
        className="mx-auto w-full max-w-[632px]"
        options={[
          {
            key: "import",
            icon: actionIcons.import,
            label: common("homeOverview.noAccounts.import"),
            hint: common("homeOverview.noAccounts.importHint"),
            onSelect: () => {
              track("in_app_nudge_interacted", {
                action: "clicked",
                choice: "import",
                nudge: "waiting_bank_key_card",
              });
              onStart("import");
            },
          },
        ]}
      />
    );
  }
  return (
    <section ref={section} className="mx-auto w-full max-w-[632px] space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-semibold">{common("navigation.home")}</h1>
        <Button
          className="px-0"
          variant="link"
          disabled={saving}
          onClick={() => setMode(mode === "home" ? "goals" : "home")}
        >
          {mode === "home" ? t("change") : common("back")}
        </Button>
      </div>
      {mode === "goals" ? (
        <SignupGoalPicker onSelect={choose} />
      ) : (
        <>
          {action && mode === "home" ? (
            <>
              <div className="bg-primary/5 rounded-xl p-5 lg:p-6">
                <FirstRunIconTile
                  className="bg-card"
                  tone="violet"
                  icon={actionIcons[action]}
                />
                <h2 className="mt-4 text-2xl font-semibold tracking-tight">
                  {t(`${action}.title`)}
                </h2>
                <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                  {t(`${action}.description`)}
                </p>
                <Button
                  className="mt-5 min-h-11 w-full lg:w-auto"
                  data-testid={`resume-${action}`}
                  onClick={() => start(action)}
                >
                  {t(`${action}.title`)}
                </Button>
              </div>
              <div className="space-y-2">
                <h2 className="text-sm font-medium">{t("other")}</h2>
                <NoAccountOptionList
                  options={[
                    ...(actions.includes(alternative)
                      ? [
                          {
                            key: alternative,
                            icon: actionIcons[alternative],
                            label: common(
                              `homeOverview.noAccounts.${alternative}`,
                            ),
                            hint:
                              alternative === "manual"
                                ? common("homeOverview.noAccounts.manualHint")
                                : undefined,
                            onSelect: () => start(alternative),
                          },
                        ]
                      : []),
                    {
                      key: "all",
                      icon: Layers,
                      label: t("all"),
                      onSelect: () => setMode("all"),
                    },
                  ]}
                />
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <h2 className="text-lg font-semibold">{t("choose.title")}</h2>
              <StartingPoints actions={actions} start={start} />
            </div>
          )}
          <ExampleDataOption source="home" />
        </>
      )}
    </section>
  );
}
