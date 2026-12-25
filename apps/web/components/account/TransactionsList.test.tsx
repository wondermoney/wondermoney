// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import categoryMessages from "../../messages/en/categories.json";
import commonMessages from "../../messages/en/common.json";
import TransactionsList from "./TransactionsList";

afterEach(cleanup);

const transaction = (fields: Partial<Transaction>): Transaction =>
  ({
    transactionKey: 1,
    transactionDate: "2026-11-02T10:00:00.000Z",
    accountKey: {
      accountKey: 1,
      accountName: "Yen card",
      currencyKey: { code: "JPY" },
    },
    settlementAmount: -10000,
    settlementCurrencyKey: { code: "JPY" },
    appuserSettlementAmount: null,
    appuserCurrencyKey: { code: "EUR" },
    balance: 0,
    appuserCurrencyBalance: 0,
    appuserTransactionCategories: [],
    description: "Tokyo hotel",
    descriptionDirty: "Tokyo hotel",
    reviewed: true,
    hidden: false,
    fxStatus: "missing",
    ...fields,
  }) as Transaction;

test("a recent transaction with no rate shows its original amount, not one labelled in the user's currency", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <TransactionsList transactions={[transaction({})]} />
    </NextIntlClientProvider>,
  );

  const text = container.textContent ?? "";
  assert.match(text, /¥10,000/);
  assert.doesNotMatch(text, /€/);
  assert.ok(screen.getByRole("button", { name: /^Not converted\./ }));
});

test("a row starts with its day and names its category; one without a category says so", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <TransactionsList
        transactions={[
          transaction({
            appuserTransactionCategories: [
              { name: "FOOD", icon: "cooking-pot", bgColor: "#99f6e4" },
            ] as Transaction["appuserTransactionCategories"],
          }),
          transaction({ transactionKey: 2 }),
        ]}
      />
    </NextIntlClientProvider>,
  );

  const rows = screen.getAllByRole("listitem");
  assert.match(rows[0].textContent ?? "", /^2 Nov/);
  assert.ok(rows[0].querySelector(".category-tile"));
  assert.match(rows[1].textContent ?? "", /Uncategorized/);
  assert.equal(container.querySelectorAll(".category-tile").length, 1);
});

test("money in carries its plus, money out its minus", () => {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <TransactionsList
        transactions={[
          transaction({ fxStatus: "exact", appuserSettlementAmount: 2000 }),
          transaction({
            transactionKey: 2,
            fxStatus: "exact",
            appuserSettlementAmount: -35,
          }),
        ]}
      />
    </NextIntlClientProvider>,
  );

  const rows = screen.getAllByRole("listitem");
  assert.match(rows[0].textContent ?? "", /\+€2,000\.00/);
  assert.match(rows[1].textContent ?? "", /−€35\.00/);
});

test("a row names a main category, and a person's own category as they wrote it", () => {
  const category = (name: string, isSystemCategory: boolean) =>
    [
      { name, isSystemCategory, bgColor: "#99f6e4" },
    ] as Transaction["appuserTransactionCategories"];
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...categoryMessages }}
    >
      <TransactionsList
        transactions={[
          transaction({ appuserTransactionCategories: category("FOOD", true) }),
          transaction({
            transactionKey: 2,
            appuserTransactionCategories: category("Dog walks", false),
          }),
        ]}
      />
    </NextIntlClientProvider>,
  );

  assert.ok(screen.getByText("Food"));
  assert.ok(screen.getByText("Dog walks"));
});
