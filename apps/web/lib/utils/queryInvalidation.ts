import type { QueryClient } from "@tanstack/react-query";

import { creditCardStatementsRootKey } from "@/lib/api/account/creditCardStatementsKeys";
import { creditCardSummariesRootKey } from "@/lib/api/account/creditCardSummariesKeys";
import { goalDetailsRootKey, goalsQueryKey } from "@/lib/api/goals/keys";
import { installmentPlansRootKey } from "@/lib/api/installment-plans/keys";
import { reportsKeys } from "@/lib/api/reports/keys";

/**
 * Centralized query invalidation helpers to reduce duplication across components.
 *
 * Each helper names every key once: invalidating a key a second time (or a key
 * and its prefix) cancels the refetch the first call started and starts it
 * again, one wasted request per active query. Compose helpers instead of
 * calling two that overlap.
 */

const TRANSACTION_LIST_KEYS = [
  ["transactions"],
  ["accounts-transactions"],
  ["accounts-transactions-infinite"],
  ["account-transactions"],
] as const;

/**
 * The recurring series and their projections. The API runs recurring detection
 * after every transaction it inserts (manual, receipt, import, first sync),
 * which can mark an occurrence paid, move a series' next date or add a series,
 * and the balance forecast starts from the account's current balance.
 */
const RECURRING_KEYS = [
  ["recurring-items"],
  ["recurring-summary"],
  ["recurring-occurrences"],
  ["account-forecast"],
] as const;

/**
 * After anything that moves an account's rows or balance (a transaction added,
 * imported or deleted, an account recalculated, synced or deleted): the
 * accounts themselves, their balance forecast and the bills calendar, and
 * every list, total, report and budget built from their rows (the budget
 * forecast among the budgets).
 */
export const invalidateAccounts = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["account"] }),
    qc.invalidateQueries({ queryKey: ["accounts"] }),
    // Account balances fund linked goals and determine available cash.
    qc.invalidateQueries({ queryKey: goalsQueryKey }),
    qc.invalidateQueries({ queryKey: goalDetailsRootKey }),
    // New card rows can match installments and change the suggested plans.
    qc.invalidateQueries({ queryKey: installmentPlansRootKey }),
    qc.invalidateQueries({ queryKey: ["categories"] }),
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    invalidateSpendingTotals(qc),
  ]);
};

/** The net-worth chart's series, under the reports key the live chart reads. */
export const netWorthHistoryKey = [
  ...reportsKeys.all,
  "net-worth-history",
] as const;

/** Net worth today (home, loans) and over time (home's chart, the report). */
export const invalidateNetWorth = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["net-worth"] }),
    qc.invalidateQueries({ queryKey: netWorthHistoryKey }),
  ]);
};

interface InvalidateBudgetsOptions {
  refresh?: () => void;
}

const invalidateBudgetQueries = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["budgets"] }),
    qc.invalidateQueries({ queryKey: ["budgets-full"] }),
    qc.invalidateQueries({ queryKey: ["budget"] }),
    qc.invalidateQueries({ queryKey: ["budget-template"] }),
    qc.invalidateQueries({ queryKey: ["budget-template-year"] }),
    qc.invalidateQueries({ queryKey: ["budget-template-year-month"] }),
    qc.invalidateQueries({ queryKey: ["budget-template-year-until-month"] }),
    qc.invalidateQueries({ queryKey: ["budget-accounts"] }),
    qc.invalidateQueries({ queryKey: ["budgets-transactions"] }),
    qc.invalidateQueries({ queryKey: ["budgets-metrics"] }),
  ]);
};

export const invalidateBudgets = async (
  qc: QueryClient,
  options?: InvalidateBudgetsOptions,
) => {
  await Promise.all([
    invalidateBudgetQueries(qc),
    qc.invalidateQueries({ queryKey: reportsKeys.budgetVsActualRoot }),
  ]);
  options?.refresh?.();
};

/**
 * A category's "Counts as spending" flag moves every spending total, and the
 * transaction rows carry the category too.
 */
export const invalidateCategories = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["categories"] }),
    qc.invalidateQueries({ queryKey: ["configs"] }),
    invalidateSpendingTotals(qc),
  ]);
};

/**
 * After a row stops or starts counting as spending (marked as a transfer, or
 * un-marked): the transaction lists, home cash flow, reports and budgets.
 */
export const invalidateSpendingTotals = async (qc: QueryClient) => {
  await Promise.all([
    invalidateTransactions(qc),
    qc.invalidateQueries({ queryKey: reportsKeys.all }),
    invalidateBudgetQueries(qc),
  ]);
};

/** The transaction lists and the account figures read off them. */
export const invalidateTransactions = async (qc: QueryClient) => {
  await Promise.all(
    [
      ...TRANSACTION_LIST_KEYS,
      // The home screen's "N to review" line.
      ["account-transaction-review-summary"],
      ["accounts-metrics"],
      ["account-metrics"],
      // The balance charts' daily series.
      ["account-balance-series"],
      ["accounts-cashflow"],
      ["transactions-category-spending"],
      ["net-worth"],
      // A card's statements (its tab, and the statement open there) and Home's credit cards:
      // each statement is totalled from the card's rows.
      creditCardStatementsRootKey,
      creditCardSummariesRootKey,
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  );
};

/**
 * A confirmed, dismissed or edited series moves every projection of it: the
 * bills calendar, the accounts' balance forecast and the budgets' forecast.
 */
export const invalidateRecurring = async (qc: QueryClient) => {
  await Promise.all([
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    // Ledger rows carry the series type and status.
    ...TRANSACTION_LIST_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    // `["budget", budgetKey, "forecast", months]`: only the forecast, not the
    // rest of the budget.
    qc.invalidateQueries({
      queryKey: ["budget"],
      predicate: (query) => query.queryKey[2] === "forecast",
    }),
  ]);
};

export const invalidateRequisitions = (qc: QueryClient) => {
  qc.invalidateQueries({ queryKey: ["requisitions"] });
  qc.invalidateQueries({ queryKey: ["requisition"] });
};
