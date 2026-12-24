import assert from "node:assert/strict";

import { test } from "vitest";

import type { CreditCardSummary } from "@/lib/api/account/useCreditCardSummaries";
import type { LoanListItem } from "@/lib/api/loan/types";
import type { RecurringOccurrence } from "@/lib/api/recurring/useRecurringOccurrences";

import { timelineDays, upcomingPayments } from "./timeline";

const today = new Date(2026, 11, 24, 12);
const until = new Date(2027, 0, 20, 12);

const bill = (
  overrides: Partial<RecurringOccurrence> = {},
): RecurringOccurrence => ({
  currency: "EUR",
  date: "2027-01-10T00:00:00.000Z",
  expectedAmount: 35,
  name: "Internet",
  seriesKey: 3,
  status: "projected",
  ...overrides,
});

const loan = {
  currency: { code: "EUR" },
  loanKey: 1,
  name: "Mortgage",
  nextPaymentDate: "2027-01-01T00:00:00.000Z",
  regularPaymentAmount: 600,
  status: "ACTIVE",
} as LoanListItem;

const card = (dueDate: string, balance: number) =>
  ({
    accountKey: 7,
    accountName: "Card",
    currency: "EUR",
    installments: { amount: 50, count: 1 },
    openStatement: { balance, dueDate },
    unpaid: null,
  }) as CreditCardSummary;

const names = (input: Partial<Parameters<typeof upcomingPayments>[0]>) =>
  upcomingPayments({
    bills: [],
    cards: [],
    loans: [],
    today,
    until,
    ...input,
  }).map(({ name, day }) => [name, day]);

test("what comes next is in date order, from today to the last day", () => {
  assert.deepEqual(
    names({
      bills: [
        bill(),
        bill({ name: "Today", date: "2026-12-24T00:00:00.000Z" }),
        bill({ name: "Yesterday", date: "2026-12-23T00:00:00.000Z" }),
        bill({ name: "Paid", status: "paid" }),
        bill({ name: "Later", date: "2027-01-21T00:00:00.000Z" }),
      ],
      cards: [card("2027-01-20", 200)],
      loans: [loan],
    }),
    [
      ["Today", "2026-12-24"],
      ["Mortgage", "2027-01-01"],
      ["Internet", "2027-01-10"],
      ["Card", "2027-01-20"],
    ],
  );
});

test("a loan's payment that is also a detected bill shows once", () => {
  const mortgageBill = bill({
    name: "MORTGAGE DD",
    date: "2027-01-03T00:00:00.000Z",
    expectedAmount: 600,
  });
  assert.deepEqual(names({ bills: [mortgageBill], loans: [loan] }), [
    ["Mortgage", "2027-01-01"],
  ]);
  // Another amount is another payment.
  assert.equal(
    names({ bills: [{ ...mortgageBill, expectedAmount: 60 }], loans: [loan] })
      .length,
    2,
  );
});

test("a card with nothing to pay has no payment coming", () => {
  assert.deepEqual(names({ cards: [card("2027-01-20", 0)] }), []);
});

test("each day holds what moved and what is due, in the timeline's currency only", () => {
  const days = timelineDays({
    ahead: 10,
    back: 2,
    cashflow: [
      {
        amount: 1900,
        date: "2026-12-22T00:00:00.000Z",
        expenses: 100,
        income: 2000,
        savingsRate: 0.95,
      },
    ],
    currency: "EUR",
    payments: upcomingPayments({
      bills: [
        bill({ date: "2027-01-01T00:00:00.000Z" }),
        bill({ currency: "USD", date: "2027-01-02T00:00:00.000Z" }),
        bill({ expectedAmount: null, date: "2027-01-03T00:00:00.000Z" }),
      ],
      cards: [],
      loans: [loan],
      today,
      until,
    }),
    today,
  });

  assert.equal(days.length, 13);
  assert.deepEqual([days[0].moneyIn, days[0].moneyOut], [2000, 100]);
  assert.equal(days.findIndex((day) => day.isToday), 2);
  assert.deepEqual(
    days.filter((day) => day.due > 0).map((day) => [day.date.getDate(), day.due]),
    [[1, 635]],
  );
});
