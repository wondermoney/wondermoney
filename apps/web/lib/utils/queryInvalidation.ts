import type { QueryClient } from "@tanstack/react-query";

import { creditCardStatementsRootKey } from "@/lib/api/account/creditCardStatementsKeys";
import { creditCardSummariesRootKey } from "@/lib/api/account/creditCardSummariesKeys";
import {
  expenseGroupKeys,
  settlementSuggestionsRootKey,
} from "@/lib/api/expense-group/keys";
import {
  availableToAssignQueryKey,
  goalDetailsRootKey,
  goalsQueryKey,
} from "@/lib/api/goals/keys";
import { insightsRootKey } from "@/lib/api/insights/keys";
import { installmentPlansRootKey } from "@/lib/api/installment-plans/keys";
import { loanDetailsRootKey, loanKeys } from "@/lib/api/loan/keys";
import { invalidateSecuredAssets } from "@/lib/api/loan/secured-assets";
import { reportsKeys } from "@/lib/api/reports/keys";

/**
 * Centralized query invalidation helpers to reduce duplication across components.
 *
 * Each helper names every key once: invalidating a key a second time (or a key
 * and its prefix) cancels the refetch the first call started and starts it
 * again, one wasted request per active query. Compose helpers instead of
 * calling two that overlap.
 */

export const transactionListKeys = [
  ["transactions"],
  ["accounts-transactions"],
  ["accounts-transactions-infinite"],
  ["account-transactions"],
] as const;

/** Resolves once the transaction lists on screen that are being read again have been. */
export const transactionListsRead = (qc: QueryClient) =>
  Promise.all(
    transactionListKeys.map((queryKey) =>
      // Joins the reads under way instead of starting them over.
      qc.refetchQueries({ queryKey, type: "active" }, { cancelRefetch: false }),
    ),
  );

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
 * The accounts themselves, their balance forecast and the bills calendar, and
 * every list, total, report and budget built from their rows (the budget
 * forecast among the budgets).
 */
const invalidateAccountRows = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["account"] }),
    qc.invalidateQueries({ queryKey: ["accounts"] }),
    // Account balances fund linked goals and determine available cash. What budget categories hold
    // is read with it, so the spending below leaves that out.
    qc.invalidateQueries({ queryKey: goalsQueryKey }),
    qc.invalidateQueries({ queryKey: goalDetailsRootKey }),
    // New card rows can match installments and change the suggested plans.
    qc.invalidateQueries({ queryKey: installmentPlansRootKey }),
    qc.invalidateQueries({ queryKey: ["categories"] }),
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    invalidateSpendingAndInsights(qc),
  ]);
};

/** Which rows are offered as a loan repayment or to settle up with: visible, not transfers, not linked. */
export const invalidateLinkChoices = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: settlementSuggestionsRootKey }),
    qc.invalidateQueries({
      queryKey: loanDetailsRootKey,
      predicate: (query) => query.queryKey[2] === "repayment-candidates",
    }),
  ]);

/**
 * After an account gains rows or its balance moves (a transaction added or
 * imported, an account recalculated or synced): everything built from its
 * rows, and the rows offered to link.
 */
export const invalidateAccounts = async (qc: QueryClient) => {
  await Promise.all([invalidateAccountRows(qc), invalidateLinkChoices(qc)]);
};

/**
 * After a row that was already there changes its amount or its date, or is deleted (alone, with
 * others or with its account): what a new row moves (`invalidateAccounts`), and what may count it
 * already. That is the loans it repays, with the assets they are secured against, and the expense
 * groups it is shared or settled in.
 */
export const invalidateMovedTransactions = async (qc: QueryClient) => {
  await Promise.all([
    invalidateAccountRows(qc),
    qc.invalidateQueries({ queryKey: loanKeys.all }),
    qc.invalidateQueries({ queryKey: loanDetailsRootKey }),
    invalidateSecuredAssets(qc),
    qc.invalidateQueries({ queryKey: expenseGroupKeys.all }),
    qc.invalidateQueries({ queryKey: settlementSuggestionsRootKey }),
  ]);
};

/**
 * After a row gets another category, or is marked as a transfer or back: every spending total, and
 * what counts only rows that are not transfers. The API pairs transfers again after either, so a
 * payment can stop or start settling a bill. An expense group shows its expenses' category.
 */
export const invalidateRetypedTransactions = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingTotals(qc),
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    qc.invalidateQueries({ queryKey: expenseGroupKeys.all }),
    invalidateLinkChoices(qc),
  ]);
};

/**
 * After a row is split, or put together again: every spending total, the bills (a line in Income
 * keeps the row out of a transfer pair, so the API pairs transfers again and a payment can stop or
 * start settling one) and the rows offered to link.
 */
export const invalidateSplitTransactions = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingTotals(qc),
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    invalidateLinkChoices(qc),
  ]);
};

/**
 * The accounts with the figures beside their balance: the available balance, which leaves out a hidden
 * pending row, and the expected one, which counts the entries the bank has not sent.
 */
const invalidateAvailableBalances = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: ["account"] }),
    qc.invalidateQueries({ queryKey: ["accounts"] }),
  ]);

/**
 * After rows are hidden or shown again: every spending total, the available balances, and what is
 * suggested from the rows in view (installment plans, loan repayments, settling up). The booked
 * balance still counts them, so the goals and the forecast do not move.
 */
export const invalidateHiddenTransactions = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingTotals(qc),
    invalidateAvailableBalances(qc),
    qc.invalidateQueries({ queryKey: installmentPlansRootKey }),
    invalidateLinkChoices(qc),
  ]);
};

/**
 * After a person says that the bank's balance has an entry they typed, or takes that back: the rows,
 * the running balances and the account figures read off them, net worth over time, the accounts'
 * expected balance and the entry's own history. The accounts' balances and all spending stay.
 */
export const invalidateBankWait = async (
  qc: QueryClient,
  transactionKey: number,
) => {
  await Promise.all([
    invalidateTransactions(qc),
    invalidateAvailableBalances(qc),
    qc.invalidateQueries({ queryKey: netWorthHistoryKey }),
    qc.invalidateQueries({ queryKey: ["transaction-history", transactionKey] }),
  ]);
};

/**
 * After rules ran over the existing rows. A rule can set a category, hide a row and rename it, and
 * bills, installment plans, loans and expense groups all show or find a row by its name.
 */
export const invalidateRuleRun = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingTotals(qc),
    invalidateAvailableBalances(qc),
    qc.invalidateQueries({ queryKey: installmentPlansRootKey }),
    ...RECURRING_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
    qc.invalidateQueries({ queryKey: expenseGroupKeys.all }),
    qc.invalidateQueries({ queryKey: settlementSuggestionsRootKey }),
    qc.invalidateQueries({ queryKey: loanDetailsRootKey }),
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

/** The budgets' own screens, budget versus actual, and the pace Home's insights warn about. */
const invalidateBudgetFigures = async (qc: QueryClient) => {
  await Promise.all([
    invalidateBudgetQueries(qc),
    qc.invalidateQueries({ queryKey: reportsKeys.budgetVsActualRoot }),
    qc.invalidateQueries({ queryKey: insightsRootKey }),
  ]);
};

/**
 * After a budget changes: its figures, and what its categories hold, which is read with the money
 * that can be assigned to goals.
 */
export const invalidateBudgets = async (
  qc: QueryClient,
  options?: InvalidateBudgetsOptions,
) => {
  await Promise.all([
    invalidateBudgetFigures(qc),
    qc.invalidateQueries({ queryKey: availableToAssignQueryKey }),
  ]);
  options?.refresh?.();
};

/**
 * After a goal or its money changes: the goals, with the money that can be assigned to them, and the
 * budgets, which plan their contributions. The goal's own page is the caller's.
 */
export const invalidateGoals = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: goalsQueryKey }),
    invalidateBudgetFigures(qc),
  ]);
};

/**
 * A category's "Counts as spending" flag moves every spending total, and the
 * transaction rows and the recurring items carry the category too.
 */
export const invalidateCategories = async (qc: QueryClient) => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["categories"] }),
    qc.invalidateQueries({ queryKey: ["configs"] }),
    qc.invalidateQueries({ queryKey: ["recurring-items"] }),
    invalidateSpendingTotals(qc),
  ]);
};

const invalidateSpendingAndInsights = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingOwners(qc),
    qc.invalidateQueries({ queryKey: insightsRootKey }),
  ]);
};

/**
 * After what a row counts as spending changes (shared in a group, repaying a loan): the
 * transaction lists, home cash flow and insights, reports and budgets, with what the budgets'
 * categories still hold.
 */
export const invalidateSpendingTotals = async (qc: QueryClient) => {
  await Promise.all([
    invalidateSpendingAndInsights(qc),
    qc.invalidateQueries({ queryKey: availableToAssignQueryKey }),
  ]);
};

/**
 * After spending moves between a member and Shared: every total that can be read per member.
 * Home's insights, and what budget categories hold, are the household's, whoever spent it.
 */
export const invalidateSpendingOwners = async (qc: QueryClient) => {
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
      ...transactionListKeys,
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
    ...transactionListKeys.map((queryKey) => qc.invalidateQueries({ queryKey })),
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
