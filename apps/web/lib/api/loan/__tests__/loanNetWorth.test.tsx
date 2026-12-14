// @vitest-environment jsdom
import assert from "node:assert/strict";

import type { QueryClient } from "@tanstack/react-query";
import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { screensRefetchedBy } from "@/lib/query/refetch-test-utils";

import useCreateLoan from "../useCreateLoan";
import useDeleteLoanRepayment from "../useDeleteLoanRepayment";
import useLinkLoanRepayment from "../useLinkLoanRepayment";
import {
  useLoanAdjustmentMutations,
  useLoanRateMutations,
} from "../useLoanHistory";
import useUpdateLoan from "../useUpdateLoan";
import useUpdateLoanRepayment from "../useUpdateLoanRepayment";

const apiMock = vi.hoisted(() => ({
  delete: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const MUTATIONS: [string, (client: QueryClient) => Promise<void>][] = [
  [
    "create a loan",
    (client) => runMutation(client, useCreateLoan, {} as never),
  ],
  [
    "edit a loan",
    (client) =>
      runMutation(client, useUpdateLoan, { loanId: 5, payload: {} } as never),
  ],
  [
    "link a repayment",
    (client) =>
      runMutation(client, useLinkLoanRepayment, {
        loanId: 5,
        payload: { transactionKey: 77 },
      } as never),
  ],
  [
    "edit a repayment",
    (client) =>
      runMutation(client, useUpdateLoanRepayment, {
        loanId: 5,
        repaymentLinkId: 9,
        payload: {},
      } as never),
  ],
  [
    "unlink a repayment",
    (client) =>
      runMutation(client, useDeleteLoanRepayment, {
        loanId: 5,
        repaymentLinkId: 9,
      }),
  ],
  [
    "add a balance adjustment",
    (client) =>
      runMutation(
        client,
        () => useLoanAdjustmentMutations(5).create,
        {} as never,
      ),
  ],
  [
    "remove a rate period",
    (client) => runMutation(client, () => useLoanRateMutations(5).remove, 9),
  ],
];

test("every loan change refreshes net worth today and the chart's history", async () => {
  apiMock.post.mockResolvedValue({ data: {} });
  apiMock.patch.mockResolvedValue({ data: {} });
  apiMock.delete.mockResolvedValue({ data: {} });

  for (const [name, run] of MUTATIONS) {
    const { refetched } = await screensRefetchedBy(run);
    for (const screen of ["netWorth", "netWorthHistory", "loans"] as const) {
      assert.ok(refetched.includes(screen), `${name}: ${screen} stays stale`);
    }
  }
});
