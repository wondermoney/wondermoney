import assert from "node:assert/strict";

import type { QueryClient } from "@tanstack/react-query";
import { test } from "vitest";

import {
  ACCOUNT_SCREENS,
  inScreenOrder,
  RECURRING_SCREENS,
  type Screen,
  screensRefetchedBy,
  SPENDING_SCREENS,
  TRANSACTION_SCREENS,
} from "@/lib/query/refetch-test-utils";

import {
  invalidateAccounts,
  invalidateBudgets,
  invalidateCategories,
  invalidateNetWorth,
  invalidateRecurring,
  invalidateSpendingTotals,
  invalidateTransactions,
} from "./queryInvalidation";

/** `action` refetches exactly `screens`, each once. */
async function assertRefreshesOnce(
  action: (client: QueryClient) => unknown,
  screens: Screen[],
) {
  const { refetched, twice } = await screensRefetchedBy(action);
  assert.deepEqual(twice, [], "a query invalidated twice is fetched twice");
  assert.deepEqual(refetched, inScreenOrder(screens));
}

test("invalidateTransactions refreshes every list and account figure, once", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateTransactions(qc),
    TRANSACTION_SCREENS,
  );
});

test("adding a transaction on a card refreshes the card's statements and the one open in its tab", async () => {
  // The add-transaction modal runs `invalidateAccounts`.
  const { refetched, twice } = await screensRefetchedBy((qc) =>
    invalidateAccounts(qc),
  );
  assert.deepEqual(twice, []);
  for (const screen of ["cardStatements", "cardStatementDetail"] as const) {
    assert.ok(refetched.includes(screen), `${screen} is not refetched`);
  }
});

test("invalidateSpendingTotals adds the reports and the budgets", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateSpendingTotals(qc),
    SPENDING_SCREENS,
  );
});

test("invalidateAccounts refreshes the accounts, their forecast and bills calendar, and everything built from their rows", async () => {
  await assertRefreshesOnce((qc) => invalidateAccounts(qc), ACCOUNT_SCREENS);
});

test("invalidateCategories refreshes the category lists and every spending total, once", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateCategories(qc),
    [...SPENDING_SCREENS, "categories", "configs"],
  );
});

test("invalidateRecurring refreshes the bills calendar and both forecasts, not the rest of the budget", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateRecurring(qc),
    [...RECURRING_SCREENS, "budgetForecast"],
  );
});

test("invalidateNetWorth refreshes net worth today and the chart's history, not the other reports", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateNetWorth(qc),
    ["netWorth", "netWorthHistory"],
  );
});

test("invalidateBudgets refreshes route-backed budget overview data", async () => {
  let refreshCount = 0;
  const { refetched } = await screensRefetchedBy((qc) =>
    invalidateBudgets(qc, {
      refresh: () => {
        refreshCount += 1;
      },
    }),
  );

  assert.ok(
    refetched.includes("budgetsFull"),
    "budget edit/delete should invalidate the full budgets list used by overview rows",
  );
  assert.equal(
    refreshCount,
    1,
    "budget edit/delete should refresh route-backed server component data",
  );
});
