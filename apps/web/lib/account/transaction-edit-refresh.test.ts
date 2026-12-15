import assert from "node:assert/strict";

import { test } from "vitest";

import {
  ACCOUNT_SCREENS,
  inScreenOrder,
  LOAN_SCREENS,
  type Screen,
  screensRefetchedBy,
  SPENDING_SCREENS,
} from "@/lib/query/refetch-test-utils";

import {
  refreshAfterTransactionEdit,
  type TransactionEditSaved,
} from "./transaction-edit-refresh";

const nothing: TransactionEditSaved = {
  amount: false,
  transfer: false,
  split: false,
  tags: false,
  date: false,
};

async function assertRefreshesOnce(
  saved: TransactionEditSaved,
  screens: Screen[],
) {
  const { refetched, twice } = await screensRefetchedBy((qc) =>
    refreshAfterTransactionEdit(qc, 31, saved),
  );
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(screens));
}

test("an amount moves the account's balance: the accounts, the forecast and every total", async () => {
  await assertRefreshesOnce({ ...nothing, amount: true }, [
    ...ACCOUNT_SCREENS,
    "transactionHistory",
  ]);
});

test("a date also moves the loans that count the row as a repayment", async () => {
  await assertRefreshesOnce({ ...nothing, date: true }, [
    ...ACCOUNT_SCREENS,
    "transactionHistory",
    ...LOAN_SCREENS,
  ]);
});

test("a transfer flag or a split moves the spending totals", async () => {
  for (const saved of [
    { ...nothing, transfer: true },
    { ...nothing, split: true },
  ]) {
    await assertRefreshesOnce(saved, [
      ...SPENDING_SCREENS,
      "transactionHistory",
    ]);
  }
});

test("tags alone refresh the tag list, the lists and the reports", async () => {
  await assertRefreshesOnce({ ...nothing, tags: true }, [
    "tags",
    "ledger",
    "pagedLedger",
    "accountLedger",
    "netWorthHistory",
    "spendingReport",
    "transactionHistory",
  ]);
});

test("everything at once refreshes each screen once", async () => {
  await assertRefreshesOnce(
    { amount: true, transfer: true, split: true, tags: true, date: true },
    [...ACCOUNT_SCREENS, "tags", "transactionHistory", ...LOAN_SCREENS],
  );
});

test("nothing saved refreshes nothing", async () => {
  await assertRefreshesOnce(nothing, []);
});
