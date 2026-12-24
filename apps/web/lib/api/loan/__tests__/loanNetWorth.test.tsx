// @vitest-environment jsdom
import assert from "node:assert/strict";

import type { QueryClient } from "@tanstack/react-query";
import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  LOAN_SCREENS,
  type Screen,
  screensRefetchedBy,
  SPENDING_SCREENS,
} from "@/lib/query/refetch-test-utils";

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

type LoanMutation = [string, (client: QueryClient) => Promise<void>];

const CREATE: LoanMutation = [
  "create a loan",
  (client) => runMutation(client, useCreateLoan, {} as never),
];

/** Changes to loan 5, whose page is open. */
const LOAN_5_CHANGES: LoanMutation[] = [
  [
    "edit a loan",
    (client) =>
      runMutation(client, useUpdateLoan, { loanId: 5, payload: {} } as never),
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

const REPAYMENT_CHANGES: LoanMutation[] = [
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
];

const MUTATIONS = [CREATE, ...LOAN_5_CHANGES, ...REPAYMENT_CHANGES];

function mockApi() {
  apiMock.post.mockResolvedValue({ data: {} });
  apiMock.patch.mockResolvedValue({ data: {} });
  apiMock.delete.mockResolvedValue({ data: {} });
}

test("every loan change refreshes net worth today and the chart's history", async () => {
  mockApi();

  for (const [name, run] of MUTATIONS) {
    const { refetched } = await screensRefetchedBy(run);
    for (const screen of ["netWorth", "netWorthHistory", "loans"] as const) {
      assert.ok(refetched.includes(screen), `${name}: ${screen} stays stale`);
    }
  }
});

const NET_WORTH: Screen[] = ["netWorth", "netWorthHistory"];
/** A loan's balance is the debt of the asset it is secured against. */
const ASSETS: Screen[] = ["manualAssets", "manualAsset"];

test("creating a loan refreshes the loans list and overview and net worth, each once", async () => {
  mockApi();

  const { refetched, twice } = await screensRefetchedBy(CREATE[1]);

  assert.deepEqual(twice, []);
  assert.deepEqual(
    refetched,
    inScreenOrder([...NET_WORTH, ...ASSETS, "loans", "loansOverview"]),
  );
});

test("a change to a loan refreshes the list, the overview and everything on its page, each once", async () => {
  mockApi();

  for (const [name, run] of LOAN_5_CHANGES) {
    const { refetched, twice } = await screensRefetchedBy(run);

    assert.deepEqual(twice, [], `${name}: fetched twice`);
    assert.deepEqual(
      refetched,
      inScreenOrder([...NET_WORTH, ...ASSETS, ...LOAN_SCREENS]),
      name,
    );
  }
});

test("repayment allocations refresh transaction rows, spending reports and budgets once", async () => {
  mockApi();
  for (const [name, run] of REPAYMENT_CHANGES) {
    const { refetched, twice } = await screensRefetchedBy(run);
    assert.deepEqual(twice, [], name);
    assert.deepEqual(refetched, inScreenOrder([...SPENDING_SCREENS, ...ASSETS, ...LOAN_SCREENS]), name);
  }
});
