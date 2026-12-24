// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  MOVED_SCREENS,
  RETYPED_SCREENS,
  screensRefetchedBy,
} from "@/lib/query/refetch-test-utils";

import { useUpdateAccountOwnership } from "../useAccountOwnership";
import { useReorderAccounts } from "../useAccounts";
import { useUpdateAccountShares } from "../useAccountShares";
import useDeleteAccount from "../useDeleteAccount";
import {
  useDeleteTransaction,
  useDeleteTransactions,
} from "../useDeleteTransactions";
import { useEditTransactionCategory } from "../useEditTransaction";

const apiMock = vi.hoisted(() => ({
  delete: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("deleting transactions refreshes the accounts, the loans, the groups and every list, total, report and budget, once each", async () => {
  apiMock.delete.mockResolvedValue({
    data: { deletedTransactionIds: [11], skipped: [] },
  });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteTransactions, { transactionIds: [11] }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(MOVED_SCREENS));
});

test("deleting one transaction refreshes the same screens as a bulk delete", async () => {
  apiMock.delete.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteTransaction, 11),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(MOVED_SCREENS));
});

test("deleting an account refreshes cash flow, net worth, spending, budgets, reports and the paged lists, once each", async () => {
  apiMock.delete.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteAccount, { accountKey: 7 }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(MOVED_SCREENS));
});

test("reordering accounts refetches the accounts list and Home's cards only", async () => {
  apiMock.put.mockResolvedValue({ data: undefined });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useReorderAccounts, [3, 1, 2]),
  );

  assert.deepEqual(refetched, ["accounts", "cardSummaries"]);
});

test("an inline category change refreshes the paged ledgers, the review count, every spending total, the bills and the groups", async () => {
  apiMock.patch.mockResolvedValue({ data: {} });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useEditTransactionCategory, {
      transactionKey: 11,
      categoryKey: "4",
    }),
  );

  assert.deepEqual(apiMock.patch.mock.calls[0], [
    "/v1/account/transaction/11",
    { categoryKey: "4" },
  ]);
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(RETYPED_SCREENS));
});

test("saving ownership or sharing leaves the refresh to the edit sheet, which runs it once", async () => {
  apiMock.put.mockResolvedValue({ data: { members: [] } });

  for (const run of [
    (client: Parameters<typeof runMutation>[0]) =>
      runMutation(client, () => useUpdateAccountOwnership(7), {
        shares: [],
      } as never),
    (client: Parameters<typeof runMutation>[0]) =>
      runMutation(client, () => useUpdateAccountShares(7), {
        members: [],
      } as never),
  ]) {
    const { refetched } = await screensRefetchedBy(run);
    assert.deepEqual(refetched, []);
  }
});
