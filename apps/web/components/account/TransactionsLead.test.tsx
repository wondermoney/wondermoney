// @vitest-environment jsdom
/**
 * The figures above the transactions ledger agree with the rest of the app: money in and out
 * leave out transfers between the household's own accounts and money in categories that don't
 * count as spending, as the home's cash flow does, and
 * "N to review" is the review inbox's own count, the one its link leads to.
 */
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { GetTransactionRequest } from "@/lib/api/account/useTransactions";

import enCommon from "../../messages/en/common.json";
import enTransactions from "../../messages/en/transactions.json";
import { TransactionsLead } from "./TransactionsLead";

const state = vi.hoisted(() => ({
  requests: [] as unknown[],
  reviewCount: 0,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/api/account/useTransactions", () => ({
  default: (params: unknown) => {
    state.requests.push(params);
    return {
      isPending: false,
      isError: false,
      data: {
        transactions: [],
        total: 3,
        moneyIn: 1200,
        moneyOut: 450,
        completeness: { currencyCode: "EUR", isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 },
      },
    };
  },
}));
vi.mock("@/lib/api/account/useTransactionReviewSummary", () => ({
  default: () => ({
    isPending: false,
    isError: false,
    data: { count: state.reviewCount, currency: "EUR", totalAbs: 99 },
  }),
}));

const fromDate = new Date("2026-10-15T00:00:00.000Z");
const toDate = new Date("2026-12-14T23:59:59.999Z");

beforeEach(() => {
  state.requests = [];
  state.reviewCount = 0;
});

afterEach(cleanup);

function renderLead() {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enTransactions }}
      onError={() => {}}
    >
      <TransactionsLead accounts={[]} fromDate={fromDate} toDate={toDate} viewTotal={3} />
    </NextIntlClientProvider>,
  );
}

const requests = () => state.requests as GetTransactionRequest[];

test("money in and out leave out what the home cash flow leaves out, over the date range", () => {
  renderLead();

  assert.ok(requests().length > 0);
  for (const request of requests()) {
    // Transfers between own accounts, and money in categories that don't count as spending
    // (a 500 move into a savings category is not money out).
    assert.equal(request.excludeTransfers, true);
    assert.equal(request.excludeNonSpending, true);
    assert.equal(request.fromDate, fromDate);
    assert.equal(request.toDate, toDate);
  }
});

test("the review count is the inbox's, whatever the date range, and links to it", () => {
  state.reviewCount = 42;
  renderLead();

  const link = screen.getByRole("link", { name: "42 transactions need review" });
  assert.equal(link.getAttribute("href"), "/accounts/transactions/review");
  // No list request counts unreviewed rows over the date range any more.
  assert.equal(requests().some((request) => request.unreviewedOnly), false);
});

test("nothing to review shows no link", () => {
  renderLead();

  assert.equal(screen.queryAllByRole("link").length, 0);
});
