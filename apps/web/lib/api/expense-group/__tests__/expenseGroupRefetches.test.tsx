// @vitest-environment jsdom
import assert from "node:assert/strict";

import type { QueryClient } from "@tanstack/react-query";
import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  EXPENSE_GROUP_SCREENS,
  inScreenOrder,
  screensRefetchedBy,
  SPENDING_SCREENS,
} from "@/lib/query/refetch-test-utils";

import {
  useDeleteSettlement,
  useRecordSettlement,
  useShareExpense,
  useUnshareExpense,
} from "../useExpenseGroups";

const apiMock = vi.hoisted(() => ({
  delete: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Each rewrites transaction 31's split by person, or makes it count again. */
const MUTATIONS: [string, (client: QueryClient) => Promise<void>][] = [
  [
    "share a transaction",
    (client) =>
      runMutation(client, () => useShareExpense(2), {
        transactionId: 31,
      } as never),
  ],
  [
    "stop sharing it",
    (client) => runMutation(client, () => useUnshareExpense(2), 31),
  ],
  [
    "settle up with it",
    (client) =>
      runMutation(client, () => useRecordSettlement(2), {
        transactionId: 31,
      } as never),
  ],
  [
    "remove that settlement",
    (client) =>
      runMutation(client, () => useDeleteSettlement(2), {
        expenseGroupSettlementKey: 4,
        isLinked: true,
        transaction: { transactionKey: 31 },
      } as never),
  ],
];

test("sharing or settling a transaction refreshes the group, its history and every spending total, once each", async () => {
  apiMock.post.mockResolvedValue({ data: {} });
  apiMock.delete.mockResolvedValue({ data: {} });

  for (const [name, run] of MUTATIONS) {
    const { refetched, twice } = await screensRefetchedBy(run);

    assert.deepEqual(twice, [], `${name}: fetched twice`);
    assert.deepEqual(
      refetched,
      inScreenOrder([
        ...SPENDING_SCREENS,
        ...EXPENSE_GROUP_SCREENS,
        "loanRepaymentCandidates",
        "transactionHistory",
      ]),
      name,
    );
  }
});
