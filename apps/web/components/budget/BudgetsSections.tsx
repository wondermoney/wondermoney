"use client";

import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";

import GoalsBudgetSection from "@/components/goals/GoalsBudgetSection";
import { Section, SectionRow } from "@/components/ui/RuledSection";
import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import { budgetsTotals } from "@/lib/budget/overview";
import { groupBudgetsByVisibility } from "@/lib/budget/visibility";
import { getDateFnsLocale } from "@/lib/utils/dateFnsLocale";

import { BudgetLead } from "./BudgetLead";
import { BudgetsNearLimit } from "./BudgetsNearLimit";
import BudgetsTable from "./BudgetsTable";

/**
 * The budgets overview: the month's figures where the budgets can be added up,
 * the budgets, the lines to watch and the goals. With household and personal
 * budgets both present they are two sections, household first; with one kind
 * there is nothing to tell apart, so it stays the one list.
 */
export function BudgetsSections({
  budgets,
  reviewLink,
}: {
  budgets: BudgetFull[];
  reviewLink?: React.ReactNode;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const groups = groupBudgetsByVisibility(budgets);
  const totals = budgetsTotals(budgets);
  const [first] = budgets;
  const monthName = first
    ? format(new Date(first.year, first.month - 1, 1), "LLLL", {
        locale: getDateFnsLocale(locale),
      })
    : "";

  return (
    <>
      {first && totals ? (
        <BudgetLead
          name={monthName}
          {...totals}
          period={first.period}
          currency={first.currencyCode}
        >
          {budgets.some((budget) => budget.rolloverComplete === false) ? (
            <p role="note" className="text-muted-foreground text-sm">
              {t("budgetPage.rollover-incomplete-month")}
            </p>
          ) : null}
        </BudgetLead>
      ) : null}
      {groups.map((group) => (
        <Section
          key={group.visibility}
          id={`${group.visibility}-budgets-heading`}
          title={
            groups.length > 1
              ? t(`budgetVisibility.${group.visibility}-budgets`)
              : t("budgetPage.your-budgets")
          }
        >
          <BudgetsTable budgets={group.budgets} />
        </Section>
      ))}
      {reviewLink}
      <SectionRow>
        <BudgetsNearLimit budgets={budgets} monthName={monthName} />
        <GoalsBudgetSection />
      </SectionRow>
    </>
  );
}
