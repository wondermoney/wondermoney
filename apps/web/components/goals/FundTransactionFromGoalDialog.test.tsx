// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
  fund: vi.fn(),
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
  default: () => ({ mutateAsync: state.fund, isPending: false }),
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
  state.fund.mockClear();
});

test("keeps goals in a different currency out of the funding picker", () => {
  state.goals = [
    {
      goalKey: 1,
      name: "Dollar savings",
      status: "active",
      targetAmount: 100,
      currencyKey: { code: "USD" },
    },
    {
      goalKey: 2,
      name: "Euro savings",
      status: "active",
      targetAmount: 100,
      currencyCode: "EUR",
    },
  ];
  render(dialog());
  expect(screen.getByRole("combobox").textContent).toBe("Euro savings");
});

test("caps the amount at the goal balance and accepts a corrected amount", async () => {
  state.goals = [
    {
      goalKey: 1,
      name: "Reserve",
      status: "active",
      targetAmount: 100,
      summary: {
        assignedThisMonth: 6,
        availableAmount: 6.0068,
        fundedHistorically: 6,
        monthlyShortfall: null,
        progressPercentage: 6,
        remainingToTarget: 94,
        requiredMonthlyContribution: null,
        spentAmount: 0,
        status: "on_track",
      },
    },
  ];
  const user = userEvent.setup();
  render(dialog());
  const input = screen.getByRole("textbox");
  const submit = screen.getByRole("button", {
    name: messages.goals["fund-transaction-submit"],
  });
  await user.type(input, "7");
  await user.click(submit);
  expect(
    await screen.findByText(
      messages.goals["fund-transaction-amount-max"].replace("{amount}", "€6.00"),
    ),
  ).toBeTruthy();
  expect(state.fund).not.toHaveBeenCalled();

  await user.clear(input);
  await user.type(input, "5.9999");
  await user.click(submit);
  expect(await screen.findByText(messages["invalid-amount"])).toBeTruthy();
  expect(state.fund).not.toHaveBeenCalled();

  // The dialog doesn't know what other goals already paid: with €4.00 of the €10.00 funded, 6 is all
  // the API takes, so what was typed is sent and not the 6.0068 the goal holds.
  await user.clear(input);
  await user.type(input, "6");
  await user.click(submit);
  await waitFor(() =>
    expect(state.fund).toHaveBeenCalledWith(
      { amount: 6, transactionKey: 3 },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    ),
  );
});

function dialog() {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <FundTransactionFromGoalDialog
        transactionKey={3}
        maxAmount={10}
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
