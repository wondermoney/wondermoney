"use client";

import { format } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import useOnboarding from "@/lib/api/user/useOnboarding";
import useUpdateOnboarding from "@/lib/api/user/useUpdateOnboarding";
import { useUser } from "@/lib/auth/user-context";
import { getDateFnsLocale } from "@/lib/utils/dateFnsLocale";

import { DrawerDialog } from "../ui/dialog-responsive";
import { LearningTip } from "../ui/learning-tip";
import { OnboardingCarousel } from "./OnboardingCarousel";
import {
  TourPanel,
  TourPlan,
  TourStats,
  useRoundSampleMoney,
} from "./tour-parts";

/** One example month, the same on every slide: 2,200 planned and 1,675 spent. */
const SAMPLE_MONTH = [
  { category: "HOUSING", planned: 1500, spent: 1200 },
  { category: "FOOD", planned: 500, spent: 380 },
  { category: "TRANSPORTATION", planned: 200, spent: 95 },
];

function useMonthLabel() {
  const locale = useLocale();
  return format(new Date(), "LLLL yyyy", { locale: getDateFnsLocale(locale) });
}

/** Spent, planned and left, under the names the budget page gives them. */
function PlanStats({ planned, spent }: { planned: number; spent: number }) {
  const t = useTranslations("budgetPage");
  const money = useRoundSampleMoney();

  return (
    <TourStats
      stats={[
        { label: t("spent"), value: money(spent) },
        { label: t("planned"), value: money(planned) },
        { label: t("left"), value: money(planned - spent) },
      ]}
    />
  );
}

function MonthlyBudgetTablePreview() {
  const month = useMonthLabel();

  return (
    <div className="space-y-3">
      <div className="border-border bg-card flex items-center justify-between rounded-lg border px-4 py-2.5">
        <ChevronLeft className="text-muted-foreground h-4 w-4" />
        <p className="text-sm font-medium">{month}</p>
        <ChevronRight className="text-muted-foreground h-4 w-4" />
      </div>
      <TourPanel>
        <TourPlan rows={SAMPLE_MONTH} />
      </TourPanel>
    </div>
  );
}

function MonthlyMetricsPreview() {
  const month = useMonthLabel();

  return (
    <TourPanel title={month}>
      <PlanStats planned={2200} spent={1675} />
    </TourPanel>
  );
}

function MonthlyRemainingPreview() {
  const t = useTranslations("budgetPage");
  const month = useMonthLabel();
  const today = new Date();

  return (
    <div className="space-y-3">
      <TourPanel title={month}>
        <PlanStats planned={2200} spent={1675} />
      </TourPanel>
      <TourPanel
        title={t("year-heading", { year: String(today.getFullYear()) })}
      >
        {/* Twelve months planned, and every month so far spent like this one. */}
        <PlanStats planned={2200 * 12} spent={1675 * (today.getMonth() + 1)} />
      </TourPanel>
    </div>
  );
}

export function BudgetsMonthlyViewOnboarding() {
  const t = useTranslations();
  const user = useUser();
  const { data: onboardingData } = useOnboarding(user?.id);
  const [isMonthlyBudgetsOnboardingOpen, setIsMonthlyBudgetsOnboardingOpen] =
    useState(false);

  const shouldShowMonthlyBudgetsOnboarding = onboardingData?.onboarding.some(
    (o) => o.step === 4 && !o.done,
  );

  const updateOnboardingMutation = useUpdateOnboarding({
    userId: user?.id!,
    stepId: 4,
  });

  useEffect(() => {
    if (shouldShowMonthlyBudgetsOnboarding !== undefined) {
      const timer = setTimeout(() => {
        if (shouldShowMonthlyBudgetsOnboarding) {
          setIsMonthlyBudgetsOnboardingOpen(true);
          updateOnboardingMutation.mutate();
        }
      }, 1000);

      return () => clearTimeout(timer);
    }
  }, [shouldShowMonthlyBudgetsOnboarding, updateOnboardingMutation]);

  const onboardingSlides = [
    {
      preview: <MonthlyBudgetTablePreview />,
      content: t("onboarding.budgets-monthly.content1"),
    },
    {
      preview: <MonthlyMetricsPreview />,
      content: t("onboarding.budgets-monthly.content2"),
    },
    {
      preview: <MonthlyRemainingPreview />,
      content: t("onboarding.budgets-monthly.content3"),
    },
  ];

  return (
    <DrawerDialog
      title={t("onboarding.budgets-monthly.title")}
      description={t("onboarding.budgets-monthly.description")}
      onOpen={() => updateOnboardingMutation.mutate()}
      open={isMonthlyBudgetsOnboardingOpen}
      onOpenChange={setIsMonthlyBudgetsOnboardingOpen}
      trigger={
        <LearningTip asButton>
          {t("onboarding.budgets-monthly.triggerLabel")}
        </LearningTip>
      }
    >
      <OnboardingCarousel
        slides={onboardingSlides}
        onComplete={() => setIsMonthlyBudgetsOnboardingOpen(false)}
        nextLabel={t("next")}
        completeLabel={t("got-it")}
      />
    </DrawerDialog>
  );
}
