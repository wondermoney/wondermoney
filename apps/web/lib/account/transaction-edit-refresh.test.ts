import assert from "node:assert/strict";

import { test } from "vitest";

import {
  inScreenOrder,
  MOVED_SCREENS,
  RETYPED_SCREENS,
  type Screen,
  screensRefetchedBy,
  SPLIT_SCREENS,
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

test("an amount or a date moves the account's balance, every total, the loans it repays and the groups it is in", async () => {
  for (const saved of [
    { ...nothing, amount: true },
    { ...nothing, date: true },
  ]) {
    await assertRefreshesOnce(saved, [...MOVED_SCREENS, "transactionHistory"]);
  }
});

test("a transfer flag moves the spending totals, the bills and the groups", async () => {
  await assertRefreshesOnce({ ...nothing, transfer: true }, [
    ...RETYPED_SCREENS,
    "transactionHistory",
  ]);
  await assertRefreshesOnce({ ...nothing, transfer: true, split: true }, [
    ...RETYPED_SCREENS,
    "transactionHistory",
  ]);
});

test("a split moves the spending totals, the bills and the rows offered to link", async () => {
  await assertRefreshesOnce({ ...nothing, split: true }, [
    ...SPLIT_SCREENS,
    "transactionHistory",
  ]);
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
    [...MOVED_SCREENS, "tags", "transactionHistory"],
  );
});

test("nothing saved refreshes nothing", async () => {
  await assertRefreshesOnce(nothing, []);
});
