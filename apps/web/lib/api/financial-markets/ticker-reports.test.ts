import assert from "node:assert/strict";

import axios from "axios";
import { test } from "vitest";

import { getTickerEarnings } from "./useTickerEarnings";
import { getTickerFinancials } from "./useTickerFinancials";

function reportsClient(data: unknown) {
  return axios.create({
    adapter: async (config) => ({
      config,
      data,
      headers: {},
      status: 200,
      statusText: "OK",
    }),
  });
}

test("annual reports preserve a loss, a reported zero and a missing value", async () => {
  const client = reportsClient({
    currency: "EUR",
    financials: [
      { period: "2025", revenue: 0, netIncome: -10 },
      { period: "2024", revenue: 100, netIncome: null },
    ],
  });
  assert.deepEqual(await getTickerFinancials("ACME", client), {
    currency: "EUR",
    companyFinancials: [
      { calendarYear: "2025", revenue: 0, netIncome: -10 },
      { calendarYear: "2024", revenue: 100, netIncome: null },
    ],
  });
});

test("a quarter with a period end needs no announcement date", async () => {
  const client = reportsClient({
    symbol: "ACME",
    currency: "JPY",
    earnings: [
      { date: null, periodEnd: "2025-03-31", eps: 0, epsEstimated: null },
      { date: null, eps: 7, epsEstimated: 1 },
    ],
  });
  const result = await getTickerEarnings("ACME", client);
  assert.equal(result.currency, "JPY");
  assert.equal(result.companyEarnings.length, 1);
  assert.equal(result.companyEarnings[0]?.periodEnd, "2025-03-31");
  assert.equal(result.companyEarnings[0]?.epsActual, 0);
  assert.equal(result.companyEarnings[0]?.epsEstimated, null);
});
