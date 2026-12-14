// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { screensRefetchedBy } from "@/lib/query/refetch-test-utils";

import useCreatePortfolioTransaction from "../useCreatePortfolioTransaction";
import useDeletePortfolio from "../useDeletePortfolio";
import useUpdatePortfolio from "../useUpdatePortfolio";

const apiMock = vi.hoisted(() => ({
  delete: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("deleting a portfolio takes its points out of the net-worth history", async () => {
  apiMock.delete.mockResolvedValue({ data: {} });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeletePortfolio, 3),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, ["netWorth", "netWorthHistory", "portfolios"]);
});

test("editing a portfolio (a link, an exclusion) refreshes net worth today and over time", async () => {
  apiMock.put.mockResolvedValue({ data: {} });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useUpdatePortfolio, { portfolioId: 3, excluded: true }),
  );

  assert.deepEqual(refetched, ["netWorth", "netWorthHistory", "portfolios"]);
});

test("a manual portfolio transaction refreshes the portfolios list and net worth over time", async () => {
  apiMock.post.mockResolvedValue({ data: {} });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useCreatePortfolioTransaction, {
      portfolioId: "3",
      quantity: 1,
      unitPrice: 10,
      settlementCurrencyId: "EUR",
      financialTransactionTypeId: "1",
      transactionDate: new Date("2026-12-01"),
      assetSymbol: "VWCE",
    }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, ["netWorth", "netWorthHistory", "portfolios"]);
});
