// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import commonMessages from "../../../../../messages/en/common.json";
import loansMessages from "../../../../../messages/en/loans.json";
import LoansClient from "../loans-client";

/*
 * The loans totals are labelled with the currency the response that carries them names: the
 * overview's for the debt, repayments and interest, net worth's for the net worth impact. Never
 * the first loan's, which may be a partner's loan in another currency; a response that names none
 * (an older API, or one still loading) shows the plain figure.
 */

const h = vi.hoisted(() => ({
  overview: undefined as unknown,
  netWorth: undefined as unknown,
  netWorthLoading: false,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/loan/useLoanOverview", () => ({
  default: () => ({ data: h.overview }),
}));
vi.mock("@/lib/api/loan/useLoans", () => ({
  default: () => ({
    data: {
      // A partner's loan, in a currency the viewer does not keep, comes first.
      loans: [
        {
          loanKey: 1,
          name: "Partner's loan",
          currency: { code: "EUR" },
          regularPaymentAmount: 300,
        },
      ],
    },
    isLoading: false,
  }),
}));
vi.mock("@/lib/api/net-worth/useNetWorth", () => ({
  default: () => ({
    data: h.netWorth,
    isLoading: h.netWorthLoading,
    isError: false,
  }),
}));
vi.mock("@/components/loan/LoansTable", () => ({ default: () => null }));
vi.mock("@/components/loan/LoanFormDrawer", () => ({ default: () => null }));

const overview = {
  totalOutstandingDebt: 12_000,
  totalOutstandingAmount: 12_000,
  monthlyRepaymentTotal: 450,
  netWorthImpact: -12_000,
  repaymentsNeedingReviewCount: 0,
  interestFeesThisMonth: 40,
};

afterEach(() => {
  cleanup();
  h.overview = undefined;
  h.netWorth = undefined;
  h.netWorthLoading = false;
});

function renderLoans() {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...loansMessages }}
    >
      <LoansClient />
    </NextIntlClientProvider>,
  );
}

/** The text of the stat card a label heads: its first ancestor holding a figure. */
function figure(label: string) {
  let element: HTMLElement = screen.getByText(label);
  while (element.parentElement && !/\d/.test(element.textContent ?? "")) {
    element = element.parentElement;
  }
  return element.textContent ?? "";
}

test("a USD viewer whose first loan is a partner's EUR loan sees totals in USD", () => {
  h.overview = { overview: { ...overview, currency: "USD" } };
  h.netWorth = {
    netWorth: {
      netWorth: 5_000,
      currencyCode: "USD",
      liabilitiesTotal: 12_000,
    },
  };
  renderLoans();

  const text = document.body.textContent ?? "";
  assert.match(text, /\$12,000\.00/);
  assert.match(text, /\$450\.00/);
  assert.match(text, /\$40\.00/);
  assert.match(text, /-\$12,000\.00|−\$12,000\.00/);
  assert.doesNotMatch(text, /€/);
});

test("a USD viewer whose first loan is a partner's EUR loan never sees totals in EUR, when the overview names no currency", () => {
  // An older API's overview, with net worth still loading: plain figures, not the first loan's.
  h.overview = { overview };
  h.netWorthLoading = true;
  renderLoans();

  const text = document.body.textContent ?? "";
  assert.match(text, /12,000\.00/);
  assert.match(text, /450\.00/);
  assert.doesNotMatch(text, /€|EUR/);
});

test("the net worth impact carries net worth's own currency", () => {
  // The overview names none; net worth names the viewer's.
  h.overview = { overview };
  h.netWorth = {
    netWorth: {
      netWorth: 5_000,
      currencyCode: "USD",
      liabilitiesTotal: 12_000,
    },
  };
  renderLoans();

  assert.match(
    figure(loansMessages.loans.summary.netWorthImpact),
    /\$12,000\.00/,
  );
  assert.doesNotMatch(
    figure(loansMessages.loans.summary.totalOutstanding),
    /\$|€/,
  );
});
