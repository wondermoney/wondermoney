// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { refetchesAfter } from "@/lib/query/refetch-test-utils";
import {
  invalidatePortfolioDetail,
  invalidatePortfolios,
} from "@/lib/utils/queryInvalidation";

import useCreatePortfolioTransaction from "../useCreatePortfolioTransaction";
import useUpdatePortfolio from "../useUpdatePortfolio";

const apiMock = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** An open holding's totals, keyed as `useHoldingTotals` keys them (asset 8 in portfolio 7). */
const HOLDING_TOTALS = ["holding-totals", 8, 7];

async function totalsRefetches(action: Parameters<typeof refetchesAfter>[1]) {
  const fetches = await refetchesAfter([HOLDING_TOTALS], action);
  return fetches.get(JSON.stringify(HOLDING_TOTALS));
}

test("a holding's totals refresh once after a sync or an import", async () => {
  assert.equal(await totalsRefetches(invalidatePortfolios), 1);
  assert.equal(
    await totalsRefetches((client) => invalidatePortfolioDetail(client, 7)),
    1,
  );
});

test("a holding's totals refresh when the portfolio is excluded from the combined views", async () => {
  apiMock.put.mockResolvedValue({ data: {} });

  assert.equal(
    await totalsRefetches((client) =>
      runMutation(client, useUpdatePortfolio, {
        portfolioId: 7,
        excluded: true,
      }),
    ),
    1,
  );
});

test("a holding's totals refresh after a manual trade", async () => {
  apiMock.post.mockResolvedValue({ data: {} });

  assert.equal(
    await totalsRefetches((client) =>
      runMutation(client, useCreatePortfolioTransaction, {
        portfolioId: "7",
        quantity: 1,
        unitPrice: 10,
        settlementCurrencyId: "EUR",
        financialTransactionTypeId: "1",
        transactionDate: new Date("2026-12-01"),
        assetSymbol: "VWCE",
      }),
    ),
    1,
  );
});
