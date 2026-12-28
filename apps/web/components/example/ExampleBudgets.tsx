"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { BudgetLead } from "@/components/budget/BudgetLead";
import BudgetTable from "@/components/budget/BudgetTable";
import DataLoadError from "@/components/ui/DataLoadError";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { Section, SectionEmpty } from "@/components/ui/RuledSection";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import { useExampleBudgets } from "@/lib/example/useExample";
import { formatMonthName, overPlanLines } from "@/lib/home/month-overview";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
} from "@/lib/utils/budget";

import { ExampleHeading } from "./ExampleHeading";

function BudgetMonth({ budget }: { budget: BudgetFull }) {
  const t = useTranslations("budgetPage");
  const locale = useLocale();
  const { currencyCode, month, year } = budget;
  const rows = useMemo(
    () => convertBudgetTemplatesIntoRows(budget.categories),
    [budget.categories],
  );
  const totals = calculatePlannedAndSpentValue(rows, currencyCode);
  const name = formatMonthName(new Date(Date.UTC(year, month - 1)), locale, {
    utc: true,
  });

  return (
    <>
      <ExampleHeading note={`${name} ${year}`}>{budget.name}</ExampleHeading>
      <BudgetLead
        name={name}
        planned={totals.totalPlanned}
        available={totals.totalAvailable}
        spent={totals.totalSpent}
        period={budget.period}
        overPlanCount={overPlanLines(rows, currencyCode).length}
        currency={currencyCode}
      />
      <Section
        id={`example-budget-${budget.budgetKey}`}
        title={t("categories")}
      >
        <BudgetTable
          budget={rows}
          budgetKey={budget.budgetKey}
          year={year}
          month={month}
          currency={currencyCode}
          noActions
        />
      </Section>
    </>
  );
}

/** The example household's budget this month, category by category. */
export function ExampleBudgets() {
  const t = useTranslations();
  const { data, error, isPending, refetch } = useExampleBudgets();

  return (
    <div className="flex flex-col gap-8 sm:gap-12" aria-busy={isPending}>
      {data?.budgets.length ? (
        data.budgets.map((budget) => (
          <BudgetMonth key={budget.budgetKey} budget={budget} />
        ))
      ) : (
        <>
          <ExampleHeading>{t("navigation.budgets")}</ExampleHeading>
          {error ? (
            <DataLoadError error={error} onRetry={() => void refetch()} />
          ) : isPending ? (
            <PageLeadSkeleton />
          ) : (
            // The start of a month, before the demo's daily refresh gives it one.
            <SectionEmpty title={t("homeOverview.budget-empty.title")} />
          )}
        </>
      )}
    </div>
  );
}
