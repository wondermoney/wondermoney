// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  RECURRING_SCREENS,
  screensRefetchedBy,
  TRANSACTION_LIST_SCREENS,
} from "@/lib/query/refetch-test-utils";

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

const SERIES_SCREENS = inScreenOrder([...RECURRING_SCREENS, ...TRANSACTION_LIST_SCREENS, "budgetForecast"]);

test("confirming, dismissing or editing a series refreshes the bills calendar, both forecasts and transaction badges", async () => {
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
    assert.deepEqual(refetched, SERIES_SCREENS);
  }
});
