"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import useOnboarding from "@/lib/api/user/useOnboarding";
import useUpdateOnboarding from "@/lib/api/user/useUpdateOnboarding";
import { useUser } from "@/lib/auth/user-context";

import { DrawerDialog } from "../ui/dialog-responsive";
import { LearningTip } from "../ui/learning-tip";
import { OnboardingCarousel } from "./OnboardingCarousel";
import {
  TourPanel,
  TourPlan,
  TourStats,
  useRoundSampleMoney,
} from "./tour-parts";

/** One example year, the same on every slide: 27,600 planned and 19,980 spent. */
const SAMPLE_YEAR = [
  { category: "HOUSING", planned: 18000, spent: 14400 },
  { category: "FOOD", planned: 6000, spent: 3900 },
  { category: "TRANSPORTATION", planned: 2400, spent: 960 },
  { category: "ENTERTAINMENT", planned: 1200, spent: 720 },
];

function YearlyStatsPreview() {
  const t = useTranslations();
  const money = useRoundSampleMoney();

  return (
    <TourPanel>
      <TourStats
        stats={[
          { label: t("total-income-planned"), value: money(36000) },
          { label: t("budgetPage.planned"), value: money(27600) },
          { label: t("yearly-result-planned"), value: money(8400) },
        ]}
      />
    </TourPanel>
  );
}

function YearlyCategoryTablePreview() {
  return (
    <TourPanel>
      <TourPlan rows={SAMPLE_YEAR} />
    </TourPanel>
  );
}

function YearlyYTDPreview() {
  const t = useTranslations();
  const money = useRoundSampleMoney();
  const rows = [
    { label: t("year-to-date"), spent: 19980, budgeted: 20700 },
    { label: t("full-year"), spent: 19980, budgeted: 27600 },
  ];

  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <TourPanel key={row.label} title={row.label}>
          <TourStats
            stats={[
              { label: t("spent"), value: money(row.spent) },
              { label: t("budgeted"), value: money(row.budgeted) },
              { label: t("remaining"), value: money(row.budgeted - row.spent) },
            ]}
          />
        </TourPanel>
      ))}
    </div>
  );
}

export function BudgetsYearlyViewOnboarding() {
  const t = useTranslations();
  const user = useUser();
  const { data: onboardingData } = useOnboarding(user?.id);
  const [isYearlyBudgetsOnboardingOpen, setIsYearlyBudgetsOnboardingOpen] =
    useState(false);

  const shouldShowYearlyBudgetsOnboarding = onboardingData?.onboarding.some(
    (o) => o.step === 5 && !o.done,
  );

  const updateOnboardingMutation = useUpdateOnboarding({
    userId: user?.id!,
    stepId: 5,
  });

  useEffect(() => {
    if (shouldShowYearlyBudgetsOnboarding !== undefined) {
      const timer = setTimeout(() => {
        if (shouldShowYearlyBudgetsOnboarding) {
          setIsYearlyBudgetsOnboardingOpen(true);
          updateOnboardingMutation.mutate();
        }
      }, 1000);

      return () => clearTimeout(timer);
    }
  }, [shouldShowYearlyBudgetsOnboarding, updateOnboardingMutation]);

  const onboardingSlides = [
    {
      preview: <YearlyStatsPreview />,
      content: t("onboarding.budgets-yearly.content1"),
    },
    {
      preview: <YearlyCategoryTablePreview />,
      content: t("onboarding.budgets-yearly.content2"),
    },
    {
      preview: <YearlyYTDPreview />,
      content: t("onboarding.budgets-yearly.content3"),
    },
  ];

  return (
    <DrawerDialog
      title={t("onboarding.budgets-yearly.title")}
      description={t("onboarding.budgets-yearly.description")}
      onOpen={() => updateOnboardingMutation.mutate()}
      open={isYearlyBudgetsOnboardingOpen}
      onOpenChange={setIsYearlyBudgetsOnboardingOpen}
      trigger={
        <LearningTip asButton>
          {t("onboarding.budgets-yearly.triggerLabel")}
        </LearningTip>
      }
    >
      <OnboardingCarousel
        slides={onboardingSlides}
        onComplete={() => setIsYearlyBudgetsOnboardingOpen(false)}
        nextLabel={t("next")}
        completeLabel={t("got-it")}
      />
    </DrawerDialog>
  );
}
