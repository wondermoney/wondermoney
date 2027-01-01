// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup } from "@testing-library/react";
import { AxiosError } from "axios";
import { afterEach, beforeEach, test, vi } from "vitest";

import { reportsKeys } from "@/lib/api/reports/keys";
import { runMutation } from "@/lib/query/mutation-test-utils";
import { refetchesAfter } from "@/lib/query/refetch-test-utils";

import {
  HISTORY_REBUILD_MS,
  useDeleteHoldingPriceOverride,
  useSaveHoldingPriceOverride,
} from "../useHoldingPriceOverrides";

const apiMock = vi.hoisted(() => ({ delete: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

/** What is read from the stored history, which the worker rebuilds after the answer. */
const HISTORY = [
  ["portfolio-dashboard", 3, "YTD"],
  ["portfolio-performance", 3, "YTD"],
  ["portfolio-metrics", 3],
  reportsKeys.portfolioPerformance({}),
  reportsKeys.netWorthHistory({}),
];
/** What already counts the price when the save answers. */
const TODAY = [
  ["portfolio-holding-price-history", 7],
  ["portfolio-holding-price", 7, "2026-12-01"],
  ["portfolio-holdings", 3],
  ["net-worth"],
];
const UNRELATED = [["accounts"], reportsKeys.spendingByCategory({})];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  apiMock.put.mockResolvedValue({ data: {} });
  apiMock.delete.mockResolvedValue({ data: undefined });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const price = { date: "2026-12-01", financialAssetKey: 7 };
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test.each([
  ["setting", useSaveHoldingPriceOverride, { ...price, currency: "EUR", price: 12 }],
  ["removing", useDeleteHoldingPriceOverride, price],
] as const)("%s a price reads the history again once it has been rebuilt", async (_what, useHook, input) => {
  const keys = [...HISTORY, ...TODAY, ...UNRELATED];
  let stale: unknown[] = [];
  const counted = refetchesAfter(keys, async (client) => {
    await runMutation(client, useHook as Parameters<typeof runMutation>[1], input);
    const updates = () => HISTORY.map((key) => client.getQueryState(key)?.dataUpdateCount);
    await later(HISTORY_REBUILD_MS - 100);
    // The first answer of each, and the read straight after the save.
    assert.deepEqual(updates(), HISTORY.map(() => 2));
    await later(200);
    assert.deepEqual(updates(), HISTORY.map(() => 3));
    stale = HISTORY.map((key) => client.getQueryState(key)?.isInvalidated);
    // `refetchesAfter` waits a turn before it stops watching.
    vi.useRealTimers();
  });
  const fetches = await counted;

  const count = (key: readonly unknown[]) => fetches.get(JSON.stringify(key));
  assert.deepEqual(HISTORY.map(count), HISTORY.map(() => 2));
  assert.deepEqual(TODAY.map(count), TODAY.map(() => 1));
  assert.deepEqual(UNRELATED.map(count), UNRELATED.map(() => 0));
  // A slower worker: the next visit reads them once more.
  assert.deepEqual(stale, HISTORY.map(() => true));
});

const unanswered = new AxiosError("Network Error", "ERR_NETWORK");
const answered = (status: number) =>
  Object.assign(new AxiosError("Request failed"), { response: { data: {}, status } });

test.each([
  ["setting", useSaveHoldingPriceOverride, { ...price, currency: "EUR", price: 12 }],
  ["removing", useDeleteHoldingPriceOverride, price],
] as const)("%s a price reads everything again when it may have been saved, or is gone", async (_what, useHook, input) => {
  const keys = [...HISTORY, ...TODAY, ...UNRELATED];
  for (const [error, again] of [
    [unanswered, true],
    [answered(502), true],
    [answered(404), true],
    [answered(400), false],
    [answered(403), false],
  ] as const) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    apiMock.put.mockRejectedValue(error);
    apiMock.delete.mockRejectedValue(error);
    const fetches = await refetchesAfter(keys, async (client) => {
      await assert.rejects(runMutation(client, useHook as Parameters<typeof runMutation>[1], input));
      await later(HISTORY_REBUILD_MS + 100);
      vi.useRealTimers();
    });
    const count = (key: readonly unknown[]) => fetches.get(JSON.stringify(key));
    assert.deepEqual(HISTORY.map(count), HISTORY.map(() => (again ? 2 : 0)));
    assert.deepEqual(TODAY.map(count), TODAY.map(() => (again ? 1 : 0)));
    assert.deepEqual(UNRELATED.map(count), UNRELATED.map(() => 0));
  }
});
