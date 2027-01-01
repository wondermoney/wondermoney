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

import type { Goal, GoalLeftToPayResponse } from "@/lib/api/goals/types";

import messages from "../../messages/en/common.json";
import FundTransactionFromGoalDialog from "./FundTransactionFromGoalDialog";

const state = vi.hoisted(() => ({
  goals: [] as Goal[],
  left: {
    data: undefined as GoalLeftToPayResponse | undefined,
    isFetched: true,
    isFetching: false,
  },
  readLeftAgain: vi.fn(),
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
vi.mock("@/lib/api/goals/useGoalLeftToPay", () => ({
  default: () => ({ ...state.left, refetch: state.readLeftAgain }),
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
  state.left = { data: undefined, isFetched: true, isFetching: false };
  state.readLeftAgain.mockClear();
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
  expect(
    screen.getByText("Only goals in EUR can fund this transaction."),
  ).toBeTruthy();
});

const inTwoCurrencies = [
  { currencyCode: "EUR", maxAmount: 90 },
  { currencyCode: "USD", maxAmount: 100 },
];

test("says which goals can pay when none of them can", () => {
  state.goals = [
    {
      goalKey: 1,
      name: "Pound savings",
      status: "active",
      targetAmount: 100,
      currencyCode: "GBP",
    },
  ];
  render(dialog(inTwoCurrencies));
  expect(
    screen.getByText("Only goals in EUR or USD can fund this transaction."),
  ).toBeTruthy();
  expect(
    screen.queryByText(messages.goals["fund-transaction-no-goals"]),
  ).toBeNull();
  expect(
    screen.getByRole("button", {
      name: messages.goals["fund-transaction-submit"],
    }),
  ).toHaveProperty("disabled", true);
});

test("asks for the amount in the goal's currency, up to the transaction's amount in it", async () => {
  state.goals = [
    {
      goalKey: 1,
      name: "Trip",
      status: "active",
      targetAmount: 100,
      currencyCode: "USD",
    },
  ];
  const user = userEvent.setup();
  render(dialog(inTwoCurrencies));
  expect(screen.getByRole("combobox").textContent).toBe("Trip · USD");
  const input = screen.getByRole("textbox", { name: /^Amount \(USD\)/ });
  const submit = screen.getByRole("button", {
    name: messages.goals["fund-transaction-submit"],
  });
  await user.type(input, "100.01");
  await user.click(submit);
  expect(
    await screen.findByText("Amount cannot exceed $100.00."),
  ).toBeTruthy();
  await user.clear(input);
  await user.type(input, "100");
  await user.click(submit);
  await waitFor(() => expect(state.fund).toHaveBeenCalledOnce());
  expect(state.fund.mock.calls[0]?.[0]).toEqual({
    amount: 100,
    transactionKey: 3,
  });
});

test.each([
  {
    code: "goal_funding_exceeds_transaction",
    details: { currency: "USD", max: "66.66" },
    says: "That is more than is left to fund. This goal can pay up to $66.66.",
  },
  {
    code: "goal_funding_exceeds_transaction",
    details: { currency: "USD", max: "0" },
    says: messages.goals["fund-transaction-nothing-left"],
  },
  {
    code: "goal_currency_not_payable",
    details: undefined,
    says: "This transaction has no amount in USD, so this goal can't fund it.",
  },
])("says why the server refused: $code, $details", async ({
  code,
  details,
  says,
}) => {
  state.goals = [
    {
      goalKey: 1,
      name: "Trip",
      status: "active",
      targetAmount: 100,
      currencyCode: "USD",
    },
  ];
  state.fund.mockRejectedValueOnce({
    response: { status: 400, data: { code, details } },
  });
  const user = userEvent.setup();
  render(dialog(inTwoCurrencies));
  await user.type(screen.getByRole("textbox"), "70");
  await user.click(
    screen.getByRole("button", {
      name: messages.goals["fund-transaction-submit"],
    }),
  );
  expect(await screen.findByText(says)).toBeTruthy();
  expect(state.readLeftAgain).toHaveBeenCalledTimes(
    code === "goal_funding_exceeds_transaction" ? 1 : 0,
  );
});

const trip: Goal = {
  goalKey: 1,
  name: "Trip",
  status: "active",
  targetAmount: 100,
  currencyCode: "USD",
};

test("shows what goals left of the expense, in the goal's currency", async () => {
  state.goals = [trip];
  state.left.data = {
    amounts: [
      { currency: "EUR", max: 29.99 },
      { currency: "USD", max: 33.33 },
    ],
    isComplete: true,
  };
  const user = userEvent.setup();
  render(dialog(inTwoCurrencies));
  expect(screen.getByText("Available to fund: $33.33")).toBeTruthy();
  await user.type(screen.getByRole("textbox"), "33.34");
  await user.click(
    screen.getByRole("button", {
      name: messages.goals["fund-transaction-submit"],
    }),
  );
  expect(await screen.findByText("Amount cannot exceed $33.33.")).toBeTruthy();
  expect(state.fund).not.toHaveBeenCalled();
});

test("shows all of the expense where what is left isn't known, and nothing before that", () => {
  state.goals = [trip];
  state.left.isFetched = false;
  state.left.isFetching = true;
  const view = render(dialog(inTwoCurrencies));
  expect(screen.queryByText(/Available to fund/)).toBeNull();

  state.left = { data: undefined, isFetched: true, isFetching: false };
  view.rerender(dialog(inTwoCurrencies));
  expect(screen.getByText("Available to fund: $100.00")).toBeTruthy();
});

test.each([
  ["goals already pay for all of it", true, "fund-transaction-paid"],
  ["nothing is left", false, "fund-transaction-nothing-left"],
] as const)("says that %s instead of offering the form", (_what, isComplete, text) => {
  state.goals = [trip];
  state.left.data = {
    amounts: [
      { currency: "EUR", max: 0 },
      { currency: "USD", max: 0 },
    ],
    isComplete,
  };
  render(dialog(inTwoCurrencies));
  expect(screen.getByText(messages.goals[text])).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: messages.goals["fund-transaction-submit"],
    }),
  ).toBeNull();
});

test("keeps the form, and what was typed, while it reads again what is left", async () => {
  state.goals = [trip];
  const view = render(dialog(inTwoCurrencies));
  await userEvent.setup().type(screen.getByRole("textbox"), "70");

  state.left.isFetching = true;
  view.rerender(dialog(inTwoCurrencies));
  expect(screen.getByRole("textbox")).toHaveProperty("value", "70");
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

  // What was typed is sent, and not the 6.0068 the goal holds.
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

function dialog(amounts = [{ currencyCode: "EUR", maxAmount: 10 }]) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <FundTransactionFromGoalDialog
        transactionKey={3}
        amounts={amounts}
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
