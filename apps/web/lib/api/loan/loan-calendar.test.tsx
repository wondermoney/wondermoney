// @vitest-environment jsdom
/**
 * The API reads the days of a loan's repayments on the calendar a request names. Every request that
 * answers with a loan's balance or its repayments' days names the reader's, or two screens would
 * show two balances for one loan.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";

import api from "../api";
import useManualAsset from "../manual-asset/useManualAsset";
import useManualAssets from "../manual-asset/useManualAssets";
import useNetWorth from "../net-worth/useNetWorth";
import useDeleteLoanRepayment from "./useDeleteLoanRepayment";
import useLinkLoanRepayment from "./useLinkLoanRepayment";
import useLoan from "./useLoan";
import { useLoanAdjustmentMutations } from "./useLoanHistory";
import useLoanOverview from "./useLoanOverview";
import useLoanProjection from "./useLoanProjection";
import useLoanRepaymentCandidates from "./useLoanRepaymentCandidates";
import useLoanRepayments from "./useLoanRepayments";
import useLoans from "./useLoans";
import useLoanSchedule from "./useLoanSchedule";
import useUpdateLoanRepayment from "./useUpdateLoanRepayment";

const originalAdapter = api.defaults.adapter;
const originalZone = process.env.TZ;
let sent: { path: string; timezone: string | null }[] = [];

beforeEach(() => {
  process.env.TZ = "Pacific/Tongatapu";
  sent = [];
  api.defaults.adapter = async (config) => {
    const url = new URL(api.getUri(config));
    sent.push({
      path: `${config.method} ${url.pathname}`,
      timezone: url.searchParams.get("timezone"),
    });
    return { config, data: {}, headers: {}, status: 200, statusText: "OK" };
  };
});

afterEach(() => {
  cleanup();
  api.defaults.adapter = originalAdapter;
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

function render<Result>(hook: () => Result) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

test("every read of a loan's balance or repayments names the reader's calendar", async () => {
  render(() => {
    useLoan(5);
    useLoans();
    useLoanOverview();
    useLoanProjection(5, { extra: 100 });
    useLoanRepaymentCandidates(5);
    useLoanRepayments(5);
    useLoanSchedule(5);
    useManualAsset(7);
    useManualAssets();
    useNetWorth();
  });

  await waitFor(() => expect(sent).toHaveLength(10));
  expect(sent.map(({ path }) => path).sort()).toEqual([
    "get /v1/loan",
    "get /v1/loan/5",
    "get /v1/loan/5/projection",
    "get /v1/loan/5/repayment-candidates",
    "get /v1/loan/5/repayments",
    "get /v1/loan/5/schedule",
    "get /v1/loan/overview",
    "get /v1/manual-assets",
    "get /v1/manual-assets/7",
    "get /v1/net-worth",
  ]);
  expect(new Set(sent.map(({ timezone }) => timezone))).toEqual(
    new Set(["Pacific/Tongatapu"]),
  );
});

test("the writes that check a loan's balance name it too", async () => {
  const allocation = {
    totalPaymentAmount: 400,
    principalAmount: 400,
    interestAmount: 0,
    feeAmount: 0,
  };
  const { result } = render(() => ({
    adjustments: useLoanAdjustmentMutations(5),
    link: useLinkLoanRepayment(),
    unlink: useDeleteLoanRepayment(),
    update: useUpdateLoanRepayment(),
  }));

  await act(async () => {
    await result.current.link.mutateAsync({
      loanId: 5,
      payload: { transactionKey: 77, ...allocation },
    });
    await result.current.update.mutateAsync({
      loanId: 5,
      repaymentLinkId: 9,
      payload: allocation,
    });
    await result.current.unlink.mutateAsync({ loanId: 5, repaymentLinkId: 9 });
    await result.current.adjustments.remove.mutateAsync(3);
  });

  const writes = sent.filter(({ path }) => !path.startsWith("get "));
  expect(writes).toEqual(
    [
      "post /v1/loan/5/repayments/link",
      "patch /v1/loan/5/repayments/9",
      "delete /v1/loan/5/repayments/9",
      "delete /v1/loan/5/adjustments/3",
    ].map((path) => ({ path, timezone: "Pacific/Tongatapu" })),
  );
});

test("a reader who changes time zone does not see the other one's balance", async () => {
  const { rerender } = render(() => {
    useLoan(5);
    useNetWorth();
  });
  await waitFor(() => expect(sent).toHaveLength(2));

  process.env.TZ = "Europe/Lisbon";
  rerender();

  await waitFor(() => expect(sent).toHaveLength(4));
  expect(sent.map(({ timezone }) => timezone)).toEqual([
    "Pacific/Tongatapu",
    "Pacific/Tongatapu",
    "Europe/Lisbon",
    "Europe/Lisbon",
  ]);
});
