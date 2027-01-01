// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";
import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

import common from "../../messages/en/common.json";
import messages from "../../messages/en/loans.json";
import LoanDetailHeader from "./LoanDetailHeader";
import ReopenLoanDialog from "./ReopenLoanDialog";

const mocks = vi.hoisted(() => ({ patch: vi.fn(), toastError: vi.fn() }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({ viewer: false, canWrite: true, checking: false }),
}));

vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/api/api", () => ({ default: { patch: mocks.patch } }));
vi.mock("@/components/ui/Link", () => ({ Link: () => null }));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const loan: LoanDetail = {
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  loanKey: 5,
  name: "Home loan",
  openingPrincipalBalance: 1000,
  outstandingPrincipal: 950,
  securedAsset: null,
  status: "ACTIVE",
  type: "MORTGAGE",
};

function Page({ status }: { status: LoanDetail["status"] }) {
  const [open, setOpen] = useState(false);
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
        <LoanDetailHeader
          loan={{ ...loan, status }}
          summary={{
            principal: 0,
            outstanding: 0,
            payment: null,
            progress: 0,
            rate: null,
            remainingTerm: null,
            payoffBeyondContractMonths: null,
            paymentBelowInterest: false,
          }}
          onEdit={vi.fn()}
          onLinkRepayments={vi.fn()}
          onReopen={() => setOpen(true)}
        />
        <ReopenLoanDialog
          loan={{ loanKey: 5, status }}
          open={open}
          onOpenChange={setOpen}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
const reopen = () => screen.getByRole("button", { name: "Reopen loan" });

it("offers an active loan its repayments, not reopening", () => {
  render(<Page status="ACTIVE" />);
  expect(screen.getByRole("button", { name: "Link repayment" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reopen loan" })).toBeNull();
});

it.each([
  ["CLOSED", "Closed"],
  ["PAID_OFF", "Paid"],
] as const)("reopens a %s loan once it is confirmed", async (status, label) => {
  mocks.patch.mockResolvedValueOnce({ data: {} });
  render(<Page status={status} />);
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Link repayment" })).toBeNull();

  fireEvent.click(reopen());
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(mocks.patch).not.toHaveBeenCalled();
  fireEvent.click(reopen());

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(mocks.patch).toHaveBeenCalledExactlyOnceWith(
    "/v1/loan/5",
    { status: "ACTIVE" },
    { params: { timezone: resolveViewerTimeZone() } },
  );
});

it("stays open and says so when the loan was not reopened", async () => {
  mocks.patch.mockRejectedValueOnce({ response: { status: 404 } });
  render(<Page status="CLOSED" />);
  fireEvent.click(reopen());
  fireEvent.click(reopen());

  await waitFor(() =>
    expect(mocks.toastError).toHaveBeenCalledWith(
      messages.loans.detail.reopen.failed,
    ),
  );
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

it.each([
  ["the answer is lost", new Error("Network Error")],
  ["the server fails", { response: { status: 502 } }],
])(
  "does not claim the loan stayed closed when %s, and reads it again",
  async (_case, error) => {
    const refresh = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    mocks.patch.mockRejectedValueOnce(error);
    const view = render(<Page status="CLOSED" />);
    fireEvent.click(reopen());
    fireEvent.click(reopen());

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        messages.loans.detail.reopen.unknown,
      ),
    );
    expect(refresh).toHaveBeenCalledWith({ queryKey: ["loan", 5] });
    refresh.mockRestore();

    view.rerender(<Page status="ACTIVE" />);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  },
);
