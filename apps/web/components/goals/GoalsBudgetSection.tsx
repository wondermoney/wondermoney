"use client";

import { roundDownToCurrency } from "@wondermoney/shared/budget-recurrence";
import { Target } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/components/ui/Link";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/RuledSection";
import type { Goal } from "@/lib/api/goals/types";
import useGoals from "@/lib/api/goals/useGoals";
import { isPaymentTooLow } from "@/lib/goals/progress";
import { useFormatGoalCurrency } from "@/lib/goals/useFormatGoalCurrency";
import { cn } from "@/lib/utils";

function getCurrencyCode(goal: Goal) {
  return (
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" && goal.currencyKey?.code
      ? goal.currencyKey.code
      : null)
  );
}

/**
 * The goals beside a budget: what each holds of its target, and what it still
 * needs this month when it is behind. Nothing at all without goals.
 */
export default function GoalsBudgetSection() {
  const t = useTranslations();
  const locale = useLocale();
  const formatGoalCurrency = useFormatGoalCurrency();
  const { data, isError, isLoading } = useGoals();
  const goals = data?.goals ?? [];

  if (isLoading || isError || goals.length === 0) return null;

  return (
    <Section
      id="budget-goals-heading"
      title={t("goals.goals-reserves")}
      aside={<Link href="/goals">{t("budgetPage.all-goals")}</Link>}
    >
      <ul className="divide-border divide-y">
        {goals.map((goal) => {
          const currency = getCurrencyCode(goal);
          const summary = goal.summary;
          const status = summary?.status ?? goal.status;
          const statusLabel = t(
            summary && isPaymentTooLow(summary)
              ? "goals.debt-never-pays-off"
              : `goals.status-${status.replace("_", "-")}`,
          );
          const behind = status === "behind";
          const money = (value: number | null | undefined) =>
            value == null ? "—" : formatGoalCurrency(value, currency, locale);

          return (
            <li key={goal.goalKey} className="py-3 first:pt-0">
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg"
                >
                  <Target className="size-4.5" />
                </span>
                <div className="flex min-w-0 flex-1 justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <Link
                      href={`/goals/${goal.goalKey}`}
                      className="text-foreground block truncate font-medium"
                    >
                      {goal.name}
                    </Link>
                    <span
                      className={cn(
                        "block text-xs",
                        behind ? "text-warning-text" : "text-muted-foreground",
                      )}
                    >
                      {behind && (summary?.monthlyShortfall ?? 0) > 0
                        ? t("budgetPage.goal-short", {
                            status: statusLabel,
                            amount: money(summary?.monthlyShortfall),
                          })
                        : statusLabel}
                    </span>
                  </div>
                  <div className="shrink-0 text-right font-mono">
                    <span className="text-foreground block">
                      {money(
                        summary &&
                          roundDownToCurrency(
                            summary.availableAmount,
                            currency ?? "",
                          ),
                      )}
                    </span>
                    {goal.targetAmount == null ? null : (
                      <span className="text-muted-foreground block text-xs">
                        {t("budgetPage.of-amount", {
                          amount: money(goal.targetAmount),
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {summary && goal.targetAmount != null ? (
                <Progress
                  aria-hidden="true"
                  value={Math.min(Math.max(summary.progressPercentage, 0), 100)}
                  className="bg-border mt-3"
                  indicatorClassName="bg-chart-1"
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
