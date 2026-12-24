"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";

import BudgetForecast from "@/components/budget/BudgetForecast";
import { BudgetLead } from "@/components/budget/BudgetLead";
import BudgetOverviewTable from "@/components/budget/BudgetOverviewTable";
import BudgetTable from "@/components/budget/BudgetTable";
import { Amount } from "@/components/ui/Amount";
import { LeadStat } from "@/components/ui/PageLead";
import { Section } from "@/components/ui/RuledSection";
import type { GetBudgetTemplateByYearResponse } from "@/lib/api/budget/useBudgetTemplateByYear";
import type { GetBudgetTemplateByYearUntilMonthResponse } from "@/lib/api/budget/useBudgetTemplateByYearUntilMonth";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
  shareOf,
} from "@/lib/utils/budget";
import { calculateStoredMonthlyEquivalentAnnualIncome } from "@/lib/utils/budget-wizard";

interface BudgetYearClientProps {
  budgetKey: number;
  year: number;
  budgetCategoriesData: GetBudgetTemplateByYearResponse;
  /** Null for a year that has not started: it has no year to date. */
  budgetCategoriesUntilNowData: GetBudgetTemplateByYearUntilMonthResponse | null;
}

export default function BudgetYearClient({
  budgetKey,
  year,
  budgetCategoriesData,
  budgetCategoriesUntilNowData,
}: BudgetYearClientProps) {
  const t = useTranslations();

  const data = useMemo(() => {
    if (!budgetCategoriesData) return null;

    return convertBudgetTemplatesIntoRows(
      budgetCategoriesData.budget.categories,
    );
  }, [budgetCategoriesData]);

  const yearlyToDateData = useMemo(() => {
    if (!budgetCategoriesUntilNowData) return null;

    return convertBudgetTemplatesIntoRows(
      budgetCategoriesUntilNowData.budget.categories,
    );
  }, [budgetCategoriesUntilNowData]);

  const yearlyTotalIncome = calculateStoredMonthlyEquivalentAnnualIncome(
    budgetCategoriesData?.budget.incomes ?? [],
  );

  const currency = budgetCategoriesData?.budget.currencyCode ?? "";
  const {
    totalPlanned,
    totalSpent,
    totalPercentage,
  }: { totalPlanned?: number; totalSpent?: number; totalPercentage?: number | null } =
    useMemo(() => {
      if (!data) return {};

      return calculatePlannedAndSpentValue(data, currency);
    }, [currency, data]);

  const {
    totalPlanned: totalPlannedToDate,
    totalSpent: totalSpentToDate,
    totalPercentage: _totalPercentageToDate,
  }: {
    totalPlanned?: number;
    totalSpent?: number;
    totalPercentage?: number | null;
  } = useMemo(() => {
    if (!yearlyToDateData) return {};

    return calculatePlannedAndSpentValue(yearlyToDateData, currency);
  }, [currency, yearlyToDateData]);

  const isTotalsDataReady =
    totalSpent !== undefined &&
    totalPlanned !== undefined &&
    totalPercentage !== undefined;

  const totalYearlySavings = isTotalsDataReady
    ? yearlyTotalIncome - totalPlanned
    : undefined;

  const overviewData = useMemo(() => {
    if (!isTotalsDataReady) return;

    const fullYear = {
      name: t("full-year"),
      spent: totalSpent,
      budgeted: totalPlanned,
      remaining: totalPlanned - totalSpent,
      remainingPercentage: shareOf(totalPlanned - totalSpent, totalPlanned),
    };
    // A year that has not started has no year to date.
    if (totalPlannedToDate === undefined || totalSpentToDate === undefined)
      return [fullYear];

    return [
      {
        name: t("year-to-date"),
        spent: totalSpentToDate,
        budgeted: totalPlannedToDate,
        remaining: totalPlannedToDate - totalSpentToDate,
        remainingPercentage: shareOf(
          totalPlannedToDate - totalSpentToDate,
          totalPlannedToDate,
        ),
      },
      fullYear,
    ];
  }, [
    isTotalsDataReady,
    totalPlannedToDate,
    totalSpentToDate,
    t,
    totalSpent,
    totalPlanned,
  ]);

  if (!isTotalsDataReady || totalYearlySavings === undefined) {
    return null;
  }

  const currencyCode = budgetCategoriesData.budget.currencyCode;
  const startsWithTheYear =
    (budgetCategoriesData.budget.periodStartDay ?? 1) === 1;

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <BudgetLead
        name={String(year)}
        span="year"
        planned={totalPlanned}
        spent={totalSpent}
        // A budget whose months start later in the calendar has no such year.
        period={
          startsWithTheYear
            ? { firstDay: `${year}-01-01`, lastDay: `${year}-12-31` }
            : undefined
        }
        currency={currencyCode}
        stats={
          <>
            <LeadStat label={t("total-income-planned")}>
              <Amount value={yearlyTotalIncome} currency={currencyCode} />
            </LeadStat>
            <LeadStat label={t("yearly-result-planned")}>
              <Amount
                value={totalYearlySavings}
                currency={currencyCode}
                tone="threshold"
              />
            </LeadStat>
          </>
        }
      />
      <Section id="budget-categories-heading" title={t("budgetPage.categories")}>
        <BudgetTable
          budget={data ?? []}
          budgetKey={budgetKey}
          year={new Date().getFullYear()}
          month={new Date().getMonth() + 1}
          currency={currencyCode}
          noActions
        />
      </Section>
      {overviewData ? (
        <div className="border-border border-t pt-6">
          <BudgetOverviewTable data={overviewData} currency={currencyCode} />
        </div>
      ) : null}
      <BudgetForecast budgetKey={budgetKey} />
    </div>
  );
}
