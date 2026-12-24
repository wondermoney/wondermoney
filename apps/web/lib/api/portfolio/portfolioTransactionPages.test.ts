import assert from "node:assert/strict";

import { afterEach, test, vi } from "vitest";

import {
  portfolioTransactionsQueryParams,
  serverRenderedTradesEnd,
} from "./portfolioTransactionPages";

const systemZone = process.env.TZ;
afterEach(() => {
  vi.unstubAllGlobals();
  if (systemZone === undefined) delete process.env.TZ;
  else process.env.TZ = systemZone;
});

for (const where of ["browser", "server"]) {
  test(`names the calendar a range of trades is in, in the ${where}`, () => {
    process.env.TZ = "Pacific/Auckland";
    if (where === "browser") vi.stubGlobal("window", {});
    assert.deepEqual(
      portfolioTransactionsQueryParams({
        fromDate: new Date(2026, 11, 1),
        toDate: new Date(2026, 11, 24),
      }),
      {
        fromDate: "2026-11-30T11:00:00.000Z",
        timezone: "Pacific/Auckland",
        toDate: "2026-12-24T10:59:59.999Z",
      },
    );
  });
}

test("sends no time zone without a range", () => {
  assert.deepEqual(portfolioTransactionsQueryParams({ limit: 1 }), {
    limit: 1,
  });
});

test("the server renders the trades of today for a viewer ahead of its clock", () => {
  process.env.TZ = "UTC";
  // 08:00 on 24 December in Auckland, whose trades of today are at 12:00 UTC on the 24th.
  const { toDate } = portfolioTransactionsQueryParams({
    toDate: serverRenderedTradesEnd(new Date("2026-12-23T19:00:00Z")),
  });
  assert.equal(toDate, "2026-12-24T23:59:59.999Z");
  // Already the last day anywhere.
  assert.equal(
    portfolioTransactionsQueryParams({
      toDate: serverRenderedTradesEnd(new Date("2026-12-24T09:00:00Z")),
    }).toDate,
    "2026-12-24T23:59:59.999Z",
  );
});
