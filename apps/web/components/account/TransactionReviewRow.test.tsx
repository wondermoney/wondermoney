// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import enCommon from "../../messages/en/common.json";
import enTransactions from "../../messages/en/transactions.json";
import TransactionReviewInbox from "./TransactionReviewInbox";
import TransactionReviewRow from "./TransactionReviewRow";

const actions = vi.hoisted(() => ({ approve: vi.fn() }));

// The picker has its own tests; here only whether the row offers one matters.
vi.mock("@/components/CategorySelect", () => ({
  default: () => <span>category picker</span>,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("./useTransactionReviewActions", () => ({
  useTransactionReviewActions: () => ({
    approveTransactions: actions.approve,
    categorizeTransactions: vi.fn(),
    isTransactionPending: () => false,
  }),
}));

afterEach(cleanup);

const line = (amount: number, category: null | string) => ({
  amount,
  appuserAmount: amount,
  category: category
    ? { categoryKey: amount, name: category, parentCategory: null }
    : null,
  expenseGroupMember: null,
  notes: null,
  position: 0,
  transactionSplitKey: amount,
});

const row = (splits: ReturnType<typeof line>[]) =>
  ({
    transactionKey: 7,
    reviewed: false,
    description: "Market",
    transactionDate: "2026-07-10T12:00:00Z",
    accountKey: { accountName: "Checking" },
    settlementAmount: -100,
    settlementCurrencyKey: { code: "EUR" },
    appuserCurrencyKey: { code: "EUR" },
    appuserTransactionCategories: [],
    splits,
  }) as unknown as Transaction;

function renderRow(transaction: Transaction, onApprove = vi.fn()) {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enTransactions }}
      timeZone="UTC"
    >
      <TransactionReviewRow
        categories={[]}
        mode="needs-category"
        onApprove={onApprove}
        onCategorize={vi.fn()}
        transaction={transaction}
      />
    </NextIntlClientProvider>,
  );
  return onApprove;
}

test("a split row waiting for a category can be approved as it is, with no picker that would undo its split", async () => {
  const onApprove = renderRow(
    row([line(-30, "Groceries"), line(-70, null)]),
  );

  assert.equal(screen.queryByText("category picker"), null);
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  assert.equal(onApprove.mock.calls.length, 1);
});

test("a row with no category is categorized, not approved", () => {
  renderRow(row([]));

  assert.ok(screen.getByText("category picker"));
  assert.equal(screen.queryByRole("button", { name: "Approve" }), null);
});

test("the inbox approves a split row from its \"Needs a category\" section", async () => {
  const split = row([line(-30, "Groceries"), line(-70, null)]);
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...enCommon, ...enTransactions }}
      timeZone="UTC"
    >
      <TransactionReviewInbox categories={[]} transactions={[split]} />
    </NextIntlClientProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));

  assert.deepEqual(actions.approve.mock.calls, [[[split]]]);
});
