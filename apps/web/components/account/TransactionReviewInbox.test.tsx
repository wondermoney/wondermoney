// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import enCommon from "../../messages/en/common.json";
import TransactionReviewInbox from "./TransactionReviewInbox";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

// Rows and their actions have their own tests; here only the counts matter.
vi.mock("./TransactionReviewRow", () => ({ default: () => <span>row</span> }));
vi.mock("./useTransactionReviewActions", () => ({
  useTransactionReviewActions: () => ({
    approveTransactions: vi.fn(),
    categorizeTransactions: vi.fn(),
    isTransactionPending: () => false,
  }),
}));

afterEach(cleanup);

const row = (transactionKey: number, categorized: boolean) =>
  ({
    transactionKey,
    reviewed: false,
    description: `Shop ${transactionKey}`,
    settlementAmount: -10,
    settlementCurrencyKey: { code: "EUR" },
    appuserTransactionCategories: categorized ? [{ categoryKey: 1 }] : [],
  }) as unknown as Transaction;

// The API's first page: 100 rows of many more.
const firstPage = Array.from({ length: 100 }, (_, index) =>
  row(index + 1, index % 2 === 0),
);

function renderInbox(
  props: Partial<React.ComponentProps<typeof TransactionReviewInbox>>,
) {
  render(
    <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
      <TransactionReviewInbox
        categories={[]}
        transactions={firstPage}
        {...props}
      />
    </NextIntlClientProvider>,
  );
}

test("counts every unreviewed transaction, not only the loaded page", async () => {
  const onLoadMore = vi.fn();
  renderInbox({ hasMore: true, onLoadMore, serverTotal: 437 });

  assert.match(document.body.textContent ?? "", /437\s*left/);
  assert.doesNotMatch(document.body.textContent ?? "", /100\s*left/);

  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  assert.equal(onLoadMore.mock.calls.length, 1);
});

test("splits the count into the two sections once every row is loaded", () => {
  renderInbox({ hasMore: false, serverTotal: 100 });

  const text = document.body.textContent ?? "";
  assert.match(text, /100\s*left/);
  assert.match(text, /50\s*need category/);
  assert.equal(screen.queryByRole("button", { name: "Load more" }), null);
});

test("never says everything is reviewed while more pages remain", async () => {
  const onLoadMore = vi.fn();
  renderInbox({
    transactions: [],
    hasMore: true,
    onLoadMore,
    serverTotal: 150,
  });

  assert.equal(screen.queryByText("All transactions reviewed"), null);
  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  assert.equal(onLoadMore.mock.calls.length, 1);
});
