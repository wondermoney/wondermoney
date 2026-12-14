// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { useAccountBalanceChartTransactions } from "./useAccountBalanceChartTransactions";
import { useInfiniteAccountTransactions } from "./useAccountTransactions";

const api = vi.hoisted(() => ({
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
