// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";

import common from "../../messages/en/common.json";
import loans from "../../messages/en/loans.json";
import LoanRepaymentsTable from "./LoanRepaymentsTable";

const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

afterEach(cleanup);

test("a failed ledger request offers retry instead of showing an empty repayment history", async () => {
  const retry = vi.fn();
  const loan: LoanDetail = {
    currency: { code: "EUR", currencyKey: 151 },
    includeInNetWorth: true,
    loanKey: 5,
    name: "Home loan",
    openingBalanceDate: "2026-01-15",
    openingPrincipalBalance: 200_000,
    outstandingPrincipal: 180_000,
    securedAsset: null,
    status: "ACTIVE",
    type: "MORTGAGE",
  };
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...common, ...loans }}
      timeZone="UTC"
    >
      <LoanRepaymentsTable
        loan={loan}
        repayments={[]}
        error={new Error("Offline")}
        onRetry={retry}
        onEditRepayment={vi.fn()}
        onRemoveRepayment={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  expect(
    screen.queryAllByText(loans.loans.detail.repayments.empty),
  ).toHaveLength(0);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: common["try-again"] }));
  expect(retry).toHaveBeenCalledOnce();
});

function renderRepayments(status: LoanDetail["status"]) {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...common, ...loans }}
      timeZone="UTC"
    >
      <LoanRepaymentsTable
        loan={{
          currency: { code: "EUR", currencyKey: 151 },
          includeInNetWorth: true,
          loanKey: 5,
          name: "Home loan",
          openingPrincipalBalance: 1000,
          outstandingPrincipal: 950,
          securedAsset: null,
          status,
          type: "MORTGAGE",
        }}
        repayments={[
          {
            feeAmount: 0,
            interestAmount: 5,
            loanKey: 5,
            loanRepaymentLinkKey: 12,
            paymentDate: "2026-03-10",
            principalAmount: 50,
            totalPaymentAmount: 55,
            transaction: { description: "Payment", transactionKey: 82 },
          },
        ]}
        onRetry={vi.fn()}
        onEditRepayment={vi.fn()}
        onRemoveRepayment={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
}

test.each([
  ["ACTIVE", 2],
  ["CLOSED", 0],
  ["PAID_OFF", 0],
] as const)("on a %s loan each repayment stays listed and removable, with %i edit buttons", (status, edits) => {
  renderRepayments(status);
  const { editAllocation, removeAssociation } = loans.loans.detail.repayments;
  // The phone list and the table are both in the document.
  expect(screen.getAllByText("Payment").length).toBeGreaterThanOrEqual(2);
  expect(screen.queryAllByRole("button", { name: editAllocation })).toHaveLength(edits);
  expect(screen.getAllByRole("button", { name: removeAssociation })).toHaveLength(2);
});

test.each(["viewer", "loading"] as const)("lists a repayment without its actions while the reader is: %s", (access) => {
  household.access = access;
  renderRepayments("ACTIVE");
  expect(screen.getAllByText("Payment").length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole("button")).toBeNull();
});
