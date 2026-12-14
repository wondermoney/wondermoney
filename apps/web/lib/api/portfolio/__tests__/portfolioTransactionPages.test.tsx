// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { buildHoldingActivitySummary } from "@/lib/portfolio/holding-detail-summary";

import {
  EVERY_ROW_MAX_PAGES,
  type PortfolioTransactionsPage,
} from "../portfolioTransactionPages";
import type { PortfolioTransaction } from "../portfolioTransactionTypes";
import useHoldingTransactions from "../useHoldingTransactions";
import usePortfoliosTransactions from "../usePortfoliosTransactions";
import usePortfolioTransactions from "../usePortfolioTransactions";

const apiMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return Wrapper;
}

function trade(
  key: number,
  type: "BUY" | "SELL" | "DIVIDEND",
  amount: number,
): PortfolioTransaction {
  return {
    transactionKey: key,
    transactionDate: new Date(Date.UTC(2026, 0, key)),
    financialTransactionTypeKey: { financialTransactionTypeKey: 1, name: type },
    financialAssetKey: { name: "Apple", symbol: "AAPL" },
    appuserSettlementAmount: String(amount),
    settlementAmount: String(amount),
    portfolioKey: { name: "Shares", portfolioKey: 7 },
  } as unknown as PortfolioTransaction;
}

/** Serves `pages` by cursor ("c1", "c2", ...) and records what each request asked for. */
function servePages(pages: PortfolioTransactionsPage[]) {
  const requests: { url: string; params: Record<string, unknown> }[] = [];
  apiMock.get.mockImplementation(
    async (url: string, config: { params: Record<string, unknown> }) => {
      requests.push({ url, params: config.params });
      const cursor = config.params.cursor as string | undefined;
      const index = cursor ? Number(cursor.slice(1)) : 0;
      const page = pages[index];
      if (!page) throw new Error(`no page ${index}`);
      return { data: page };
    },
  );
  return requests;
}

test("loads the next page on demand and keeps every loaded row with the first page's total", async () => {
  const requests = servePages([
    {
      transactions: [trade(5, "BUY", 10), trade(4, "BUY", 10)],
      nextCursor: "c1",
      total: 5,
    },
    {
      transactions: [trade(3, "BUY", 10), trade(2, "BUY", 10)],
      nextCursor: "c2",
      total: null,
    },
    { transactions: [trade(1, "BUY", 10)], nextCursor: null, total: null },
  ]);
  const { result } = renderHook(
    () => usePortfoliosTransactions({ tickers: ["AAPL"] }),
    { wrapper: wrapper() },
  );

  await waitFor(() =>
    assert.equal(result.current.data?.transactions.length, 2),
  );
  assert.equal(result.current.data?.total, 5);
  assert.equal(result.current.data?.hasMore, true);

  await act(() => result.current.fetchNextPage());
  await act(() => result.current.fetchNextPage());

  await waitFor(() => assert.equal(result.current.data?.hasMore, false));
  assert.deepEqual(
    result.current.data?.transactions.map(
      (row) => (row as { transactionKey: number }).transactionKey,
    ),
    [5, 4, 3, 2, 1],
  );
  assert.equal(result.current.data?.total, 5);
  assert.deepEqual(
    requests.map((request) => [
      request.url,
      request.params.cursor,
      request.params.ticker,
    ]),
    [
      ["/v1/portfolio/transactions", undefined, "AAPL"],
      ["/v1/portfolio/transactions", "c1", "AAPL"],
      ["/v1/portfolio/transactions", "c2", "AAPL"],
    ],
  );
});

test("stops after one page when the API sends no cursor, as one older than paging does", async () => {
  servePages([{ transactions: [trade(1, "BUY", 10)] }]);
  const { result } = renderHook(
    () => usePortfolioTransactions({ portfolioId: "7" }),
    { wrapper: wrapper() },
  );

  await waitFor(() =>
    assert.equal(result.current.data?.transactions.length, 1),
  );
  assert.equal(result.current.data?.hasMore, false);
  assert.equal(result.current.data?.total, undefined);
});

test("adds up a holding's totals from every page of its trades", async () => {
  const requests = servePages([
    {
      transactions: [trade(6, "DIVIDEND", 5), trade(5, "SELL", -40)],
      nextCursor: "c1",
      total: 6,
    },
    {
      transactions: [trade(4, "BUY", 100), trade(3, "DIVIDEND", 5)],
      nextCursor: "c2",
      total: null,
    },
    {
      transactions: [trade(2, "BUY", 100), trade(1, "BUY", 100)],
      nextCursor: null,
      total: null,
    },
  ]);
  const { result } = renderHook(
    () => useHoldingTransactions({ portfolioId: "7", ticker: "AAPL" }),
    { wrapper: wrapper() },
  );

  await waitFor(() => assert.ok(result.current.data));
  assert.equal(result.current.data?.complete, true);
  const summary = buildHoldingActivitySummary(
    result.current.data!.transactions,
  );
  assert.equal(summary.transactionCount, 6);
  assert.equal(summary.totalBought, 300);
  assert.equal(summary.totalSold, 40);
  assert.equal(summary.dividendsReceived, 10);
  assert.equal(summary.netInvested, 260);
  // Filtered by the API, in its largest pages.
  assert.ok(
    requests.every((request) => request.url === "/v1/portfolio/7/transactions"),
  );
  assert.ok(
    requests.every(
      (request) =>
        request.params.ticker === "AAPL" && request.params.limit === 1000,
    ),
  );
});

test("keeps what loaded, marked incomplete, when a later page fails, and asks no more", async () => {
  const requests = servePages([
    { transactions: [trade(3, "BUY", 100)], nextCursor: "c1", total: 3 },
    // No second page: its request fails.
  ]);
  const { result } = renderHook(
    () => useHoldingTransactions({ ticker: "AAPL" }),
    { wrapper: wrapper() },
  );

  await waitFor(() => assert.ok(result.current.data));
  assert.equal(result.current.data?.complete, false);
  assert.equal(result.current.data?.transactions.length, 1);
  assert.equal(result.current.data?.total, 3);
  assert.equal(requests.length, 2);
});

test("stops at the page cap", async () => {
  let served = 0;
  apiMock.get.mockImplementation(async () => {
    served += 1;
    return {
      data: {
        transactions: [trade(served, "BUY", 1)],
        nextCursor: `c${served}`,
        total: 100_000,
      },
    };
  });
  const { result } = renderHook(
    () => useHoldingTransactions({ ticker: "AAPL" }),
    { wrapper: wrapper() },
  );

  await waitFor(() => assert.ok(result.current.data));
  assert.equal(served, EVERY_ROW_MAX_PAGES);
  assert.equal(result.current.data?.complete, false);
});

test("fails as a whole only when the first page fails", async () => {
  apiMock.get.mockRejectedValue(new Error("down"));
  const { result } = renderHook(
    () => useHoldingTransactions({ ticker: "AAPL" }),
    { wrapper: wrapper() },
  );

  await waitFor(() => assert.equal(result.current.isError, true));
  assert.equal(apiMock.get.mock.calls.length, 1);
});
