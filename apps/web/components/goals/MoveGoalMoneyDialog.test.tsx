// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import MoveGoalMoneyDialog from "./MoveGoalMoneyDialog";

const { moveOut } = vi.hoisted(() => ({
  moveOut: vi.fn(async (_body: { amount: number; currency?: string }) => undefined),
}));
vi.mock("@/lib/api/goals/useMoveGoalMoneyOut", () => ({
  default: () => ({ isPending: false, mutateAsync: moveOut }),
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
  moveOut.mockClear();
  vi.unstubAllGlobals();
});

const open = (availableAmount: number, currencyCode: string) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MoveGoalMoneyDialog
        availableAmount={availableAmount}
        currencyCode={currencyCode}
        goalKey={1}
        isOpen
        onOpenChange={() => {}}
      />
    </NextIntlClientProvider>,
  );

it.each([
  [0.0068, "EUR", "Less than €0.01 is left in this goal."],
  [0.67, "JPY", "Less than ¥1 is left in this goal."],
  [0.0004, "KWD", "Less than KWD 0.001 is left in this goal."],
])(
  "empties a goal that holds only %s %s without asking for an amount",
  async (available, currency, text) => {
    open(available, currency);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", {
        name: messages.goals["move-money-rest-submit"],
      }),
    );
    expect(moveOut.mock.calls.map(([body]) => body)).toEqual([
      { amount: available, currency },
    ]);
  },
);

it.each([
  ["EUR", 300, "€300.00"],
  ["JPY", 666.67, "¥666"],
  ["KWD", 12.3459, "KWD 12.345"],
])(
  "shows what a goal in %s holds in its own currency",
  (currency, available, shown) => {
    open(available, currency);
    const label = screen.getByText(new RegExp(`^${messages.goals.available}`));
    expect(label.textContent?.replace(/\s+/g, " ")).toContain(shown);
  },
);

it("takes all of a goal when the amount it shows is typed", async () => {
  open(6.0068, "EUR");
  await userEvent.type(screen.getByRole("textbox"), "6");
  await userEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() =>
    expect(moveOut.mock.calls.map(([body]) => body)).toEqual([
      { amount: 6.0068, currency: "EUR" },
    ]),
  );
});
