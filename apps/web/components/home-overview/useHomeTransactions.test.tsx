// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

import {
  useChecklistTransactions,
  useHomeLatestTransactions,
} from "./useHomeTransactions";

const get = vi.hoisted(() =>
  vi.fn<
    (
      path: string,
      options: { params: Record<string, unknown> },
    ) => Promise<unknown>
  >(),
);
vi.mock("@/lib/api/api", () => ({ default: { get } }));

const rows = (...keys: number[]) => ({
  data: { transactions: keys.map((transactionKey) => ({ transactionKey })) },
});

function createHomeRenderer() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return () =>
    renderHook(
      (member: number | null) => ({
        found: useChecklistTransactions(member, true),
        section: useHomeLatestTransactions(member),
      }),
      { wrapper, initialProps: null as number | null },
    );
}

afterEach(() => {
  cleanup();
  get.mockReset();
  vi.useRealTimers();
});

test("one list serves Latest, the checklist and a same-day remount, then advances at local midnight", async () => {
  vi.useFakeTimers({ now: new Date(2026, 2, 29, 23, 59, 55) });
  get.mockResolvedValue(rows(7));
  const mount = createHomeRenderer();
  const first = mount();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  assert.equal(first.result.current.found, true);
  first.unmount();

  const second = mount();
  assert.equal(second.result.current.found, true);
  assert.equal(get.mock.calls.length, 1);
  assert.equal(
    get.mock.calls[0][1].params.toDate,
    new Date(2026, 2, 29, 23, 59, 59, 999).toISOString(),
  );
  assert.equal(get.mock.calls[0][1].params.timezone, resolveViewerTimeZone());

  await act(() => vi.advanceTimersByTimeAsync(5_000));
  assert.equal(get.mock.calls.length, 2);
  assert.equal(
    get.mock.calls[1][1].params.toDate,
    new Date(2026, 2, 30, 23, 59, 59, 999).toISOString(),
  );
});

test("a member's empty list can miss a household transaction, including one dated ahead", async () => {
  get
    .mockResolvedValueOnce(rows(7))
    .mockResolvedValueOnce(rows())
    .mockResolvedValueOnce(rows(8));
  const mount = createHomeRenderer();
  const view = mount();
  await waitFor(() => assert.equal(view.result.current.found, true));

  view.rerender(3);
  assert.equal(view.result.current.found, false);
  await waitFor(() => assert.equal(view.result.current.found, true));
  assert.equal(get.mock.calls.length, 3);
  assert.equal(get.mock.calls[1][1].params.memberKeys, "3");
  const fallback = get.mock.calls[2][1].params;
  assert.equal(fallback.memberKeys, undefined);
  assert.equal(fallback.toDate, undefined);
  assert.equal(fallback.includeEmptyAccounts, true);
  assert.equal(fallback.limit, 1);
});

test("a failed Latest read falls back once and preserves the section error", async () => {
  get
    .mockRejectedValueOnce(new Error("Latest failed"))
    .mockResolvedValueOnce(rows(8));
  const mount = createHomeRenderer();
  const view = mount();
  await waitFor(() => assert.equal(view.result.current.found, true));
  assert.equal(view.result.current.section.latest.isError, true);
  assert.equal(get.mock.calls.length, 2);
  assert.equal(get.mock.calls[1][1].params.limit, 1);
});
