// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import messages from "../../messages/en/common.json";
import AssignMoneyDialog from "./AssignMoneyDialog";
import MoveGoalMoneyDialog from "./MoveGoalMoneyDialog";

const state = vi.hoisted(() => ({
  refetch: vi.fn(),
  save: vi.fn(),
  available: null as null | number,
}));
vi.mock("@/lib/api/goals/useAvailableToAssign", () => ({
  default: () =>
    state.available === null
      ? { error: new Error("Offline"), isError: true, refetch: state.refetch }
      : { data: { availableToAssign: state.available } },
}));
vi.mock("@/lib/api/goals/useAssignGoalMoney", () => ({
  default: () => ({ mutateAsync: state.save }),
}));
vi.mock("@/lib/api/goals/useMoveGoalMoneyOut", () => ({
  default: () => ({ mutateAsync: state.save }),
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

afterEach(() => {
  cleanup();
  state.available = null;
  vi.clearAllMocks();
});

it("shows a retry and prevents assigning money when the available amount failed to load", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <AssignMoneyDialog goalKey={2} isOpen onOpenChange={vi.fn()} currencyCode="EUR" />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole<HTMLButtonElement>("button", { name: messages.submit }).disabled).toBe(true);
  expect(screen.queryByText(/Available to assign:.*0\.00/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: messages["try-again"] }));
  expect(state.refetch).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
});

it.each([
  ["assign", "goals.assign-money-insufficient"],
  ["move out", "goals.move-money-insufficient"],
])("never names a limit above what there is to %s", async (action) => {
  state.available = 3503.1668;
  const props = { goalKey: 2, isOpen: true, onOpenChange: vi.fn(), currencyCode: "EUR" };
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {action === "assign" ? (
        <AssignMoneyDialog {...props} />
      ) : (
        <MoveGoalMoneyDialog {...props} availableAmount={3503.1668} />
      )}
    </NextIntlClientProvider>,
  );
  const amount = screen.getByRole("textbox", { name: messages.goals.amount });
  const submit = screen.getByRole("button", { name: messages.submit });
  fireEvent.change(amount, { target: { value: "3503.17" } });
  fireEvent.click(submit);
  await screen.findByText(/€3,503\.16\D*$/, {
    selector: '[data-slot="form-message"], [id$="-form-item-message"]',
  });
  expect(document.body.textContent).not.toContain("3,503.17");
  expect(state.save).not.toHaveBeenCalled();
  fireEvent.change(amount, { target: { value: "3503.16" } });
  fireEvent.click(submit);
  // Moving the limit out empties the goal: 0.0068 left behind would keep it from being archived.
  await waitFor(() =>
    expect(state.save).toHaveBeenCalledWith(
      { amount: action === "assign" ? 3503.16 : 3503.1668 },
      expect.any(Object),
    ),
  );
});

it.each([
  ["the whole yen of a goal in hundredths", "JPY", 666.67, "666", 666.67],
  ["part of a goal", "EUR", 6.0068, "5.99", 5.99],
  ["what is less than a cent, typed in full", "EUR", 0.0068, "0.0068", 0.0068],
])("moves out %s", async (_label, currencyCode, available, typed, amount) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <MoveGoalMoneyDialog
        goalKey={2}
        isOpen
        onOpenChange={vi.fn()}
        currencyCode={currencyCode}
        availableAmount={available}
      />
    </NextIntlClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox"), { target: { value: typed } });
  fireEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() =>
    expect(state.save).toHaveBeenCalledWith({ amount }, expect.any(Object)),
  );
});

it.each(["assign", "move out"])(
  "takes no more decimals than the currency has to %s",
  async (action) => {
    state.available = 100;
    const props = {
      goalKey: 2,
      isOpen: true,
      onOpenChange: vi.fn(),
      currencyCode: "EUR",
    };
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        {action === "assign" ? (
          <AssignMoneyDialog {...props} />
        ) : (
          <MoveGoalMoneyDialog {...props} availableAmount={100} />
        )}
      </NextIntlClientProvider>,
    );
    const amount = screen.getByRole("textbox", { name: messages.goals.amount });
    const submit = screen.getByRole("button", { name: messages.submit });
    fireEvent.change(amount, { target: { value: "12.3399" } });
    fireEvent.click(submit);

    expect(await screen.findByText(messages["invalid-amount"])).toBeTruthy();
    expect(state.save).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: "12.34" } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(state.save).toHaveBeenCalledWith(
        { amount: 12.34 },
        expect.any(Object),
      ),
    );
  },
);
