// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  ACCOUNT_SCREENS,
  inScreenOrder,
  MOVED_SCREENS,
  RETYPED_SCREENS,
  type Screen,
  screensRefetchedBy,
  TRANSACTION_SCREENS,
} from "@/lib/query/refetch-test-utils";

import useDeleteRequisition from "../../banking/useDeleteRequisition";
import { useUpdateAccountOwnership } from "../useAccountOwnership";
import { useUpdateAccountShares } from "../useAccountShares";
import { useAnswerBankWait } from "../useAnswerBankWait";
import useDeleteAccount from "../useDeleteAccount";
import {
  useDeleteTransaction,
  useDeleteTransactions,
} from "../useDeleteTransactions";
import useEditTransaction, {
  useEditTransactionCategory,
} from "../useEditTransaction";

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

test("only an edit of the amount or the date says that the person can be asked about an added entry", async () => {
  apiMock.patch.mockResolvedValue({ data: {} });
  for (const edit of [{ updatedAmount: -5 }, { transactionDate: null }, { notes: "Trip" }]) {
    await screensRefetchedBy((client) =>
      runMutation(client, useEditTransaction, { transactionKey: 11, ...edit }),
    );
  }
  assert.deepEqual(
    apiMock.patch.mock.calls.map(([, body]) => (body as { asksAboutEntry?: boolean }).asksAboutEntry),
    [true, true, undefined],
  );
});

test("deleting one transaction refreshes the same screens as a bulk delete", async () => {
  apiMock.delete.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteTransaction, 11),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(MOVED_SCREENS));
});

test("deleting an account refreshes cash flow, net worth, spending, budgets, reports, the paged lists and the merchants, once each", async () => {
  apiMock.delete.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteAccount, { accountKey: 7 }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder([...MOVED_SCREENS, "merchants"]));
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

const BANK_WAIT_SCREENS: Screen[] = [
  ...TRANSACTION_SCREENS,
  "account",
  "accounts",
  "netWorthHistory",
  "transactionHistory",
];

test("saying the bank's balance has an entry refreshes the rows, the account figures and its history, once each", async () => {
  apiMock.put.mockResolvedValue({ data: undefined });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useAnswerBankWait, {
      included: true,
      transactionKey: 31,
    }),
  );

  assert.deepEqual(apiMock.put.mock.calls, [
    ["/v1/account/transaction/31/bank-balance", { included: true }],
  ]);
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(BANK_WAIT_SCREENS));
});

test.each([
  ["no longer waits", 409, "transaction_not_waiting", BANK_WAIT_SCREENS],
  ["is gone", 404, "not_found", BANK_WAIT_SCREENS],
  ["could not be saved", 500, "internal_error", []],
])("an answer about an entry that %s refreshes only what changed", async (_case, status, code, screens) => {
  apiMock.put.mockRejectedValue({
    isAxiosError: true,
    response: { status, data: { code } },
  });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useAnswerBankWait, {
      included: false,
      transactionKey: 31,
    }).catch(() => undefined),
  );

  assert.deepEqual(refetched, inScreenOrder(screens));
});

test("removing a bank connection refreshes its accounts, which wait for no bank any more", async () => {
  apiMock.delete.mockResolvedValue({ data: {} });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useDeleteRequisition, { requisitionKey: 4 }),
  );

  assert.deepEqual(refetched, inScreenOrder(ACCOUNT_SCREENS));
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
