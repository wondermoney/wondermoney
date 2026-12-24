// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render as renderTree,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { LoanDetail, LoanRepayment } from "@/lib/api/loan/types";

import common from "../../messages/en/common.json";
import messages from "../../messages/en/loans.json";
import RepaymentCandidateDrawer from "./RepaymentCandidateDrawer";

const mocks = vi.hoisted(() => ({
  candidates: vi.fn(),
  link: vi.fn(),
  toastError: vi.fn(),
  update: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/api/loan/useLoanRepaymentCandidates", () => ({
  default: mocks.candidates,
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
beforeEach(() => {
  vi.clearAllMocks();
  mocks.candidates.mockReturnValue({
    data: { candidates: [] },
    isLoading: false,
  });
});

const queryClient = new QueryClient();
const render = (tree: ReactElement) =>
  renderTree(tree, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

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

it("keeps a repayment draft when the same link is refreshed", () => {
  const drawer = (existing: LoanRepayment) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <RepaymentCandidateDrawer initialRepayment={existing} loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>
  );
  const view = render(drawer(repayment));
  fireEvent.change(screen.getByLabelText("Principal"), { target: { value: "45" } });
  view.rerender(drawer({ ...repayment, transaction: { transactionKey: 82 } }));
  expect(screen.getByLabelText<HTMLInputElement>("Principal").value).toBe("45");
});

it.each([
  ["a split the loan refuses", "bad_request", /^This split doesn't fit the loan/],
  ["more than the bank recorded", "loan_repayment_exceeds_transaction", /^Total payment exceeds/],
  ["a transaction that is no longer a payment", "loan_repayment_not_outflow", /no longer shows this transaction as a payment/],
  ["a loan closed since the page loaded", "loan_closed", /^This loan is closed or paid off/],
  ["any other failure", "internal_error", common["server-error"]],
])("says why saving failed: %s", async (_case, code, expected) => {
  const refresh = vi.spyOn(queryClient, "invalidateQueries");
  mocks.update.mockRejectedValueOnce({ response: { data: { code } } });
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
      <RepaymentCandidateDrawer initialRepayment={repayment} loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));
  await waitFor(() => { expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(expected)); });
  expect(refresh).toHaveBeenCalledTimes(code === "loan_closed" ? 1 : 0);
  refresh.mockRestore();
});

it("rejects a zero total even when the allocation also adds up to zero", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
      <RepaymentCandidateDrawer initialRepayment={repayment} loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>,
  );
  for (const field of ["Principal", "Interest", "Total payment"]) {
    fireEvent.change(screen.getByLabelText(field), { target: { value: "0" } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));
  expect(await screen.findByText(common["invalid-amount"])).toBeTruthy();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("edits a saved repayment without looking for its transaction among new candidates", async () => {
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

it("flags a one-cent difference between the split and total before saving", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RepaymentCandidateDrawer
        initialRepayment={repayment}
        loan={loan}
        onOpenChange={vi.fn()}
        open
      />
    </NextIntlClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Total payment"), {
    target: { value: "55.01" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));

  expect(
    await screen.findByText(
      "Principal, interest and fees must add up to the total payment.",
    ),
  ).toBeTruthy();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("offers a retry when repayment candidates fail to load", () => {
  const refetch = vi.fn();
  mocks.candidates.mockReturnValue({
    error: new Error("Offline"),
    isError: true,
    isLoading: false,
    refetch,
  });
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
      <RepaymentCandidateDrawer loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>,
  );

  expect(screen.queryByText(messages.loans.detail.repayments.noCandidates)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: common["try-again"] }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("prefills the suggested allocation and shows its review status", () => {
  mocks.candidates.mockReturnValue({
    data: {
      candidates: [
        {
          amount: 55,
          candidateScore: 60,
          confidence: "MEDIUM",
          outstandingPrincipal: 45,
          reasons: ["amount_match"],
          suggestedAllocation: {
            feeAmount: 0,
            interestAmount: 5,
            needsReview: true,
            negativeAmortization: false,
            principalAmount: 50,
            totalPaymentAmount: 55,
          },
          transaction: { transactionKey: 82 },
        },
      ],
    },
    isLoading: false,
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RepaymentCandidateDrawer loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Link repayment" }));

  expect(screen.getByLabelText<HTMLInputElement>("Principal").value).toBe("50");
  expect(screen.getByLabelText<HTMLInputElement>("Interest").value).toBe("5");
  expect(screen.getByRole("status").textContent).toBe("Needs review");
});

it("keeps an unpriced foreign payment blank and saves the lender’s amounts", async () => {
  mocks.candidates.mockReturnValue({
    data: {
      candidates: [{
        amount: 80,
        candidateScore: 0,
        confidence: "LOW",
        maximumPaymentAmount: null,
        outstandingPrincipal: 250,
        reasons: [],
        suggestedAllocation: null,
        transaction: { currencyCode: "USD", transactionKey: 82 },
      }],
    },
    isLoading: false,
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RepaymentCandidateDrawer loan={loan} onOpenChange={vi.fn()} open />
    </NextIntlClientProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Link repayment" }));
  expect(screen.getByLabelText<HTMLInputElement>("Total payment").value).toBe("");
  expect(screen.getByRole("status").textContent).toBe("Enter the amounts from your loan statement in EUR.");

  fireEvent.change(screen.getByLabelText("Principal"), { target: { value: "100" } });
  fireEvent.change(screen.getByLabelText("Total payment"), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));
  await waitFor(() => expect(mocks.link).toHaveBeenCalledWith({
    loanId: 5,
    payload: { feeAmount: 0, interestAmount: 0, principalAmount: 100, totalPaymentAmount: 100, transactionKey: 82 },
  }));
});
