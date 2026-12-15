// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { goalActivityListQueryKey } from "./keys";
import type { GoalActivity } from "./types";
import useGoalActivity, { GOAL_ACTIVITY_PAGE_SIZE } from "./useGoalActivity";

const apiMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const entry = (goalActivityKey: number): GoalActivity => ({
  amount: 10,
  appuserKey: 1,
  categoryKey: null,
  createdAt: "2026-10-01T10:00:00.000Z",
  createdByAppuserKey: 1,
  currencyCode: "EUR",
  destinationKey: null,
  destinationType: null,
  goalActivityKey,
  goalKey: 3,
  note: null,
  occurredAt: "2026-10-01T10:00:00.000Z",
  sourceKey: null,
  sourceType: null,
  transactionKey: null,
  type: "assigned",
});

/** A server holding `entries`, newest first, answering `limit` and `offset` as the API does. */
function serve(entries: GoalActivity[]) {
  apiMock.get.mockImplementation(
    (_url: string, { params }: { params: { limit: number; offset: number } }) =>
      Promise.resolve({
        data: {
          activities: entries.slice(params.offset, params.offset + params.limit),
          limit: params.limit,
          offset: params.offset,
          total: entries.length,
        },
      }),
  );
}

function renderActivity(client = new QueryClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useGoalActivity(3), { wrapper });
}

const keys = (activities: GoalActivity[]) =>
  activities.map((activity) => activity.goalActivityKey);

it("reaches every entry the API counts, a page at a time", async () => {
  const entries = Array.from({ length: GOAL_ACTIVITY_PAGE_SIZE + 5 }, (_, index) => entry(100 - index));
  serve(entries);
  const { result } = renderActivity();

  await waitFor(() => expect(result.current.activities).toHaveLength(GOAL_ACTIVITY_PAGE_SIZE));
  expect(result.current.hasMore).toBe(true);

  act(() => result.current.loadMore());

  await waitFor(() => expect(result.current.activities).toHaveLength(entries.length));
  expect(keys(result.current.activities)).toEqual(keys(entries));
  expect(result.current.hasMore).toBe(false);
});

it("has no next page when the first holds every entry", async () => {
  serve([entry(1), entry(2)]);
  const { result } = renderActivity();

  await waitFor(() => expect(result.current.activities).toHaveLength(2));
  expect(result.current.hasMore).toBe(false);
});

it("lists an entry once when a new one shifts the next page onto it", async () => {
  const entries = Array.from({ length: GOAL_ACTIVITY_PAGE_SIZE + 1 }, (_, index) => entry(100 - index));
  serve(entries);
  const { result } = renderActivity();
  await waitFor(() => expect(result.current.activities).toHaveLength(GOAL_ACTIVITY_PAGE_SIZE));

  // Money assigned meanwhile: the newest entry pushes the last loaded one onto the next page.
  serve([entry(101), ...entries]);
  act(() => result.current.loadMore());

  await waitFor(() => expect(result.current.hasMore).toBe(false));
  expect(result.current.activities).toHaveLength(entries.length);
  expect(new Set(keys(result.current.activities)).size).toBe(entries.length);
});

it("refetches when a goal change invalidates the goal's activity", async () => {
  serve([entry(1)]);
  const client = new QueryClient();
  const { result } = renderActivity(client);
  await waitFor(() => expect(result.current.activities).toHaveLength(1));

  serve([entry(2), entry(1)]);
  await act(() => client.invalidateQueries({ queryKey: goalActivityListQueryKey(3) }));

  await waitFor(() => expect(keys(result.current.activities)).toEqual([2, 1]));
});
