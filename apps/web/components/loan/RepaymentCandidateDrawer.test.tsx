// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { LoanDetail, LoanRepayment } from "@/lib/api/loan/types";

import messages from "../../messages/en/loans.json";
import RepaymentCandidateDrawer from "./RepaymentCandidateDrawer";

const mocks = vi.hoisted(() => ({ link: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/loan/useLoanRepaymentCandidates", () => ({
  default: () => ({ data: { candidates: [] }, isLoading: false }),
}));
vi.mock("@/lib/api/loan/useLinkLoanRepayment", () => ({
  default: () => ({ mutateAsync: mocks.link, isPending: false }),
}));
vi.mock("@/lib/api/loan/useUpdateLoanRepayment", () => ({
  default: () => ({ mutateAsync: mocks.update, isPending: false }),
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

afterEach(cleanup);

it("edits a saved repayment without looking for its transaction among new candidates", async () => {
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
  const repayment: LoanRepayment = {
    feeAmount: 0,
    interestAmount: 5,
    loanKey: 5,
    loanRepaymentLinkKey: 12,
    paymentDate: "2026-03-10",
    principalAmount: 50,
    totalPaymentAmount: 55,
    transaction: { transactionKey: 82 },
  };
  const onOpenChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RepaymentCandidateDrawer
        initialRepayment={repayment}
        loan={loan}
        onOpenChange={onOpenChange}
        open
      />
    </NextIntlClientProvider>,
  );

  fireEvent.change(screen.getByLabelText("Principal"), {
    target: { value: "45" },
  });
  fireEvent.change(screen.getByLabelText("Interest"), {
    target: { value: "10" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith({
      loanId: 5,
      repaymentLinkId: 12,
      payload: {
        feeAmount: 0,
        interestAmount: 10,
        principalAmount: 45,
        totalPaymentAmount: 55,
      },
    }),
  );
  expect(mocks.link).not.toHaveBeenCalled();
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
