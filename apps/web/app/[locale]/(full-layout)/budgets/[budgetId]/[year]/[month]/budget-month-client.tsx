"use client";

import { addMonths, format, subMonths } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { FirstBudgetNotice } from "@/components/activation/MilestoneNotice";
import { BudgetAddCategorySheet } from "@/components/budget/BudgetAddCategorySheet";
import {
  BudgetIncomeSection,
  OverIncomeWarning,
} from "@/components/budget/BudgetIncomeSection";
import { BudgetLead } from "@/components/budget/BudgetLead";
import { BudgetMonthNavigator } from "@/components/budget/BudgetMonthNavigator";
import { BudgetMoveProvider } from "@/components/budget/BudgetMove";
import { BudgetOverrunReview } from "@/components/budget/BudgetOverrunReview";
import BudgetTableMonth from "@/components/budget/BudgetTable";
import { BudgetYearSummary } from "@/components/budget/BudgetYearSummary";
import GoalsBudgetSection from "@/components/goals/GoalsBudgetSection";
import { Button } from "@/components/ui/button";
import { Section, SectionRow } from "@/components/ui/RuledSection";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import { useRouter } from "@/i18n/navigation";
import type { GetBudgetTemplateByYearResponse } from "@/lib/api/budget/useBudgetTemplateByYear";
import type { GetBudgetTemplateByYearAndMonthResponse } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import { budgetMonthOf, budgetPeriodLabel } from "@/lib/budget/period";
import { overPlanLines } from "@/lib/home/month-overview";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";
import { useWriterForm } from "@/lib/household/useStaysOpen";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
} from "@/lib/utils/budget";
import { getDateFnsLocale } from "@/lib/utils/dateFnsLocale";

interface BudgetMonthClientProps {
  budgetKey: number;
  year: number;
  month: number;
  budgetCategoriesData: GetBudgetTemplateByYearAndMonthResponse;
  budgetCategoriesYearlyData: GetBudgetTemplateByYearResponse;
}

export default function BudgetMonthClient({
  budgetKey,
  year,
  month,
  budgetCategoriesData,
  budgetCategoriesYearlyData,
}: BudgetMonthClientProps) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const { canWrite } = useHouseholdWriteAccess();
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  // Only the button below opens it, which a past year and a viewer don't have.
  const showAddCategory = useWriterForm(isAddingCategory);

  const budgetDate = year && month ? new Date(year, month - 1, 1) : null;

  const hasPreviousMonth = !!budgetCategoriesData?.hasPreviousMonth;
  const navigateToPreviousMonth = () => {
    if (!budgetDate) return;
    const previousMonth = subMonths(budgetDate, 1);
    router.push(
      `/budgets/${budgetKey}/${previousMonth.getFullYear()}/${
        previousMonth.getMonth() + 1
      }`,
    );
  };
  const hasNextMonth = !!budgetCategoriesData?.hasNextMonth;
  const navigateToNextMonth = () => {
    if (!budgetDate) return;
    const nextMonth = addMonths(budgetDate, 1);
    router.push(
      `/budgets/${budgetKey}/${nextMonth.getFullYear()}/${
        nextMonth.getMonth() + 1
      }`,
    );
  };

  const data = useMemo(() => {
    if (!budgetCategoriesData) return null;
    return convertBudgetTemplatesIntoRows(
      budgetCategoriesData.budget.categories,
    );
  }, [budgetCategoriesData]);

  const currency = budgetCategoriesData?.budget.currencyCode ?? "";
  const {
    totalPlanned,
    totalAvailable,
    totalSpent,
    totalPercentage,
  }: {
    totalPlanned?: number;
    totalAvailable?: number;
    totalSpent?: number;
    totalPercentage?: number | null;
  } = useMemo(() => {
    if (!data) return {};

    return calculatePlannedAndSpentValue(data, currency);
  }, [currency, data]);

  const yearlyData = useMemo(() => {
    if (!budgetCategoriesYearlyData) return null;

    return convertBudgetTemplatesIntoRows(
      budgetCategoriesYearlyData.budget.categories,
    );
  }, [budgetCategoriesYearlyData]);

  const {
    totalPlanned: totalYearlyPlanned,
    totalRolledOver: totalYearlyRolledOver,
    totalAdjustment: totalYearlyAdjustment,
    totalSpent: totalYearlySpent,
  }: Partial<ReturnType<typeof calculatePlannedAndSpentValue>> = useMemo(() => {
    if (!yearlyData) return {};

    return calculatePlannedAndSpentValue(yearlyData, currency);
  }, [currency, yearlyData]);

  const isTotalsDataReady =
    totalSpent !== undefined &&
    totalPlanned !== undefined &&
    totalAvailable !== undefined &&
    totalPercentage !== undefined;

  // Remaining is measured against what the month may spend: the plan plus
  // what rollover carried in.
  const totalMonthlySavings = isTotalsDataReady
    ? totalAvailable - totalSpent
    : undefined;

  if (totalMonthlySavings === undefined) {
    return null;
  }

  const currencyCode = budgetCategoriesData.budget.currencyCode;
  const monthName = budgetDate
    ? format(budgetDate, "LLLL", { locale: getDateFnsLocale(locale) })
    : "";
  // A category is added from the budget month today is in, so a past year's plan stays as it was.
  const currentMonth = budgetMonthOf(
    budgetCategoriesData.budget.periodStartDay,
    new Date(),
  );
  const canAddCategory = canWrite && year >= currentMonth.year;
  const overPlanCount = data ? overPlanLines(data, currencyCode).length : 0;

  return (
    <BudgetMoveProvider
      key={`${budgetKey}.${year}.${month}`}
      data={budgetCategoriesData}
      rows={data ?? []}
      totalPlanned={totalPlanned}
      enabled={canWrite && overPlanCount > 0 && budgetCategoriesData.budget.budgetKey === budgetKey &&
        budgetCategoriesData.budget.year === year && budgetCategoriesData.budget.month === month}
    >
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-4">
        <BudgetMonthNavigator
          label={budgetDate ? `${monthName} ${budgetDate.getFullYear()}` : null}
          periodLabel={budgetPeriodLabel(
            budgetCategoriesData.budget.period,
            budgetCategoriesData.budget.periodStartDay,
            locale,
          )}
          hasPreviousMonth={hasPreviousMonth}
          hasNextMonth={hasNextMonth}
          onPreviousMonth={navigateToPreviousMonth}
          onNextMonth={navigateToNextMonth}
        />
        <FirstBudgetNotice key={budgetKey} budgetKeys={[budgetKey]} />
        <BudgetLead
          name={monthName}
          // Both are defined here: the early return above covers undefined.
          planned={totalPlanned ?? 0}
          available={totalAvailable ?? 0}
          spent={totalSpent ?? 0}
          period={budgetCategoriesData.budget.period}
          overPlanCount={overPlanCount}
          currency={currencyCode}
        >
          <OverIncomeWarning
            incomes={budgetCategoriesData.budget.incomes}
            planned={totalPlanned ?? 0}
            goals={budgetCategoriesData.budget.goalContributions}
            currency={currencyCode}
          />
          <UnconvertedAmountsNotice
            completeness={budgetCategoriesData.completeness}
          />
          {budgetCategoriesData.rolloverComplete === false ? (
            <p role="note" className="text-muted-foreground text-sm">
              {t("budgetPage.rollover-incomplete-month")}
            </p>
          ) : null}
        </BudgetLead>
        {overPlanCount > 0 &&
        budgetCategoriesData.completeness?.isComplete &&
        data &&
        totalPlanned !== undefined &&
        budgetCategoriesData.budget.budgetKey === budgetKey &&
        budgetCategoriesData.budget.year === year &&
        budgetCategoriesData.budget.month === month ? (
          <BudgetOverrunReview
            data={budgetCategoriesData}
            rows={data}
            totalPlanned={totalPlanned}
          />
        ) : null}
      </div>
      <Section
        id="budget-categories-heading"
        title={t("budgetPage.categories")}
        aside={
          canAddCategory ? (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 max-sm:min-h-11"
              onClick={() => setIsAddingCategory(true)}
            >
              {t("budgetAddCategory.title")}
            </Button>
          ) : null
        }
      >
        <BudgetTableMonth
          noActions={!canWrite}
          budget={data ?? []}
          budgetKey={budgetKey}
          // Edits and deletes apply to the month on screen, which can be in next year.
          year={year}
          month={month}
          currency={currencyCode}
        />
        {showAddCategory ? (
          <BudgetAddCategorySheet
            budgetKey={budgetKey}
            currentMonth={currentMonth}
            currentCategories={
              year === currentMonth.year && month === currentMonth.month
                ? budgetCategoriesData.budget.categories
                : undefined
            }
            currency={currencyCode}
            onClose={() => setIsAddingCategory(false)}
          />
        ) : null}
      </Section>
      <BudgetIncomeSection
        budgetKey={budgetKey}
        budgetMonth={year * 100 + month}
        incomes={budgetCategoriesData.budget.incomes}
        planned={totalPlanned ?? 0}
        goals={budgetCategoriesData.budget.goalContributions}
        currency={currencyCode}
      />
      <SectionRow>
        {totalYearlyPlanned !== undefined && totalYearlySpent !== undefined ? (
          <BudgetYearSummary
            year={year}
            planned={totalYearlyPlanned}
            rolledOver={totalYearlyRolledOver ?? 0}
            adjustment={totalYearlyAdjustment ?? 0}
            spent={totalYearlySpent}
            currency={currencyCode}
          >
            <UnconvertedAmountsNotice
              completeness={budgetCategoriesYearlyData?.completeness}
              className="mt-4"
            />
            {budgetCategoriesYearlyData?.rolloverComplete === false ? (
              <p role="note" className="text-muted-foreground mt-4 text-sm">
                {t("budgetPage.rollover-incomplete-month")}
              </p>
            ) : null}
          </BudgetYearSummary>
        ) : null}
        <GoalsBudgetSection />
      </SectionRow>
    </div>
    </BudgetMoveProvider>
  );
}
