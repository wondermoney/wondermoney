"use client";

import { useTranslations } from "next-intl";

import { PageTour } from "./PageTour";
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

  return <PageTour feature="budget_year" slides={onboardingSlides} />;
}
