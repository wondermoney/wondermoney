// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { LoanProjectionState } from "@wondermoney/shared/loan-term";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";
import { loanSummary } from "@/lib/loans/loan-summary";

import common from "../../messages/en/common.json";
import messages from "../../messages/en/loans.json";
import LoanDetailHeader from "./LoanDetailHeader";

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

vi.mock("@/components/ui/Link", () => ({ Link: () => null }));
// A date shows its year only when that is not the running one.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T10:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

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

function show(
  overrides: Partial<LoanDetail> = {},
  projection: LoanProjectionState = "unavailable",
) {
  const shown = { ...loan, ...overrides };
  render(
    <NextIntlClientProvider locale="en" messages={{ ...common, ...messages }}>
      <LoanDetailHeader
        loan={shown}
        summary={loanSummary(
          shown,
          projection,
          new Date("2026-12-31T10:00:00Z"),
        )}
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

const BELOW_INTEREST =
  "This payment doesn't cover the interest, so the loan isn't being paid off.";
const warning = () => screen.queryByText(/longer than the term left/);

it("says nothing about a healthy loan, whose rounded payment can take two months longer", () => {
  show({ remainingTermMonthsEstimated: 280 });
  expect(screen.getByText("278 months")).toBeTruthy();
  expect(warning()).toBeNull();
  expect(screen.queryByText(BELOW_INTEREST)).toBeNull();
});

it("counts a loan created on the phone, without a maturity date, from its opening", () => {
  show({
    maturityDate: null,
    openingBalanceDate: "2021-12-10T00:00:00.000Z",
    regularPaymentAmount: 650,
    remainingTermMonthsEstimated: 326,
    termMonths: 360,
  });
  expect(screen.getByText("Remaining term")).toBeTruthy();
  expect(screen.getByText("300 months")).toBeTruthy();
  expect(warning()?.textContent).toContain("326 months");
});

it("does not warn about a closed loan, whose payment can't be changed", () => {
  show({ status: "CLOSED" });
  expect(screen.getByText("278 months")).toBeTruthy();
  expect(warning()).toBeNull();
});

it("says that a payment below the interest doesn't pay the loan off", () => {
  show({ regularPaymentAmount: 463.96, remainingTermMonthsEstimated: null });
  expect(screen.getByText(BELOW_INTEREST)).toBeTruthy();
  expect(warning()).toBeNull();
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

it.each(["viewer", "loading"] as const)("offers no change to the loan while the reader is: %s", (access) => {
  household.access = access;
  show();
  show({ status: "CLOSED" });
  expect(screen.queryByRole("button")).toBeNull();
});
