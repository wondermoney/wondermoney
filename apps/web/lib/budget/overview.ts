import { isOverPlan } from "@wondermoney/shared/budget-recurrence";

import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import type { BudgetRow, BudgetSubRow } from "@/lib/budget/rows";
import {
  calculatePlannedAndSpentValue,
  convertBudgetTemplatesIntoRows,
  getBudgetRowProgress,
  getBudgetRowRemaining,
  getMonthlyAvailableValue,
} from "@/lib/utils/budget";

export interface BudgetsTotals {
  planned: number;
  available: number;
  spent: number;
}

/**
 * The month of every budget as one, or null when adding them up would be
 * wrong: in different currencies, over different days, or watching the same
 * account, whose spending would then count twice.
 */
export function budgetsTotals(budgets: BudgetFull[]): BudgetsTotals | null {
  const [first] = budgets;
  if (!first) return null;
  const accounts = budgets.flatMap((budget) =>
    budget.accounts.map((account) => account.accountKey),
  );
  if (
    new Set(accounts).size !== accounts.length ||
    budgets.some(
      (budget) =>
        budget.currencyCode !== first.currencyCode ||
        budget.period.firstDay !== first.period.firstDay ||
        budget.period.lastDay !== first.period.lastDay,
    )
  )
    return null;

  return budgets.reduce<BudgetsTotals>(
    (sum, budget) => {
      const totals = calculatePlannedAndSpentValue(
        convertBudgetTemplatesIntoRows(budget.categories),
        budget.currencyCode,
      );
      return {
        planned: sum.planned + totals.totalPlanned,
        available: sum.available + totals.totalAvailable,
        spent: sum.spent + totals.totalSpent,
      };
    },
    { planned: 0, available: 0, spent: 0 },
  );
}

export interface LimitLine {
  budget: BudgetFull;
  row: BudgetSubRow;
  available: number;
  remaining: number;
  /** Spent as a share of what it may spend; null when it may spend nothing. */
  progress: number | null;
  over: boolean;
}

/**
 * The lines with the least room left, those over their plan first. A category
 * with subcategories is judged by them: one can be over while the parent,
 * which adds them up, still has room.
 */
export function closestToLimit(
  budgets: BudgetFull[],
  count: number,
): LimitLine[] {
  return budgets
    .flatMap((budget) =>
      convertBudgetTemplatesIntoRows(budget.categories)
        .flatMap((row): BudgetSubRow[] =>
          row.subRows.length > 0 ? row.subRows : [row],
        )
        .map((row) => {
          const available = getMonthlyAvailableValue(row);
          return {
            budget,
            row,
            available,
            remaining: getBudgetRowRemaining(row, budget.currencyCode),
            progress: getBudgetRowProgress(row),
            over: isOverPlan(row.spent, available, budget.currencyCode),
          };
        }),
    )
    .filter((line) => line.over || (line.progress ?? 0) > 0)
    .toSorted(
      (a, b) =>
        Number(b.over) - Number(a.over) ||
        (b.progress ?? Infinity) - (a.progress ?? Infinity),
    )
    .slice(0, count);
}

/** Nothing planned, carried, adjusted or spent, in the category or anything under it. */
export function isUnplanned(row: BudgetRow): boolean {
  return [row, ...row.subRows].every(
    (line) =>
      !line.budgeted && !line.rolledOver && !line.adjustment && !line.spent,
  );
}
