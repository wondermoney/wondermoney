// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  PORTFOLIO_SCREENS,
  type Screen,
  screensRefetchedBy,
} from "@/lib/query/refetch-test-utils";

import useCreatePortfolio from "../useCreatePortfolio";
import useCreatePortfolioTransaction from "../useCreatePortfolioTransaction";
import useDeletePortfolio from "../useDeletePortfolio";
import useRefreshAfterHistoryBuild from "../useRefreshAfterHistoryBuild";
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

const NET_WORTH: Screen[] = ["netWorth", "netWorthHistory"];

test("deleting a portfolio refreshes every portfolio view and takes its points out of net worth, once each", async () => {
  apiMock.delete.mockResolvedValue({ data: {} });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useDeletePortfolio, 3),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(
    refetched,
    inScreenOrder([...NET_WORTH, ...PORTFOLIO_SCREENS]),
  );
});

test("editing a portfolio (a link, an exclusion) refreshes net worth today and over time", async () => {
  apiMock.put.mockResolvedValue({ data: {} });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useUpdatePortfolio, { portfolioId: 3, excluded: true }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(
    refetched,
    inScreenOrder([
      ...NET_WORTH,
      "portfolios",
      "portfolio",
      "portfolioDashboard",
      "portfolioPerformance",
      "portfolioHoldings",
    ]),
  );
});

test("a manual portfolio transaction refreshes every portfolio view and net worth, once each", async () => {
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
  assert.deepEqual(
    refetched,
    inScreenOrder([...NET_WORTH, ...PORTFOLIO_SCREENS]),
  );
});

test("creating a portfolio refreshes the list and the dashboard, once each", async () => {
  apiMock.post.mockResolvedValue({ data: { portfolio: { portfolioKey: 4 } } });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useCreatePortfolio, { name: "Broker", currencyId: "EUR" }),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, ["portfolios", "portfolioDashboard"]);
});

test("a new portfolio is in the list before the caller's own onSuccess runs", async () => {
  apiMock.post.mockResolvedValue({ data: { portfolio: { portfolioKey: 4 } } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(["portfolios"], "before");
  const unsubscribe = new QueryObserver(client, {
    queryKey: ["portfolios"],
    queryFn: () =>
      new Promise((resolve) => setTimeout(() => resolve("after"), 20)),
  }).subscribe(() => undefined);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(useCreatePortfolio, { wrapper });
  let listSeenByCaller: unknown;

  await act(async () => {
    await result.current.mutateAsync(
      { name: "Broker", currencyId: "EUR" },
      {
        // The create dialog selects the new portfolio here.
        onSuccess: () => {
          listSeenByCaller = client.getQueryData(["portfolios"]);
        },
      },
    );
  });
  unmount();
  unsubscribe();

  assert.equal(listSeenByCaller, "after");
});

/** Renders the portfolio page's history watcher through `statuses` in turn. */
function watchHistory(client: QueryClient, statuses: (string | undefined)[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const [first, ...rest] = statuses;
  const { rerender, unmount } = renderHook(
    ({ status }: { status?: string }) => useRefreshAfterHistoryBuild(status),
    { wrapper, initialProps: { status: first } },
  );
  for (const status of rest) rerender({ status });
  unmount();
}

test("a finished history rebuild refreshes the portfolio's views once", async () => {
  const { refetched, twice } = await screensRefetchedBy((client) =>
    watchHistory(client, [undefined, "processing", "processing", "ready", "ready"]),
  );

  assert.deepEqual(twice, []);
  assert.deepEqual(
    refetched,
    inScreenOrder([...NET_WORTH, ...PORTFOLIO_SCREENS]),
  );
});

test("a history that was never rebuilding refreshes nothing", async () => {
  const { refetched } = await screensRefetchedBy((client) =>
    watchHistory(client, [undefined, "ready", "partial"]),
  );

  assert.deepEqual(refetched, []);
});
