// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import type { PortfolioTransactionsPage } from "../portfolioTransactionPages";
import type { PortfolioTransaction } from "../portfolioTransactionTypes";
import useHoldingTotals from "../useHoldingTotals";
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

test("lists a holding's trades a page at a time, filtered by the API to its asset ID", async () => {
  const requests = servePages([
    { transactions: [trade(3, "BUY", 100)], nextCursor: "c1", total: 3 },
    {
      transactions: [trade(2, "BUY", 100), trade(1, "BUY", 100)],
      nextCursor: null,
      total: null,
    },
  ]);
  const { result } = renderHook(
    () => useHoldingTransactions({ portfolioId: "7", financialAssetKey: 8 }),
    { wrapper: wrapper() },
  );

  await waitFor(() => assert.ok(result.current.data));
  // One page until more is asked for: the totals do not need the rows.
  assert.equal(requests.length, 1);
  assert.equal(result.current.data?.hasMore, true);
  assert.equal(result.current.data?.total, 3);

  await act(() => result.current.fetchNextPage());

  await waitFor(() => assert.equal(result.current.data?.hasMore, false));
  assert.equal(result.current.data?.transactions.length, 3);
  assert.deepEqual(
    requests.map((request) => [request.url, request.params.assetId]),
    [
      ["/v1/portfolio/7/transactions", "8"],
      ["/v1/portfolio/7/transactions", "8"],
    ],
  );
});

test("reads nothing until the holding names its ticker", async () => {
  servePages([]);
  const { result } = renderHook(() => useHoldingTransactions({}), {
    wrapper: wrapper(),
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(apiMock.get.mock.calls.length, 0);
  assert.equal(result.current.data, undefined);
});

test("asks the API for a holding's totals in one portfolio, or across the member filter's", async () => {
  apiMock.get.mockResolvedValue({ data: { transactionCount: 0 } });
  const one = renderHook(
    () =>
      useHoldingTotals({
        financialAssetKey: 8,
        portfolioId: "7",
        memberKeys: ["3"],
      }),
    { wrapper: wrapper() },
  );
  await waitFor(() => assert.ok(one.result.current.data));
  const all = renderHook(
    () => useHoldingTotals({ financialAssetKey: 8, memberKeys: ["3"] }),
    { wrapper: wrapper() },
  );
  await waitFor(() => assert.ok(all.result.current.data));

  assert.deepEqual(apiMock.get.mock.calls, [
    // A single portfolio has one owner, so it takes no member filter.
    ["/v1/portfolio/holding/8/totals", { params: { portfolioId: 7 } }],
    ["/v1/portfolio/holding/8/totals", { params: { memberKeys: "3" } }],
  ]);
});

test("sends asset IDs, types and portfolio IDs on every page and starts a fresh list when they change", async () => {
  const requests = servePages([
    {
      transactions: [trade(3, "BUY", 10)],
      nextCursor: "c1",
      total: 2,
      assets: [
        { financialAssetKey: 8, symbol: "SAME", exchange: "XNAS" },
        { financialAssetKey: 9, symbol: "SAME", exchange: "XLON" },
      ],
    },
    { transactions: [trade(1, "BUY", 10)], nextCursor: null, total: null },
  ]);
  const { result, rerender } = renderHook(
    ({ assetIds }) =>
      usePortfoliosTransactions({
        assetIds,
        types: ["BUY", "OFFER"],
        portfolioIds: [7],
      }),
    { wrapper: wrapper(), initialProps: { assetIds: [8] } },
  );
  await waitFor(() => assert.equal(result.current.data?.total, 2));
  assert.equal(result.current.data?.assets?.length, 2);
  await act(() => result.current.fetchNextPage());
  rerender({ assetIds: [9] });
  await waitFor(() => assert.equal(requests.length, 3));
  assert.deepEqual(
    requests.map(({ params }) => [
      params.assetId,
      params.type,
      params.portfolio,
      params.cursor,
    ]),
    [
      ["8", "BUY,OFFER", "7", undefined],
      ["8", "BUY,OFFER", "7", "c1"],
      ["9", "BUY,OFFER", "7", undefined],
    ],
  );
});

test("restarts holding paging when its type or portfolio selection changes", async () => {
  const requests = servePages([
    { transactions: [trade(2, "BUY", 10)], nextCursor: "c1", total: 2 },
    { transactions: [trade(1, "BUY", 10)], nextCursor: null, total: null },
  ]);
  const { result, rerender } = renderHook(
    ({ types, portfolioIds }) =>
      useHoldingTransactions({ financialAssetKey: 8, types, portfolioIds }),
    { wrapper: wrapper(), initialProps: { types: ["BUY"], portfolioIds: [7] } },
  );
  await waitFor(() => assert.equal(result.current.data?.total, 2));
  await act(() => result.current.fetchNextPage());
  rerender({ types: ["SELL"], portfolioIds: [9] });
  await waitFor(() => assert.equal(requests.length, 3));
  assert.deepEqual(
    requests.map(({ params }) => [
      params.assetId,
      params.type,
      params.portfolio,
      params.cursor,
    ]),
    [
      ["8", "BUY", "7", undefined],
      ["8", "BUY", "7", "c1"],
      ["8", "SELL", "9", undefined],
    ],
  );
});

test("does not display trades from the old holding or filter while switching", async () => {
  apiMock.get
    .mockResolvedValueOnce({
      data: { transactions: [trade(2, "BUY", 10)], nextCursor: "c1", total: 2 },
    })
    .mockImplementation(() => new Promise(() => {}));
  const { result, rerender } = renderHook(
    ({ financialAssetKey }) => useHoldingTransactions({ financialAssetKey }),
    { wrapper: wrapper(), initialProps: { financialAssetKey: 8 } },
  );
  await waitFor(() => assert.equal(result.current.data?.total, 2));
  rerender({ financialAssetKey: 9 });
  assert.equal(result.current.data, undefined);
  assert.equal(result.current.isLoading, true);
  assert.equal(result.current.hasNextPage, false);
});
