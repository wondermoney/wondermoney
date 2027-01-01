import assert from "node:assert/strict";

import type { QueryClient } from "@tanstack/react-query";
import { test } from "vitest";

import {
  availableToAssignInQueryKey,
  availableToAssignQueryKey,
  goalQueryKey,
  goalsQueryKey,
} from "@/lib/api/goals/keys";
import { installmentPlanKeys } from "@/lib/api/installment-plans/keys";
import { reportsKeys } from "@/lib/api/reports/keys";
import {
  ACCOUNT_SCREENS,
  inScreenOrder,
  notRefetched,
  RECURRING_SCREENS,
  refetchedTwice,
  refetchesAfter,
  RETYPED_SCREENS,
  type Screen,
  screensRefetchedBy,
  SPENDING_SCREENS,
  TRANSACTION_LIST_SCREENS,
  TRANSACTION_SCREENS,
} from "@/lib/query/refetch-test-utils";

import {
  invalidateAccounts,
  invalidateBudgets,
  invalidateCategories,
  invalidateGoals,
  invalidateHiddenTransactions,
  invalidateMovedTransactions,
  invalidateNetWorth,
  invalidateRecurring,
  invalidateRetypedTransactions,
  invalidateRuleRun,
  invalidateSpendingOwners,
  invalidateSpendingTotals,
  invalidateSplitTransactions,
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

test("a rule run refreshes what a category, a hidden row and a new name move, once", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateRuleRun(qc),
    [
      ...RETYPED_SCREENS,
      "account",
      "accounts",
      "installmentPlans",
      "loan",
      "loanRepayments",
    ],
  );
});

test("invalidateAccounts refreshes the accounts, their forecast and bills calendar, and everything built from their rows", async () => {
  await assertRefreshesOnce((qc) => invalidateAccounts(qc), ACCOUNT_SCREENS);
});

test("invalidateCategories refreshes the category lists, every spending total and the recurring items that name it, once", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateCategories(qc),
    [...SPENDING_SCREENS, "categories", "configs", "recurringItems"],
  );
});

test("invalidateRecurring refreshes the bills calendar, both forecasts and transaction badges", async () => {
  await assertRefreshesOnce(
    (qc) => invalidateRecurring(qc),
    [...RECURRING_SCREENS, ...TRANSACTION_LIST_SCREENS, "budgetForecast"],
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
  assert.ok(
    refetched.includes("insights"),
    "Home's insights warn about the budget's pace",
  );
  assert.equal(
    refreshCount,
    1,
    "budget edit/delete should refresh route-backed server component data",
  );
});

test("card activity refreshes installment matches, commitments and suggestions once", async () => {
  const fetched = await refetchesAfter(
    [
      installmentPlanKeys.list(7),
      installmentPlanKeys.detail(5),
      installmentPlanKeys.suggestions(),
      installmentPlanKeys.commitments(),
    ],
    invalidateAccounts,
  );
  assert.deepEqual(notRefetched(fetched), []);
  assert.deepEqual(refetchedTwice(fetched), []);
});

test("account balance changes refresh goal funding, details and available cash once", async () => {
  const fetched = await refetchesAfter(
    [[...goalsQueryKey, {}], availableToAssignQueryKey, goalQueryKey(7)],
    invalidateAccounts,
  );
  assert.deepEqual(notRefetched(fetched), []);
  assert.deepEqual(refetchedTwice(fetched), []);
});

test("budget edits and spending changes each refresh budget versus actual once", async () => {
  for (const action of [invalidateBudgets, invalidateSpendingTotals]) {
    const fetched = await refetchesAfter(
      [reportsKeys.budgetVsActual({})],
      action,
    );
    assert.deepEqual(notRefetched(fetched), []);
    assert.deepEqual(refetchedTwice(fetched), []);
  }
});

// The assign dialog and the suggested contribution show what budget categories hold.
const HELD_KEYS = [
  availableToAssignQueryKey,
  availableToAssignInQueryKey("USD"),
];

test.each([
  ["a budget edit, an adjustment or a move", invalidateBudgets],
  ["spending that counts differently", invalidateSpendingTotals],
  ["a category that stops counting as spending", invalidateCategories],
  ["another category or type", invalidateRetypedTransactions],
  ["a split", invalidateSplitTransactions],
  ["a hidden row", invalidateHiddenTransactions],
  ["a rule run", invalidateRuleRun],
  ["a new row", invalidateAccounts],
  ["another amount or date, or a delete", invalidateMovedTransactions],
  ["a change to a goal", invalidateGoals],
])(
  "what budget categories hold is read again once after %s",
  async (_change, action) => {
    const fetched = await refetchesAfter(HELD_KEYS, (qc) => action(qc));
    assert.deepEqual([...fetched.values()], [1, 1]);
  },
);

test("what budget categories hold is the household's, so it stays when spending moves between members", async () => {
  const fetched = await refetchesAfter(HELD_KEYS, invalidateSpendingOwners);
  assert.deepEqual([...fetched.values()], [0, 0]);
});

test("a change to a goal refreshes the goals, the budgets and budget versus actual, each once", async () => {
  const keys = [
    [...goalsQueryKey, {}],
    ["budgets-full"],
    ["budget", 3],
    reportsKeys.budgetVsActual({}),
  ];
  const fetched = await refetchesAfter(keys, invalidateGoals);
  assert.deepEqual([...fetched.values()], [1, 1, 1, 1]);
});
