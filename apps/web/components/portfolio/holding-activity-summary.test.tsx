// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { HoldingTotals } from "@/lib/api/portfolio/useHoldingTotals";

import enMessages from "../../messages/en/common.json";
import { HoldingActivitySummary } from "./HoldingActivitySummary";

afterEach(cleanup);

const complete = {
  currencyCode: "USD",
  isComplete: true,
  unconvertedCurrencies: [],
  unconvertedTransactions: 0,
};

function totals(overrides: Partial<HoldingTotals> = {}): HoldingTotals {
  return {
    completeness: complete,
    currencyCode: "USD",
    dividendsReceived: 7,
    firstTransactionDate: "2025-01-10T00:00:00.000Z",
    lastTransactionDate: "2025-03-11T00:00:00.000Z",
    netInvested: 500,
    totalBought: 1100,
    totalSold: 600,
    transactionCount: 12_000,
    ...overrides,
  };
}

function renderSummary(summary: HoldingTotals) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <HoldingActivitySummary summary={summary} />
    </NextIntlClientProvider>,
  );
}

test("shows the API's totals in the currency it summed them in", () => {
  renderSummary(totals());

  assert.ok(screen.getByText("$1,100.00"));
  assert.ok(screen.getByText("$600.00"));
  assert.ok(screen.getByText("$500.00"));
  assert.ok(screen.getByText("$7.00"));
  // Every trade counts, however many there are.
  assert.match(screen.getByText(/since/).textContent ?? "", /12,000/);
  assert.equal(screen.queryByRole("note"), null);
});

test("says which trades the totals leave out for want of an exchange rate", () => {
  renderSummary(
    totals({
      completeness: {
        currencyCode: "USD",
        isComplete: false,
        unconvertedCurrencies: ["GBP"],
        unconvertedTransactions: 1,
      },
    }),
  );

  assert.match(screen.getByRole("note").textContent ?? "", /GBP/);
});
