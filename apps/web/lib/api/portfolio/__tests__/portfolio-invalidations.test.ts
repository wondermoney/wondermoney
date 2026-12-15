import assert from "node:assert/strict";

import { test } from "vitest";

import { reportsKeys } from "@/lib/api/reports/keys";
import {
  notRefetched,
  refetchedTwice,
  refetchesAfter,
} from "@/lib/query/refetch-test-utils";

import {
  getPortfolioMutationsNetWorthInvalidationKeys,
  invalidateAfterPortfolioCreate,
  invalidateAfterPortfolioTransaction,
} from "../portfolioInvalidation";

test("creating a portfolio refreshes the list and the aggregate dashboard, once each", async () => {
  const shown = [["portfolios"], ["portfolio-dashboard", "aggregate", "YTD"]];
  const unrelated = [["portfolio", 42], ["net-worth"]];

  const fetches = await refetchesAfter([...shown, ...unrelated], (client) =>
    invalidateAfterPortfolioCreate(client),
  );

  assert.deepEqual(refetchedTwice(fetches), []);
  assert.deepEqual(
    notRefetched(fetches),
    unrelated.map((key) => JSON.stringify(key)),
  );
});

test("portfolio mutations that affect net worth refresh it today and in the chart's history", () => {
  assert.deepEqual(getPortfolioMutationsNetWorthInvalidationKeys(), [
    ["net-worth"],
    // The key the live chart reads (`reportsKeys.netWorthHistory`), not the
    // old `["net-worth-history"]` nothing reads any more.
    ["reports", "net-worth-history"],
  ]);
});

test("a manual portfolio transaction refreshes every portfolio view, dividends, lots, reports and net worth, once each", async () => {
  const shown = [
    ["portfolios"],
    ["portfolio", 42],
    ["portfolio-dashboard", 42],
    ["portfolio-performance", 42],
    ["portfolio-top-movers", 42],
    ["portfolio-allocation", 42],
    ["portfolio-holdings", 42],
    ["portfolios-holdings"],
    ["portfolio-holding-lots", 42, 7],
    ["portfolio-metrics"],
    ["portfolio-transactions", { portfolioId: 42 }],
    ["portfolios-transactions", { portfolioId: 42 }],
    ["portfolio-calendar", "2026-12"],
    ["dividend-income", 2026],
    ["realized-gains"],
    reportsKeys.portfolioPerformance({}),
    ["net-worth"],
    reportsKeys.netWorthHistory({}),
  ];
  const unrelated = [reportsKeys.spendingByCategory({}), ["accounts"]];

  const fetches = await refetchesAfter([...shown, ...unrelated], (client) =>
    invalidateAfterPortfolioTransaction(client),
  );

  assert.deepEqual(refetchedTwice(fetches), []);
  assert.deepEqual(
    notRefetched(fetches),
    unrelated.map((key) => JSON.stringify(key)),
  );
});
