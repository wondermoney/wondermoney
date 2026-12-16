import Big from 'big.js';

import type { BudgetAllocationRow, BudgetSuppressionReason, SuppressedBudget } from './aggregation-types';

/**
 * Pure eligibility seam for Budget Allocation rows.
 *
 * The rule lives in one place so every aggregation method consumes the same suppression set
 * (validating per method lets them diverge, e.g. a row-by-row rather than whole-Budget filter):
 *
 *   - A Budget with any row linked to a foreign tenant is omitted from every aggregation.
 *   - The suppression reason precedence is load-bearing; do not reorder.
 *   - The aggregation service still owns the result shape (`{ valid, suppressed }`).
 *
 * No `DI.em`, no module-level state. Everything here is a pure function over plain objects so
 * tests can drive the helper directly without spinning up a database.
 */

export interface PartitionedAllocations {
  /** Allocations that survived whole-Budget suppression, in their original query order. */
  rows: BudgetAllocationRow[];
  /** Budgets withheld from aggregation, in ascending `budgetKey` order. */
  suppressedBudgets: SuppressedBudget[];
}

/**
 * Group raw allocation rows by `budgetKey` first, then assign each Budget a single suppression
 * reason (or none). Caller-supplied row order is preserved within each Budget, and suppression
 * reasons appear in ascending `budgetKey` order.
 */
export function partitionByEligibility(
  rows: readonly BudgetAllocationRow[],
  scope: { tenantKey: number },
): PartitionedAllocations {
  const eligibleRows = rows.filter((row) => row.parentCategoryKey != null && (row.amountAvailable !== undefined || new Big(row.amountBudgeted).gt(0)));
  const budgets = new Map<number, BudgetAllocationRow[]>();
  for (const row of eligibleRows) {
    const budget = budgets.get(row.budgetKey) ?? [];
    budget.push(row);
    budgets.set(row.budgetKey, budget);
  }

  const validRows: BudgetAllocationRow[] = [];
  const suppressedBudgets: SuppressedBudget[] = [];
  for (const [budgetKey, budgetRows] of [...budgets.entries()].sort(([left], [right]) => left - right)) {
    const reason = suppressionReasonForBudget(budgetRows, scope.tenantKey);
    if (reason) suppressedBudgets.push({ budgetKey, reason });
    else validRows.push(...budgetRows);
  }
  return { rows: validRows, suppressedBudgets };
}

/**
 * Suppression precedence is load-bearing and matches the historical caller validation:
 * no accounts at all, then any unusable (deleted) account, then any account belonging to another
 * tenant. A closed account is not unusable: its spending still counts in the months it is linked
 * to (`budgetScope` in `spending.ts`), so the month reads the same as before it was closed. Who
 * owns an account does not matter either: a household budget covers every member's accounts, and
 * its spending counts only the rows the member sees (`getBudgetRowSpending`), as the budget page
 * does.
 */
export function suppressionReasonForBudget(
  rows: readonly BudgetAllocationRow[],
  tenantKey: number,
): BudgetSuppressionReason | null {
  if (rows.every((row) => row.accountKey == null)) return 'budget_no_accounts';
  if (rows.some((row) => row.accountKey == null || row.accountDeleted)) return 'budget_account_unavailable';
  if (rows.some((row) => row.accountTenantKey !== tenantKey)) return 'budget_account_tenant_mismatch';
  return null;
}

/**
 * Dedupes allocation rows by `budgetTemplateCategoryKey`, preserving first-occurrence order. The
 * raw allocation query may emit multiple rows per allocation (one per linked account), so callers
 * that want one-row-per-allocation consume this.
 */
export function uniqueAllocations(rows: readonly BudgetAllocationRow[]): BudgetAllocationRow[] {
  return [...new Map(rows.map((row) => [row.budgetTemplateCategoryKey, row])).values()];
}
