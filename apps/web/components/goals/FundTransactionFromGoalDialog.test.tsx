// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Goal } from "@/lib/api/goals/types";

import messages from "../../messages/en/common.json";
import FundTransactionFromGoalDialog from "./FundTransactionFromGoalDialog";

const state = vi.hoisted(() => ({
  goals: [] as Goal[],
  error: null as Error | null,
  refetch: vi.fn(),
}));
vi.mock("@/lib/api/goals/useGoals", () => ({
  default: () => ({
    data: state.error ? undefined : { goals: state.goals },
    error: state.error,
    isError: state.error !== null,
    isPending: false,
    refetch: state.refetch,
  }),
}));
vi.mock("@/lib/api/goals/useFundGoalTransaction", () => ({
  default: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  state.goals = [];
  state.error = null;
  state.refetch.mockClear();
});

function dialog() {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <FundTransactionFromGoalDialog
        transactionKey={3}
        maxAmount={20}
        currencyCode="EUR"
        isOpen
        onOpenChange={vi.fn()}
      />
    </NextIntlClientProvider>
  );
}

test("keeps completed and archived goals out of the funding picker", () => {
  state.goals = [
    {
      goalKey: 1,
      name: "Reached goal",
      status: "completed",
      targetAmount: 100,
    },
    {
      goalKey: 2,
      name: "Archived goal",
      status: "archived",
      targetAmount: 100,
    },
  ];
  render(dialog());

  expect(
    screen.getByText(messages.goals["fund-transaction-no-goals"]),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: messages.goals["fund-transaction-submit"],
    }),
  ).toHaveProperty("disabled", true);
});

test("keeps the funding draft when a refresh reorders the goals", () => {
  state.goals = [
    { goalKey: 1, name: "Holiday", status: "active", targetAmount: 100 },
    { goalKey: 2, name: "Reserve", status: "active", targetAmount: 100 },
  ];
  const view = render(dialog());
  const amount = screen.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(amount, { target: { value: "12.5" } });
  expect(screen.getByRole("combobox").textContent).toBe("Holiday");

  state.goals = [...state.goals].reverse();
  view.rerender(dialog());

  expect(amount.value).toBe("12.5");
  expect(screen.getByRole("combobox").textContent).toBe("Holiday");
});

test("a failed goal lookup offers a retry without suggesting a new goal", async () => {
  state.error = new Error("Offline");
  render(dialog());

  expect(
    screen.queryByText(messages.goals["fund-transaction-no-goals"]),
  ).toBeNull();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: messages["try-again"] }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
