import {
  roundDownToCurrency,
  roundUpToCurrency,
} from "@wondermoney/shared/budget-recurrence";

import type { Goal } from "@/lib/api/goals/types";

export function goalCurrency(goal: Goal): string | null {
  return (
    goal.currencyCode ??
    (typeof goal.currencyKey === "object" && goal.currencyKey?.code
      ? goal.currencyKey.code
      : null)
  );
}

/**
 * What is set aside across the goals being saved for, against their targets.
 * A debt goal counts down, not up, so it is not in the sum. Null when there is
 * nothing to add or the goals are in more than one currency.
 */
export function goalsTotal(goals: Goal[]): {
  available: number;
  target: number;
  percent: number;
  neededThisMonth: number;
  assignedThisMonth: number;
  currency: string;
} | null {
  const saving = goals.filter((goal) => goal.type !== "debt_paydown");
  const currency = saving[0] ? goalCurrency(saving[0]) : null;
  if (!currency || saving.some((goal) => goalCurrency(goal) !== currency))
    return null;

  const sum = (pick: (goal: Goal) => number | null | undefined) =>
    saving.reduce((total, goal) => total + (pick(goal) ?? 0), 0);
  const target = sum((goal) => goal.targetAmount);
  // A goal past its target does not fill in for another one.
  const filled = sum((goal) =>
    Math.min(
      goal.targetAmount,
      (goal.targetAmount * (goal.summary?.progressPercentage ?? 0)) / 100,
    ),
  );
  return {
    // As each goal shows it, so the list adds up to this.
    available: sum((goal) =>
      roundDownToCurrency(goal.summary?.availableAmount ?? 0, currency),
    ),
    target,
    percent: target > 0 ? (filled / target) * 100 : 0,
    neededThisMonth: sum((goal) =>
      roundUpToCurrency(
        goal.summary?.requiredMonthlyContribution ?? 0,
        currency,
      ),
    ),
    assignedThisMonth: sum((goal) =>
      roundDownToCurrency(goal.summary?.assignedThisMonth ?? 0, currency),
    ),
    currency,
  };
}
