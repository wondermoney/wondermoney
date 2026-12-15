import type { QueryClient } from "@tanstack/react-query";

import { reportsKeys } from "@/lib/api/reports/keys";

/**
 * Centralized query invalidation helpers to reduce duplication across components.
 *
 * Each helper names every key once: invalidating a key a second time (or a key
 * and its prefix) cancels the refetch the first call started and starts it
 * again, one wasted request per active query. Compose helpers instead of
 * calling two that overlap.
 */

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

export const invalidateBudgets = async (
  qc: QueryClient,
  options?: InvalidateBudgetsOptions,
) => {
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
    qc.invalidateQueries({ queryKey: ["reports"] }),
    invalidateBudgets(qc),
  ]);
};

export const invalidatePortfolios = (qc: QueryClient) => {
  qc.invalidateQueries({ queryKey: ["portfolios"] });
  qc.invalidateQueries({ queryKey: ["portfolio"] });
  qc.invalidateQueries({ queryKey: ["portfolio-holdings"] });
  qc.invalidateQueries({ queryKey: ["portfolios-holdings"] });
  qc.invalidateQueries({ queryKey: ["portfolio-transactions"] });
  qc.invalidateQueries({ queryKey: ["portfolio-metrics"] });
  qc.invalidateQueries({ queryKey: ["portfolio-calendar"] });
  qc.invalidateQueries({ queryKey: ["dividend-income"] });
  qc.invalidateQueries({ queryKey: ["realized-gains"] });
  qc.invalidateQueries({ queryKey: ["holding-totals"] });
};

export const invalidatePortfolioDetail = (
  qc: QueryClient,
  portfolioId?: number,
) => {
  qc.invalidateQueries({ queryKey: ["portfolio-dashboard"] });
  qc.invalidateQueries({ queryKey: ["portfolio-performance"] });
  qc.invalidateQueries({ queryKey: ["portfolio-top-movers"] });
  qc.invalidateQueries({ queryKey: ["portfolio-allocation"] });
  qc.invalidateQueries({ queryKey: ["portfolio-holdings"] });
  qc.invalidateQueries({ queryKey: ["portfolio-transactions"] });
  qc.invalidateQueries({ queryKey: ["portfolios-transactions"] });
  qc.invalidateQueries({ queryKey: ["holding-totals"] });
  if (portfolioId !== undefined) {
    qc.invalidateQueries({ queryKey: ["portfolio-dashboard", portfolioId] });
    qc.invalidateQueries({ queryKey: ["portfolio-performance", portfolioId] });
    qc.invalidateQueries({ queryKey: ["portfolio-top-movers", portfolioId] });
    qc.invalidateQueries({ queryKey: ["portfolio-allocation", portfolioId] });
    qc.invalidateQueries({ queryKey: ["portfolio-holdings", portfolioId] });
    qc.invalidateQueries({
      queryKey: ["portfolio-transactions", { portfolioId }],
    });
    qc.invalidateQueries({
      queryKey: ["portfolios-transactions", { portfolioId }],
    });
  }
  qc.invalidateQueries({ queryKey: ["portfolio-history-status"] });
  qc.invalidateQueries({ queryKey: ["portfolio"] });
};

/** The transaction lists and the account figures read off them. */
export const invalidateTransactions = async (qc: QueryClient) => {
  await Promise.all(
    [
      ["transactions"],
      ["accounts-transactions"],
      ["accounts-transactions-infinite"],
      ["account-transactions"],
      // The home screen's "N to review" line.
      ["account-transaction-review-summary"],
      ["accounts-metrics"],
      ["account-metrics"],
      ["accounts-cashflow"],
      ["transactions-category-spending"],
      ["net-worth"],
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
