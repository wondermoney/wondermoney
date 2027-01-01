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
 * overview's. Never
 * the first loan's, which may be a partner's loan in another currency; a response that names none
 * (an older API, or one still loading) shows the plain figure.
 */

const h = vi.hoisted(() => ({
  overview: undefined as unknown,
  loansFailed: false,
}));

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

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/loan/useLoanOverview", () => ({
  default: () => ({ data: h.overview }),
}));
vi.mock("@/lib/api/loan/useLoans", () => ({
  default: () => ({
    isError: h.loansFailed,
    error: null,
    refetch: () => {},
    data: h.loansFailed
      ? undefined
      : {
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
  h.loansFailed = false;
  h.overview = undefined;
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

test("a USD viewer whose first loan is a partner's EUR loan sees totals in USD", () => {
  h.overview = { overview: { ...overview, currency: "USD" } };
  renderLoans();

  const text = document.body.textContent ?? "";
  assert.match(text, /\$12,000\.00/);
  assert.match(text, /\$450\.00/);
  assert.match(text, /\$40\.00/);
  assert.doesNotMatch(text, /€/);
});

test("a USD viewer whose first loan is a partner's EUR loan never sees totals in EUR, when the overview names no currency", () => {
  // An older API's overview: plain figures, not the first loan's.
  h.overview = { overview };
  renderLoans();

  const text = document.body.textContent ?? "";
  assert.match(text, /12,000\.00/);
  assert.match(text, /450\.00/);
  assert.doesNotMatch(text, /€|EUR/);
});

test("a failed request is not an empty list of loans", () => {
  h.loansFailed = true;
  renderLoans();

  assert.equal(screen.queryByText(loansMessages.loans.empty.title), null);
  assert.ok(screen.getByRole("button"));
});

test("a loan with no exchange rate is said to be out of the total", () => {
  h.overview = {
    overview: { ...overview, currency: "USD", unconvertedLoanCount: 1 },
  };
  renderLoans();

  assert.match(
    screen.getByRole("note").textContent ?? "",
    /1 loan is left out of the total/,
  );
});

test.each(["viewer", "loading"] as const)("offers no loan to add while the reader is: %s", (access) => {
  household.access = access;
  h.overview = overview;
  renderLoans();
  assert.equal(
    screen.queryByRole("button", { name: loansMessages.loans.actions.add }),
    null,
  );
});
