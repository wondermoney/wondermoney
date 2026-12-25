import assert from "node:assert/strict";

import { describe, test } from "vitest";

import type { CreditCardSummary } from "@/lib/api/account/useCreditCardSummaries";
import type { LoanListItem } from "@/lib/api/loan/types";
import type { RecurringOccurrence } from "@/lib/api/recurring/useRecurringOccurrences";
import { FAR_ZONES, inTimeZone } from "@/lib/utils/time-zone-test-utils";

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

const mortgageBill = bill({
  name: "MORTGAGE DD",
  date: "2027-01-03T00:00:00.000Z",
  expectedAmount: 612.4,
});

test("a loan's payment that is also a detected bill shows once, though the debit differs a little", () => {
  assert.deepEqual(names({ bills: [mortgageBill], loans: [loan] }), [
    ["Mortgage", "2027-01-01"],
  ]);
});

test.each([
  ["another amount", { expectedAmount: 60 }],
  ["an unknown amount", { expectedAmount: null }],
  ["another currency", { currency: "USD" }],
])("a bill for %s is not the loan's payment", (_label, overrides) => {
  assert.equal(
    names({ bills: [{ ...mortgageBill, ...overrides }], loans: [loan] }).length,
    2,
  );
});

test("a loan payment already made is not to pay", () => {
  const paidEarly = {
    ...mortgageBill,
    date: "2026-12-30T00:00:00.000Z",
    status: "paid" as const,
  };
  assert.deepEqual(names({ bills: [paidEarly], loans: [loan] }), []);

  const repayment = (transactionDate: string, loanKey = 1) => ({
    loanRepayment: { loanKey, loanName: "Mortgage" } as never,
    transactionDate,
  });
  const linked = (row: ReturnType<typeof repayment>) =>
    names({ loans: [loan], transactions: [row] }).length;
  assert.equal(linked(repayment("2026-12-30T12:00:00.000Z")), 0);
  // Last month's payment, or another loan's, does not settle this one.
  assert.equal(linked(repayment("2026-12-01T12:00:00.000Z")), 1);
  assert.equal(linked(repayment("2026-12-30T12:00:00.000Z", 2)), 1);
});

test("what is overdue comes first and is not drawn ahead", () => {
  const payments = upcomingPayments({
    bills: [
      bill(),
      bill({
        name: "Water",
        date: "2026-12-20T00:00:00.000Z",
        status: "overdue",
      }),
    ],
    cards: [
      {
        ...card("2027-01-20", 0),
        unpaid: {
          balance: 850,
          dueDate: "2026-12-10",
          statementCount: 2,
          status: "overdue",
        },
      },
    ],
    loans: [],
    today,
    until,
  });

  assert.deepEqual(
    payments.map(({ name, overdue }) => [name, overdue]),
    [
      ["Card", true],
      ["Water", true],
      ["Internet", false],
    ],
  );
  const days = timelineDays({
    ahead: 27,
    back: 20,
    cashflow: [],
    currency: "EUR",
    payments,
    today,
  });
  assert.deepEqual(
    days.filter((day) => day.due > 0).map((day) => day.due),
    [35],
  );
});

test("installments stand alone only when no card gives statements", () => {
  const installments = [
    {
      amount: 50,
      currency: "EUR",
      date: "2027-01-05",
      installmentCount: 6,
      installmentNumber: 4,
      installmentPlanKey: 1,
      name: "Laptop",
      status: "projected" as const,
    },
  ];
  assert.deepEqual(names({ installments }), [["Laptop", "2027-01-05"]]);
  assert.deepEqual(
    names({ cards: [card("2027-01-20", 200)], installments }),
    [["Card", "2027-01-20"]],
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

describe.each(FAR_ZONES)("in %s", (zone) => {
  inTimeZone(zone);

  test("a repayment dated with no time is read on its own day", () => {
    // Exactly the seven days before the loan's 1 January that still settle it.
    const transactions = [
      {
        loanRepayment: { loanKey: 1, loanName: "Mortgage" } as never,
        transactionDate: "2026-12-25T00:00:00.000Z",
      },
    ];
    assert.deepEqual(names({ loans: [loan], transactions }), []);
  });
});
