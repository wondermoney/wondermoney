import assert from "node:assert/strict";

import { test } from "vitest";

import type { LoanDetail } from "@/lib/api/loan/types";

import { loanSummary as summarise } from "./loan-summary";

function loan(overrides: Partial<LoanDetail>): LoanDetail {
  return {
    loanKey: 1,
    name: "Home mortgage",
    type: "MORTGAGE",
    status: "ACTIVE",
    currency: { currencyKey: 151, code: "EUR" },
    openingPrincipalBalance: 142350,
    outstandingPrincipal: 142030,
    includeInNetWorth: true,
    ...overrides,
  } as LoanDetail;
}

const loanSummary = (detail: LoanDetail, now?: Date) =>
  summarise(detail, "unavailable", now);

test("progress is the API's own figure, on the basis it chose", () => {
  // The demo mortgage: 23% of the original EUR 185,000 is repaid, though only
  // EUR 320 has gone since tracking began at EUR 142,350.
  const summary = loanSummary(
    loan({ originalPrincipal: 185000, progressPercentage: 23.227027027027027 }),
  );

  assert.ok(Math.abs(summary.progress - 23.227027027027027) < 1e-9);
});

test("without an API figure, progress is measured from the opening balance", () => {
  const summary = loanSummary(
    loan({ openingPrincipalBalance: 10000, outstandingPrincipal: 7500 }),
  );

  assert.equal(summary.progress, 25);
});

test("progress stays between 0 and 100", () => {
  assert.equal(loanSummary(loan({ progressPercentage: 130 })).progress, 100);
  assert.equal(loanSummary(loan({ progressPercentage: -4 })).progress, 0);
  assert.equal(
    loanSummary(
      loan({ openingPrincipalBalance: 1000, outstandingPrincipal: 1200 }),
    ).progress,
    0,
  );
  assert.equal(loanSummary(loan({ openingPrincipalBalance: 0 })).progress, 0);
});

test("the figures come with the shared rule for the term, which flags a payment that is too low", () => {
  const summary = loanSummary(
    loan({
      regularPaymentAmount: 600,
      annualInterestRateBps: 392,
      remainingTermMonthsEstimated: 382,
      maturityDate: "2052-01-01",
    }),
    new Date("2026-11-05T10:00:00Z"),
  );

  assert.equal(summary.outstanding, 142030);
  assert.equal(summary.payment, 600);
  assert.equal(summary.rate, 392);
  assert.deepEqual(summary.remainingTerm, { months: 302, basis: "contract" });
  assert.equal(summary.payoffBeyondContractMonths, 382);
});

test("distinguishes an interest-free loan from one with no recorded rate or payment", () => {
  assert.equal(loanSummary(loan({ annualInterestRateBps: 0 })).rate, 0);
  assert.equal(loanSummary(loan({})).rate, null);
  assert.equal(loanSummary(loan({})).payment, null);
});
