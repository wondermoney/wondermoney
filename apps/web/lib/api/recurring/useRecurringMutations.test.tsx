// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { screensRefetchedBy } from "@/lib/query/refetch-test-utils";

import {
  useConfirmRecurring,
  useDismissRecurring,
  useUpdateRecurring,
} from "./useRecurringMutations";

const apiMock = vi.hoisted(() => ({ patch: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const PROJECTIONS = [
  "budgetForecast",
  "recurringItems",
  "recurringSummary",
  "billsCalendar",
  "accountForecast",
];

test("confirming, dismissing or editing a series refreshes the bills calendar and both forecasts", async () => {
  apiMock.post.mockResolvedValue({ data: {} });
  apiMock.patch.mockResolvedValue({ data: {} });

  for (const run of [
    (client: Parameters<typeof runMutation>[0]) =>
      runMutation(client, useConfirmRecurring, 5),
    (client: Parameters<typeof runMutation>[0]) =>
      runMutation(client, useDismissRecurring, 5),
    (client: Parameters<typeof runMutation>[0]) =>
      runMutation(client, useUpdateRecurring, {
        recurringSeriesKey: 5,
        expectedAmount: 12,
      }),
  ]) {
    const { refetched, twice } = await screensRefetchedBy(run);
    assert.deepEqual(twice, []);
    assert.deepEqual(refetched, PROJECTIONS);
  }
});
