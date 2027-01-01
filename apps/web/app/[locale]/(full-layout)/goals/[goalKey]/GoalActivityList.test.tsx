// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { GoalActivity } from "@/lib/api/goals/types";
import type { GoalActivityPages } from "@/lib/api/goals/useGoalActivity";

import enMessages from "../../../../../messages/en/common.json";
import GoalActivityList from "./GoalActivityList";

afterEach(cleanup);

const warning = enMessages.goals["goal-activity-transaction-expired"];

const spent = (
  goalActivityKey: number,
  transactionExpired?: boolean,
): GoalActivity => ({
  amount: 20,
  appuserKey: 1,
  categoryKey: null,
  createdAt: "2026-10-01T10:00:00.000Z",
  createdByAppuserKey: 1,
  currencyCode: "EUR",
  destinationKey: null,
  destinationType: null,
  goalActivityKey,
  goalKey: 1,
  note: null,
  occurredAt: "2026-10-01T10:00:00.000Z",
  sourceKey: null,
  sourceType: null,
  transactionExpired,
  transactionKey: 100 + goalActivityKey,
  type: "spent_from_goal",
});

function renderActivities(
  activities: GoalActivity[],
  overrides: Partial<GoalActivityPages> = {},
  onUndoFunding?: Parameters<typeof GoalActivityList>[0]["onUndoFunding"],
) {
  const activity: GoalActivityPages = {
    activities,
    hasMore: false,
    isError: false,
    isLoading: false,
    isLoadingMore: false,
    loadMore: () => {},
    retry: () => {},
    isLoadMoreError: false,
    ...overrides,
  };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <GoalActivityList
        activity={activity}
        currencyCode="EUR"
        onUndoFunding={onUndoFunding}
      />
    </NextIntlClientProvider>,
  );
}

test("offers the next page while the API counts more entries than are loaded", async () => {
  const loadMore = vi.fn();
  renderActivities([spent(1), spent(2)], { hasMore: true, loadMore });

  await userEvent.click(
    screen.getByRole("button", { name: enMessages["load-more"] }),
  );

  assert.equal(loadMore.mock.calls.length, 1);
});

test("offers no next page once every entry is loaded", () => {
  renderActivities([spent(1), spent(2)]);
  assert.equal(
    screen.queryByRole("button", { name: enMessages["load-more"] }),
    null,
  );
});

test("keeps the loaded entries when a later page fails and retries that page", async () => {
  const loadMore = vi.fn();
  renderActivities([spent(1)], {
    hasMore: true,
    isError: true,
    isLoadMoreError: true,
    loadMore,
  });
  assert.equal(screen.getAllByRole("listitem").length, 1);
  await userEvent.click(
    screen.getByRole("button", { name: enMessages["try-again"] }),
  );
  assert.equal(loadMore.mock.calls.length, 1);
});

test("offers retry when the first activity page fails", async () => {
  const retry = vi.fn();
  renderActivities([], { isError: true, retry });
  await userEvent.click(
    screen.getByRole("button", { name: enMessages["try-again"] }),
  );
  assert.equal(retry.mock.calls.length, 1);
});

test("warns, in words, on a funding whose transaction the bank has since dropped", () => {
  renderActivities([spent(1, true)]);
  const item = screen.getByText(warning).closest("li");
  assert.ok(item, "the warning sits inside the activity entry it is about");
  assert.match(
    item.textContent ?? "",
    new RegExp(enMessages.goals["goal-activity-spent_from_goal"]),
  );
});

test("does not warn on fundings whose transaction still stands, or from a server without the flag", () => {
  renderActivities([spent(1, false), spent(2)]);
  assert.equal(screen.queryByText(warning), null);
  assert.equal(screen.getAllByRole("listitem").length, 2);
});

test("shows what was moved out as it was confirmed, never a cent more", () => {
  renderActivities([
    { ...spent(1), amount: 6.0068, type: "moved_out" },
    { ...spent(2), amount: 0.0068, type: "moved_out" },
    { ...spent(3), amount: 666.67, currencyCode: "JPY", type: "assigned" },
  ]);
  assert.ok(screen.getByText("\u2212€6.00"));
  assert.ok(screen.getByText("Less than €0.01"));
  assert.ok(screen.getByText("+¥666"));
});

test("shows the note that says what the money was for", () => {
  renderActivities([{ ...spent(1), note: "Flights to Porto" }]);
  const item = screen.getByText("Flights to Porto").closest("li");
  assert.match(
    item?.textContent ?? "",
    new RegExp(enMessages.goals["goal-activity-spent_from_goal"]),
  );
});

test("offers to undo a payment still standing, in the goal's currency, and no other entry", async () => {
  const onUndoFunding = vi.fn();
  renderActivities(
    [
      { ...spent(1), currencyCode: "USD", goalTransactionFundingKey: 31 },
      // Undone already, and from a server that doesn't name the payment.
      { ...spent(2), goalTransactionFundingKey: null },
      spent(3),
    ],
    {},
    onUndoFunding,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Undo funding of $20.00" }),
  );
  assert.deepEqual(onUndoFunding.mock.calls, [
    [{ amount: "$20.00", goalTransactionFundingKey: 31 }],
  ]);
});

test("offers no undo to someone who can't change the goal", () => {
  renderActivities([{ ...spent(1), goalTransactionFundingKey: 31 }]);
  assert.equal(screen.queryByRole("button"), null);
});
