import assert from "node:assert/strict";

import { test } from "vitest";

import { getTickerEarnings } from "./useTickerEarnings";
import { getTickerFinancials } from "./useTickerFinancials";

test("financial statements retain their reporting currency, missing values and losses", async () => {
  const client = { get: async () => ({ data: { currency: "EUR", financials: [{ period: "2026-09-30", revenue: null, netIncome: -25.5 }] } }) };
  const result = await getTickerFinancials("EXAMPLE", client as never);
  assert.equal(result.currency, "EUR");
  assert.deepEqual(result.companyFinancials, [{ calendarYear: "2026-09-30", revenue: null, netIncome: -25.5 }]);
});

test("earnings keep the fiscal period separate from the reporting date and preserve estimates", async () => {
  const client = { get: async () => ({ data: { symbol: "EXAMPLE", earnings: [{ period: "2026-12-31", date: "2027-01-28", currency: "EUR", eps: null, epsEstimated: 1.5, revenue: null, revenueEstimated: null }] } }) };
  const result = await getTickerEarnings("EXAMPLE", client as never);
  assert.equal(result.companyEarnings[0]?.period, "2026-12-31");
  assert.equal(result.companyEarnings[0]?.date, "2027-01-28");
  assert.equal(result.companyEarnings[0]?.currency, "EUR");
  assert.equal(result.companyEarnings[0]?.epsActual, null);
  assert.equal(result.companyEarnings[0]?.epsEstimated, 1.5);
});
