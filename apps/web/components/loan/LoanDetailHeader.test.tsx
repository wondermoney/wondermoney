// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";
import { loanSummary } from "@/lib/loans/loan-summary";

import common from "../../messages/en/common.json";
import messages from "../../messages/en/loans.json";
import LoanDetailHeader from "./LoanDetailHeader";

vi.mock("@/components/ui/Link", () => ({ Link: () => null }));
afterEach(cleanup);

const loan: LoanDetail = {
  annualInterestRateBps: 392,
  currency: { code: "EUR", currencyKey: 1 },
  includeInNetWorth: true,
  loanKey: 5,
  maturityDate: "2050-02-01T00:00:00.000Z",
  name: "Home loan",
  nextPaymentDate: "2027-01-05T00:00:00.000Z",
  openingPrincipalBalance: 142_350,
  outstandingPrincipal: 142_030,
  paymentFrequency: "MONTHLY",
  rateType: "VARIABLE",
  regularPaymentAmount: 600,
  remainingTermMonthsEstimated: 446,
  securedAsset: null,
  status: "ACTIVE",
  type: "MORTGAGE",
};

function show(overrides: Partial<LoanDetail> = {}) {
  const shown = { ...loan, ...overrides };
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
      <LoanDetailHeader
        loan={shown}
        summary={loanSummary(shown, new Date("2026-12-31T10:00:00Z"))}
        onEdit={vi.fn()}
        onLinkRepayments={vi.fn()}
        onReopen={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
}

it("explains a payoff later than the months remaining", () => {
  show();
  expect(screen.getByText("278 months")).toBeTruthy();
  expect(
    screen.getByText(
      "At the current payment and rate, the balance takes 446 months to clear, longer than the term left on this loan. Check the payment and the rate.",
    ),
  ).toBeTruthy();
});

it("says nothing about a payment that clears the loan in time", () => {
  show({ remainingTermMonthsEstimated: 278 });
  expect(screen.getByText("278 months")).toBeTruthy();
  expect(screen.queryByText(/longer than the term left/)).toBeNull();
});

it("gives the next payment's own day, how often it is paid and the rate type", () => {
  show();
  expect(screen.getByText("Next payment Jan 5, 2027")).toBeTruthy();
  expect(screen.getByText("monthly")).toBeTruthy();
  expect(screen.getByText("Variable rate")).toBeTruthy();
});

it("leaves out what a loan has no figure for", () => {
  show({
    annualInterestRateBps: null,
    nextPaymentDate: null,
    regularPaymentAmount: null,
    remainingTermMonthsEstimated: null,
  });
  expect(screen.queryByText(/Next payment/)).toBeNull();
  expect(screen.queryByText("monthly")).toBeNull();
  expect(screen.queryByText("Variable rate")).toBeNull();
});
