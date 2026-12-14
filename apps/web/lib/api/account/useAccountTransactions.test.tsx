// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import {
  useAccountBalanceChartTransactions,
  useAccountsBalanceChartTransactions,
} from "./useAccountBalanceChartTransactions";
import { useInfiniteAccountTransactions } from "./useAccountTransactions";

const api = vi.hoisted(() => ({
  failCursor: undefined as string | undefined,
  calls: [] as {
    url: string;
    cursor?: string;
    params?: Record<string, unknown>;
  }[],
}));

// One account with 230 rows, answered 100 at a time as the endpoint does.
vi.mock("@/lib/api/api", () => ({
  default: {
    get: async (
      url: string,
      config: { params: { cursor?: string } & Record<string, unknown> },
    ) => {
      const cursor = config.params.cursor;
      if (cursor !== undefined && cursor === api.failCursor) {
        api.calls.push({ url, cursor, params: config.params });
        throw new Error("server error");
      }
      api.calls.push({ url, cursor, params: config.params });
      const start = cursor ? Number(cursor) : 0;
      const end = Math.min(start + 100, 230);
      return {
        data: {
          transactions: Array.from({ length: end - start }, (_, index) => ({
            transactionKey: start + index + 1,
          })),
          // The API counts only on the first page.
          total: cursor ? null : 230,
          nextCursor: end < 230 ? String(end) : null,
        },
      };
    },
  },
}));

afterEach(() => {
  cleanup();
  api.calls = [];
  api.failCursor = undefined;
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

test("reaches every transaction of an account, a page at a time", async () => {
  const { result } = renderHook(
    () => useInfiniteAccountTransactions({ accountId: 7 }),
    { wrapper },
  );

  await waitFor(() =>
    assert.equal(result.current.data?.transactions.length, 100),
  );
  assert.equal(result.current.data?.total, 230);
  assert.equal(result.current.data?.hasMore, true);

  await act(() => result.current.fetchNextPage());
  await act(() => result.current.fetchNextPage());

  await waitFor(() => assert.equal(result.current.data?.hasMore, false));
  assert.deepEqual(
    result.current.data?.transactions.map((row) => row.transactionKey),
    Array.from({ length: 230 }, (_, index) => index + 1),
  );
  // The count from the first page stays once later pages (with no count) arrive.
  assert.equal(result.current.data?.total, 230);
  assert.deepEqual(
    api.calls.map(({ url, cursor }) => [url, cursor]),
    [
      ["/v1/account/7/transaction", undefined],
      ["/v1/account/7/transaction", "100"],
      ["/v1/account/7/transaction", "200"],
    ],
  );
});

test("the balance chart gets every row of its window, without being asked page by page", async () => {
  const { result } = renderHook(
    () => useAccountBalanceChartTransactions(7, true),
    { wrapper },
  );

  await waitFor(() => assert.equal(result.current.complete, true));
  assert.equal(result.current.transactions?.length, 230);
  assert.equal(api.calls.length, 3);
  // A window of days, in pages as large as the API allows.
  for (const call of api.calls) {
    assert.equal(call.params?.limit, 500);
    assert.ok(call.params?.fromDate !== undefined);
  }
});

test("the balance chart stops at a page that fails, and draws what it has", async () => {
  api.failCursor = "100";
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(
    () => useAccountBalanceChartTransactions(7, true),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  await waitFor(() => assert.equal(result.current.complete, true));
  assert.equal(result.current.transactions?.length, 100);
  // Give a runaway loop the chance to show itself.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(api.calls.length, 2);
});

// The accounts overview's chart (issue #1398): every row of every account over the period.
const PERIOD = {
  fromDate: new Date("2026-01-01T00:00:00.000Z"),
  toDate: new Date("2026-12-14T12:00:00.000Z"),
};

test("the overview's balance chart gets every row of the period, from the all-accounts list", async () => {
  const { result } = renderHook(
    () => useAccountsBalanceChartTransactions(PERIOD),
    { wrapper },
  );

  await waitFor(() => assert.equal(result.current.complete, true));
  assert.equal(result.current.transactions?.length, 230);
  assert.equal(result.current.truncated, false);
  assert.deepEqual(
    api.calls.map(({ url, cursor }) => [url, cursor]),
    [
      ["/v1/account/transaction", undefined],
      ["/v1/account/transaction", "100"],
      ["/v1/account/transaction", "200"],
    ],
  );
  for (const call of api.calls) {
    assert.equal(call.params?.limit, 500);
    assert.ok(call.params?.fromDate !== undefined);
    assert.ok(call.params?.toDate !== undefined);
    assert.equal(call.params?.includeHidden, true);
  }
});

test("the overview's balance chart stops at a page that fails, and says the period is cut short", async () => {
  api.failCursor = "100";
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(
    () => useAccountsBalanceChartTransactions(PERIOD),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  await waitFor(() => assert.equal(result.current.complete, true));
  assert.equal(result.current.transactions?.length, 100);
  assert.equal(result.current.truncated, true);
  // Give a runaway loop the chance to show itself.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(api.calls.length, 2);
});
