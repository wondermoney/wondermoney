// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { goalActivityListQueryKey, goalQueryKey } from "@/lib/api/goals/keys";

import messages from "../../messages/en/common.json";
import UndoGoalFundingDialog from "./UndoGoalFundingDialog";

const state = vi.hoisted(() => ({
  remove: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("@/lib/api/api", () => ({ default: { delete: state.remove } }));
vi.mock("sonner", () => ({
  toast: { error: state.toastError, success: state.toastSuccess },
}));

let queryClient: QueryClient;
const onClose = vi.fn();
const isStale = (queryKey: readonly unknown[]) =>
  queryClient.getQueryState(queryKey)?.isInvalidated;

beforeEach(() => {
  vi.resetAllMocks();
  queryClient = new QueryClient();
  queryClient.setQueryData(goalQueryKey(4), {});
  queryClient.setQueryData(goalActivityListQueryKey(4), {});
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <UndoGoalFundingDialog
          amount="$20.00"
          goalKey={4}
          goalTransactionFundingKey={31}
          onClose={onClose}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
});
afterEach(cleanup);

const undo = () =>
  userEvent.click(screen.getByRole("button", { name: "Undo funding" }));

test("asks first, naming what the goal gets back", async () => {
  assert.ok(screen.getByText(/The goal gets \$20\.00 back/));
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(state.remove.mock.calls.length, 0);
  assert.equal(onClose.mock.calls.length, 1);
});

test("undoes that payment and reads the goal and its activity again", async () => {
  state.remove.mockResolvedValue({ data: {} });
  await undo();
  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.deepEqual(state.remove.mock.calls, [
    ["/v1/goals/4/fund-transaction/31"],
  ]);
  assert.equal(state.toastSuccess.mock.calls.length, 1);
  assert.equal(isStale(goalQueryKey(4)), true);
  assert.equal(isStale(goalActivityListQueryKey(4)), true);
});

test("without an answer says so and reads the activity, which tells whether it was undone", async () => {
  state.remove.mockRejectedValue(new Error("Network Error"));
  await undo();
  await waitFor(() => assert.equal(onClose.mock.calls.length, 1));
  assert.deepEqual(state.toastError.mock.calls, [
    [messages.goals["undo-funding-error"]],
  ]);
  assert.equal(state.toastSuccess.mock.calls.length, 0);
  assert.equal(isStale(goalActivityListQueryKey(4)), true);
});
