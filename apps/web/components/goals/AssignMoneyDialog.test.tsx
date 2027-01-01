// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { writePrivacyMode } from "@/lib/privacy/privacy-mode-store";

import messages from "../../messages/en/common.json";
import AssignMoneyDialog from "./AssignMoneyDialog";
import MoveGoalMoneyDialog from "./MoveGoalMoneyDialog";

const state = vi.hoisted(() => ({
  refetch: vi.fn(),
  save: vi.fn(),
  available: null as null | number,
  held: undefined as undefined | null | { amount: number; isComplete: boolean },
}));
vi.mock("@/lib/api/goals/useAvailableToAssign", () => ({
  default: () =>
    state.available === null
      ? { error: new Error("Offline"), isError: true, refetch: state.refetch }
      : {
          data: {
            availableToAssign: state.available,
            heldInBudget: state.held,
          },
        },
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
  state.held = undefined;
  writePrivacyMode(false);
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

const showAssign = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <AssignMoneyDialog goalKey={2} isOpen onOpenChange={vi.fn()} currencyCode="EUR" />
    </NextIntlClientProvider>,
  );
const incomplete = messages.goals["held-in-budget"].incomplete;

it("says what budget categories hold, and still lets all of the available amount be assigned", async () => {
  state.available = 500;
  state.held = { amount: 300, isComplete: true };
  showAssign();
  expect(document.body.textContent).toMatch(/hold €300\.00\..*still included in Available to assign/);
  expect(document.body.textContent).not.toContain(incomplete);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "500" } });
  fireEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() =>
    expect(state.save).toHaveBeenCalledWith(
      { amount: 500, currency: "EUR" },
      expect.any(Object),
    ),
  );
});

it.each([
  ["nothing is available", 0, 300, "€300.00"],
  ["less is available, by a cent as shown", 166.66, 166.6666, "€166.67"],
])("says that more is held than is available when %s", (_label, available, amount, shown) => {
  state.available = available;
  state.held = { amount, isComplete: true };
  showAssign();
  expect(document.body.textContent).toContain(`Budget categories already hold ${shown}, more than is available to assign.`);
  expect(document.body.textContent).not.toContain("still included");
});

it("still says the money is included when all that is available is held, as shown", () => {
  state.available = 166.67;
  state.held = { amount: 166.6666, isComplete: true };
  showAssign();
  expect(document.body.textContent).toMatch(/hold €166\.67\..*still included in Available to assign/);
});

it("marks an amount held that rests on incomplete spending, and hides it with the other amounts", () => {
  state.available = 500;
  state.held = { amount: 300, isComplete: false };
  showAssign();
  expect(document.body.textContent).toContain(incomplete);
  act(() => writePrivacyMode(true));
  expect(document.body.textContent).not.toMatch(/300|500/);
});

it.each([null, undefined])("says nothing about categories when the API gives %s", (held) => {
  state.available = 500;
  state.held = held;
  showAssign();
  expect(document.body.textContent).toContain("€500.00");
  expect(document.body.textContent).not.toContain("categories");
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
      { amount: action === "assign" ? 3503.16 : 3503.1668, currency: "EUR" },
      expect.any(Object),
    ),
  );
});

it.each([
  ["the whole yen of a goal in hundredths", "JPY", 666.67, "666", 666.67],
  ["part of a goal", "EUR", 6.0068, "5.99", 5.99],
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
    expect(state.save).toHaveBeenCalledWith({ amount, currency: currencyCode }, expect.any(Object)),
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
        { amount: 12.34, currency: "EUR" },
        expect.any(Object),
      ),
    );
  },
);

it.each([
  ["assigning", AssignMoneyDialog],
  ["moving out", MoveGoalMoneyDialog],
])("takes a note when %s, behind Add a note, and a blank one as none", async (_label, Dialog) => {
  state.available = 500;
  const dialog = (isOpen: boolean) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Dialog goalKey={2} isOpen={isOpen} onOpenChange={vi.fn()} availableAmount={500} currencyCode="EUR" />
    </NextIntlClientProvider>
  );
  const view = render(dialog(true));
  const note = () => screen.queryByRole<HTMLInputElement>("textbox", { name: messages.goals.note });
  expect(note()).toBeNull();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "10" } });
  fireEvent.click(screen.getByRole("button", { name: messages.goals["add-note"] }));
  expect(screen.getByText(messages.goals["note-readers"])).toBeTruthy();
  expect(document.activeElement).toBe(note());

  // A pasted one that is too long stays whole, and says so before anything is sent.
  const tooLong = messages.goals["note-too-long"].replace("{max}", "200").replace("{count}", "212");
  const pasted = `${"a".repeat(211)}b`;
  fireEvent.change(note()!, { target: { value: pasted } });
  expect(await screen.findByText(tooLong)).toBeTruthy();
  expect(note()!.value).toBe(pasted);
  fireEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() => expect(note()!.getAttribute("aria-invalid")).toBe("true"));
  expect(state.save).not.toHaveBeenCalled();
  // Spaces around it don't count.
  fireEvent.change(note()!, { target: { value: ` ${"a".repeat(200)} ` } });
  await waitFor(() => expect(screen.queryByText(tooLong)).toBeNull());

  fireEvent.change(note()!, { target: { value: "  Holiday pay " } });
  fireEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() => expect(state.save.mock.lastCall?.[0]).toEqual({ amount: 10, currency: "EUR", note: "Holiday pay" }));

  fireEvent.change(note()!, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: messages.submit }));
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2));
  expect(state.save.mock.lastCall?.[0]).toEqual({ amount: 10, currency: "EUR" });

  // The next time it opens, nothing of this note is left.
  fireEvent.change(note()!, { target: { value: "Flights" } });
  view.rerender(dialog(false));
  view.rerender(dialog(true));
  if (!note()) fireEvent.click(screen.getByRole("button", { name: messages.goals["add-note"] }));
  await waitFor(() => expect(note()!.value).toBe(""));
});
