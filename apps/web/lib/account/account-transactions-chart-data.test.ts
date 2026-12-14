import assert from "node:assert/strict";

import { endOfDay } from "date-fns";
import { test } from "vitest";

import type { Transaction } from "@/lib/api/account/useTransactions";

import { buildAccountTransactionsChartData } from "./account-transactions-chart-data";

function makeTransaction({
  accountKey,
  appuserCurrencyBalance,
  appuserSettlementAmount,
  transactionDate,
  transactionKey,
}: {
  accountKey: number;
  appuserCurrencyBalance: number | null;
  appuserSettlementAmount: number;
  transactionDate: string;
  transactionKey: number;
}): Transaction {
  return {
    accountKey: {
      accountKey,
      accountName: `Account ${accountKey}`,
      currencyKey: { code: "EUR" as const },
    },
    appuserCurrencyBalance,
    appuserCurrencyKey: { code: "EUR" as const },
    appuserSettlementAmount,
    appuserTransactionCategories: [],
    // The chart never reads `balance` (the account's currency); any number will do.
    balance: appuserCurrencyBalance ?? 0,
    description: "Test",
    descriptionDirty: "Test",
    hidden: false,
    reviewed: true,
    settlementAmount: appuserSettlementAmount,
    settlementCurrencyKey: { code: "EUR" as const },
    transactionDate,
    transactionMerchantKey: undefined,
    transactionKey,
    transactionTypeKey: { name: "payment" },
  };
}

test("uses the latest transaction on or before each date for per-account balance", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 150,
        appuserSettlementAmount: 50,
        transactionDate: "2026-01-02T10:00:00.000Z",
        transactionKey: 2,
      }),
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 100,
        appuserSettlementAmount: 100,
        transactionDate: "2026-01-01T10:00:00.000Z",
        transactionKey: 1,
      }),
    ],
    today: new Date("2026-01-02T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.balance, 100);
  assert.equal(chartData[1]?.balance, 150);
});

test("sorts transactions chronologically regardless of API order", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 100,
        appuserSettlementAmount: 100,
        transactionDate: "2026-01-01T10:00:00.000Z",
        transactionKey: 1,
      }),
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 150,
        appuserSettlementAmount: 50,
        transactionDate: "2026-01-02T10:00:00.000Z",
        transactionKey: 2,
      }),
    ],
    today: new Date("2026-01-02T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.x.toISOString(), "2026-01-01T23:59:59.999Z");
  assert.equal(chartData[0]?.balance, 100);
  assert.equal(chartData[1]?.x.toISOString(), "2026-01-02T23:59:59.999Z");
  assert.equal(chartData[1]?.balance, 150);
});

test("end boundary balance aggregates the latest balance from every account, each counted from the start", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 250,
        appuserSettlementAmount: 250,
        transactionDate: "2026-01-07T10:00:00.000Z",
        transactionKey: -1,
      }),
      makeTransaction({
        accountKey: 2,
        appuserCurrencyBalance: 1000,
        appuserSettlementAmount: 1000,
        transactionDate: "2026-02-01T10:00:00.000Z",
        transactionKey: -2,
      }),
    ],
    toDate: new Date("2026-02-10T00:00:00.000Z"),
    today: new Date("2026-02-10T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.x.toISOString(), "2026-01-07T23:59:59.999Z");
  // The second account's opening balance counts before its own row, not only after it.
  assert.equal(chartData[0]?.balance, 1250);
  assert.equal(chartData[1]?.x.toISOString(), "2026-02-01T23:59:59.999Z");
  assert.equal(chartData[1]?.balance, 1250);
  assert.equal(chartData.at(-1)?.x.toISOString(), "2026-02-10T23:59:59.999Z");
  assert.equal(chartData.at(-1)?.balance, 1250);
});

test("all-time mode does not prepend the current month start as a fake first point", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 100,
        appuserSettlementAmount: 100,
        transactionDate: "2025-01-15T10:00:00.000Z",
        transactionKey: 1,
      }),
    ],
    today: new Date("2026-03-12T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.x.toISOString(), "2025-01-15T23:59:59.999Z");
});

test("bounded mode prepends the provided fromDate boundary when needed", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 150,
        appuserSettlementAmount: 50,
        transactionDate: "2026-01-03T10:00:00.000Z",
        transactionKey: 2,
      }),
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 100,
        appuserSettlementAmount: 100,
        transactionDate: "2026-01-02T10:00:00.000Z",
        transactionKey: 1,
      }),
    ],
    fromDate: new Date("2026-01-01T00:00:00.000Z"),
    today: new Date("2026-01-03T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.x.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(chartData[0]?.balance, 0);
});

test("bounded mode appends the provided toDate boundary instead of today", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 150,
        appuserSettlementAmount: 50,
        transactionDate: "2026-01-02T10:00:00.000Z",
        transactionKey: 2,
      }),
    ],
    fromDate: new Date("2026-01-01T00:00:00.000Z"),
    toDate: new Date("2026-01-31T00:00:00.000Z"),
    today: new Date("2026-03-12T23:59:59.999Z"),
  });

  assert.equal(
    chartData[chartData.length - 1]?.x.toISOString(),
    "2026-01-31T23:59:59.999Z",
  );
});

test("boundary balance aggregates opening balances across accounts", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 150,
        appuserSettlementAmount: 50,
        transactionDate: "2026-01-03T10:00:00.000Z",
        transactionKey: 3,
      }),
      makeTransaction({
        accountKey: 2,
        appuserCurrencyBalance: 260,
        appuserSettlementAmount: 60,
        transactionDate: "2026-01-04T10:00:00.000Z",
        transactionKey: 4,
      }),
    ],
    fromDate: new Date("2026-01-01T00:00:00.000Z"),
    toDate: new Date("2026-01-31T00:00:00.000Z"),
    today: new Date("2026-01-31T23:59:59.999Z"),
  });

  assert.equal(chartData[0]?.balance, 300);
});

// Issue #1398: the accounts overview summed only the accounts with rows among those loaded.
test("an account with no row in the period counts at its balance at every point", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 1149,
        appuserSettlementAmount: -51,
        transactionDate: "2026-11-20T10:00:00.000Z",
        transactionKey: 20,
      }),
    ],
    accounts: [
      { accountKey: 1, appuserCurrencyBalance: 1149 },
      // Savings, last moved in January: before this period.
      { accountKey: 2, appuserCurrencyBalance: 10_000 },
    ],
    fromDate: new Date("2026-11-01T00:00:00.000Z"),
    toDate: new Date("2026-12-14T12:00:00.000Z"),
  });

  assert.deepEqual(
    chartData.map((point) => point.balance),
    [11_200, 11_149, 11_149],
  );
});

test("the first point is the sum of every account's balance at the period start", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 2,
        appuserCurrencyBalance: 450,
        appuserSettlementAmount: -50,
        transactionDate: "2026-03-10T10:00:00.000Z",
        transactionKey: 31,
      }),
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 300,
        appuserSettlementAmount: 100,
        transactionDate: "2026-02-01T10:00:00.000Z",
        transactionKey: 12,
      }),
    ],
    accounts: [
      { accountKey: 1, appuserCurrencyBalance: 300 },
      { accountKey: 2, appuserCurrencyBalance: 450 },
      { accountKey: 3, appuserCurrencyBalance: 75 },
    ],
    fromDate: new Date("2026-01-01T00:00:00.000Z"),
    toDate: new Date("2026-03-31T00:00:00.000Z"),
  });

  // 200 before account 1's row, 500 before account 2's, and 75 that never moved.
  assert.equal(chartData[0]?.x.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(chartData[0]?.balance, 775);
  // Account 2 counts at its opening balance on 1 February, before its own first row.
  assert.equal(chartData[1]?.balance, 875);
  assert.equal(chartData[2]?.balance, 825);
  assert.equal(chartData.at(-1)?.balance, 825);
});

test("a period with no row at all is a flat line at the accounts' balances", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [],
    accounts: [
      { accountKey: 1, appuserCurrencyBalance: 10_000 },
      { accountKey: 2, appuserCurrencyBalance: -250.5 },
      // No exchange rate: it adds nothing rather than a wrong amount.
      { accountKey: 3, appuserCurrencyBalance: null },
    ],
    fromDate: new Date("2026-12-01T00:00:00.000Z"),
    toDate: new Date("2026-12-14T12:00:00.000Z"),
  });

  assert.deepEqual(
    chartData.map((point) => [point.x.toISOString(), point.balance]),
    [
      ["2026-12-01T00:00:00.000Z", 9749.5],
      [endOfDay(new Date("2026-12-14T12:00:00.000Z")).toISOString(), 9749.5],
    ],
  );
  assert.deepEqual(
    buildAccountTransactionsChartData({
      transactions: [],
      accounts: [{ accountKey: 3, appuserCurrencyBalance: null }],
    }),
    [],
  );
});

// A pending row is not in the balance chain: it has no running balance.
test("a pending row neither seeds nor moves its account's balance", () => {
  const period = {
    accounts: [{ accountKey: 1, appuserCurrencyBalance: 2000 }],
    fromDate: new Date("2026-11-01T00:00:00.000Z"),
    toDate: new Date("2026-12-14T12:00:00.000Z"),
  };
  const pending = makeTransaction({
    accountKey: 1,
    appuserCurrencyBalance: null,
    appuserSettlementAmount: -30,
    transactionDate: "2026-12-13T10:00:00.000Z",
    transactionKey: 11,
  });

  const withBooked = buildAccountTransactionsChartData({
    ...period,
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 2000,
        appuserSettlementAmount: -50,
        transactionDate: "2026-11-10T10:00:00.000Z",
        transactionKey: 10,
      }),
      pending,
    ],
  });
  assert.deepEqual(
    withBooked.map((point) => point.balance),
    [2050, 2000, 2000],
  );

  // With only the pending row, the account counts at the accounts list's balance.
  const pendingOnly = buildAccountTransactionsChartData({
    ...period,
    transactions: [pending],
  });
  assert.deepEqual(
    pendingOnly.map((point) => point.balance),
    [2000, 2000],
  );
});

test("an edited amount in the account's currency does not skew the opening balance in the viewer's", () => {
  // A USD account seen in EUR at 0.9: edited to -100 USD, -90 EUR, leaving 900 EUR.
  const edited = {
    ...makeTransaction({
      accountKey: 2,
      appuserCurrencyBalance: 900,
      appuserSettlementAmount: -90,
      transactionDate: "2026-11-10T10:00:00.000Z",
      transactionKey: 20,
    }),
    editedSettlementAmount: -100,
  };
  const chartData = buildAccountTransactionsChartData({
    transactions: [edited],
    accounts: [{ accountKey: 2, appuserCurrencyBalance: 900 }],
    fromDate: new Date("2026-11-01T00:00:00.000Z"),
    toDate: new Date("2026-12-14T12:00:00.000Z"),
  });

  assert.deepEqual(
    chartData.map((point) => point.balance),
    [990, 900, 900],
  );
  assert.equal(chartData[1]?.dailyAmount, 90);
});

test("a future-dated row under All time keeps the axis running forwards", () => {
  const chartData = buildAccountTransactionsChartData({
    transactions: [
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 100,
        appuserSettlementAmount: 100,
        transactionDate: "2026-11-10T10:00:00.000Z",
        transactionKey: 1,
      }),
      makeTransaction({
        accountKey: 1,
        appuserCurrencyBalance: 80,
        appuserSettlementAmount: -20,
        transactionDate: "2027-01-05T10:00:00.000Z",
        transactionKey: 2,
      }),
    ],
    today: new Date("2026-12-14T12:00:00.000Z"),
  });

  const times = chartData.map((point) => point.x.getTime());
  assert.deepEqual(
    times,
    times.toSorted((a, b) => a - b),
  );
  assert.equal(chartData.length, 2);
});
