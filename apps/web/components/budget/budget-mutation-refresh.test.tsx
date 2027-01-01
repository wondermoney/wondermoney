// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import budgetMessages from "../../messages/en/budget.json";
import enMessages from "../../messages/en/common.json";
import BudgetDeleteModal from "./BudgetDeleteModal";
import BudgetEditModal from "./BudgetEditModal";

/*
 * The budgets overview renders its rows from Server Component props, which a
 * client-cache invalidation never reaches. Renaming or deleting a budget has to
 * refresh the route too, or the overview keeps showing the old row.
 */

const h = vi.hoisted(() => ({
  refresh: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn().mockResolvedValue(undefined),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  toastDismiss: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: {
    dismiss: h.toastDismiss,
    error: h.toastError,
    warning: h.toastWarning,
  } }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock("@/lib/api/budget/useEditBudget", () => ({
  default: () => ({
    mutateAsync: h.edit,
  }),
}));
vi.mock("@/lib/api/budget/useDeleteBudget", () => ({
  default: () => ({
    mutateAsync: h.remove,
  }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Radix Select reads these, which jsdom lacks.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  h.refresh.mockClear();
  h.edit.mockReset();
  h.remove.mockClear();
  h.toastError.mockClear();
  h.toastWarning.mockClear();
  h.toastDismiss.mockClear();
});

function renderWithClient(node: React.ReactNode) {
  const client = new QueryClient();
  const invalidated: unknown[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters?: Parameters<typeof original>[0]) => {
    invalidated.push(filters?.queryKey);
    return original(filters);
  }) as typeof client.invalidateQueries;
  const tree = (content: React.ReactNode) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ ...enMessages, ...budgetMessages }}>
        {content}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(tree(node));
  return Object.assign(invalidated, {
    rerender: (content: React.ReactNode) => rerender(tree(content)),
  });
}

const touchesBudgetList = (keys: unknown[]) =>
  keys.some((key) => Array.isArray(key) && key[0] === "budgets-full");

test("renaming a budget refreshes the route-backed overview and closes the sheet", async () => {
  const onOpenChange = vi.fn();
  const invalidated = renderWithClient(
    <BudgetEditModal isOpen onOpenChange={onOpenChange} budgetName="Home" budgetKey={4} />,
  );

  const name = screen.getByRole("textbox", { name: /^Name/ });
  await userEvent.clear(name);
  await userEvent.type(name, "House");
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.deepEqual(h.edit.mock.calls, [[{ budgetKey: 4, name: "House" }]]);
  assert.equal(h.refresh.mock.calls.length, 1);
  assert.ok(touchesBudgetList(invalidated));
});

test("a failed save keeps the draft open so the name can be retried", async () => {
  const onOpenChange = vi.fn();
  h.edit.mockRejectedValueOnce({ response: { status: 422 } });
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={onOpenChange}
      budgetName="Home"
      budgetKey={4}
    />,
  );
  const name = screen.getByRole<HTMLInputElement>("textbox", { name: /^Name/ });
  await userEvent.clear(name);
  await userEvent.type(name, "House");
  const save = screen.getByRole("button", { name: enMessages.save });
  await userEvent.click(save);

  await vi.waitFor(() =>
    assert.deepEqual(h.toastError.mock.calls, [[enMessages["server-error"]]]),
  );
  assert.equal(name.value, "House");
  assert.equal(onOpenChange.mock.calls.length, 0);
  assert.equal(h.refresh.mock.calls.length, 0);

  await userEvent.click(save);
  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.deepEqual(h.edit.mock.calls[1], [{ budgetKey: 4, name: "House" }]);
});

test.each([
  ["a dropped connection", new Error("Network Error")],
  ["a server error", { response: { status: 502 } }],
])("after %s, a change that was taken back is sent until it is answered", async (_what, error) => {
  const onOpenChange = vi.fn();
  h.edit
    .mockRejectedValueOnce(error)
    .mockRejectedValueOnce({ response: { status: 422 } })
    .mockResolvedValue(undefined);
  const invalidated = renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={onOpenChange}
      budgetName="Home"
      budgetDescription="Ours"
      budgetKey={4}
      countsGoals={false}
      visibility="household"
    />,
  );
  const name = screen.getByRole("textbox", { name: /^Name/ });
  const description = screen.getByRole("textbox", { name: /^Description/ });
  const switches = screen.getAllByRole("switch");
  const save = screen.getByRole("button", { name: enMessages.save });
  const fill = async (nameText: string, descriptionText: string) => {
    await userEvent.clear(name);
    await userEvent.type(name, nameText);
    await userEvent.clear(description);
    await userEvent.type(description, descriptionText);
    for (const toggle of switches) await userEvent.click(toggle);
  };
  await fill("House", "Mine");
  await userEvent.click(save);
  await vi.waitFor(() =>
    assert.deepEqual(h.toastWarning.mock.calls, [
      [
        enMessages.saveUnconfirmed.title,
        {
          description: enMessages.saveUnconfirmed.repeatable,
          id: "budget-save-unconfirmed-4",
        },
      ],
    ]),
  );
  assert.equal(h.toastError.mock.calls.length, 0);
  // It may have been saved, so what is behind the sheet is read again. Not the page itself: with the
  // server down it would fail and take the sheet, and what was typed, with it.
  assert.ok(touchesBudgetList(invalidated));
  assert.equal(h.refresh.mock.calls.length, 0);

  await fill("Home", "Ours");
  const asOpened = {
    budgetKey: 4,
    name: "Home",
    description: "Ours",
    rolloverCarriesOverspend: true,
    countsGoals: false,
  };
  await userEvent.click(save);
  await vi.waitFor(() => assert.equal(h.toastError.mock.calls.length, 1));
  assert.equal(h.toastDismiss.mock.calls.length, 0);
  assert.equal(onOpenChange.mock.calls.length, 0);
  await userEvent.click(save);
  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.deepEqual(h.edit.mock.calls.slice(1), [[asOpened], [asOpened]]);
  assert.deepEqual(h.toastDismiss.mock.calls, [["budget-save-unconfirmed-4"]]);
  assert.equal(h.refresh.mock.calls.length, 1);
});

test.each([
  ["after a lost answer reads the page again", new Error("Network Error"), 1],
  ["after a refusal does not", { response: { status: 422 } }, 0],
])("closing the sheet %s", async (_what, error, refreshes) => {
  const onOpenChange = vi.fn();
  h.edit.mockRejectedValueOnce(error);
  renderWithClient(
    <BudgetEditModal isOpen onOpenChange={onOpenChange} budgetName="Home" budgetKey={4} />,
  );
  await userEvent.type(screen.getByRole("textbox", { name: /^Name/ }), "s");
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));
  await vi.waitFor(() =>
    assert.equal(
      h.toastWarning.mock.calls.length + h.toastError.mock.calls.length,
      1,
    ),
  );
  assert.equal(h.refresh.mock.calls.length, 0);
  await userEvent.keyboard("{Escape}");
  assert.deepEqual(onOpenChange.mock.calls, [[false]]);
  assert.equal(h.refresh.mock.calls.length, refreshes);
});

test("the budget name must have a non-whitespace character", async () => {
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={vi.fn()}
      budgetName="Home"
      budgetKey={4}
    />,
  );
  const name = screen.getByRole("textbox", { name: /^Name/ });
  await userEvent.clear(name);
  await userEvent.type(name, "   ");
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  assert.ok(await screen.findByText(enMessages["invalid-name"]));
  assert.equal(h.edit.mock.calls.length, 0);
});

test("turning off carried overspending sends only that change", async () => {
  const onOpenChange = vi.fn();
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={onOpenChange}
      budgetName="Home"
      budgetKey={4}
      rolloverCarriesOverspend
    />,
  );

  const toggle = screen.getByRole("switch", {
    name: enMessages["budget-rollover-carries-overspend"],
  });
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  await userEvent.click(toggle);
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.deepEqual(h.edit.mock.calls, [
    [{ budgetKey: 4, rolloverCarriesOverspend: false }],
  ]);
});

test("changing the day the budget month starts on sends only that change", async () => {
  const onOpenChange = vi.fn();
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={onOpenChange}
      budgetName="Home"
      budgetKey={4}
      periodStartDay={1}
    />,
  );

  const startDay = screen.getByRole("combobox", {
    name: enMessages["budget-period-start-day"],
  });
  await userEvent.click(startDay);
  await userEvent.click(await screen.findByRole("option", { name: "Day 25" }));
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.deepEqual(h.edit.mock.calls, [
    [{ budgetKey: 4, periodStartDay: 25 }],
  ]);
});

test.each([
  ["changed", " Food and home ", "Food and home"],
  ["emptied", "", ""],
])("a description %s is sent on its own", async (_label, typed, sent) => {
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={() => {}}
      budgetName="Home"
      budgetKey={4}
      budgetDescription="Food"
    />,
  );
  const description = screen.getByRole("textbox", {
    name: enMessages.description,
  });
  await userEvent.clear(description);
  if (typed) await userEvent.type(description, typed);
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() =>
    assert.deepEqual(h.edit.mock.calls, [
      [{ budgetKey: 4, description: sent }],
    ]),
  );
});

test("only a household budget with a choice offers to count goals, and saves it alone", async () => {
  const label = budgetMessages.budgetGoals.setting;
  const base = { isOpen: true, onOpenChange: () => {}, budgetKey: 4, budgetName: "Home" };
  for (const props of [
    {},
    { countsGoals: true, countsGoalsAutomatically: true },
    { countsGoals: false, countsGoalsAutomatically: false, visibility: "personal" as const },
  ]) {
    renderWithClient(<BudgetEditModal {...base} {...props} />);
    assert.equal(screen.queryByRole("switch", { name: label }), null);
    cleanup();
  }

  renderWithClient(
    <BudgetEditModal {...base} countsGoals={false} countsGoalsAutomatically={false} visibility="household" />,
  );
  await userEvent.click(screen.getByRole("switch", { name: label }));
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() =>
    assert.deepEqual(h.edit.mock.calls, [[{ budgetKey: 4, countsGoals: true }]]),
  );
});

test("a change read again while the sheet is open is not sent back as it was", async () => {
  const sheet = (budget: {
    budgetDescription: string;
    budgetName: string;
    periodStartDay: number;
    rolloverCarriesOverspend: boolean;
  }) => (
    <BudgetEditModal isOpen onOpenChange={() => {}} budgetKey={4} {...budget} />
  );
  const { rerender } = renderWithClient(
    sheet({
      budgetName: "Home",
      budgetDescription: "Food",
      periodStartDay: 1,
      rolloverCarriesOverspend: true,
    }),
  );
  rerender(
    sheet({
      budgetName: "House",
      budgetDescription: "Food and bills",
      periodStartDay: 25,
      rolloverCarriesOverspend: true,
    }),
  );
  await userEvent.click(
    screen.getByRole("switch", {
      name: enMessages["budget-rollover-carries-overspend"],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() =>
    assert.deepEqual(h.edit.mock.calls, [
      [{ budgetKey: 4, rolloverCarriesOverspend: false }],
    ]),
  );
});

test("saving without a change asks the API for nothing", async () => {
  const onOpenChange = vi.fn();
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={onOpenChange}
      budgetName="Home"
      budgetKey={4}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await vi.waitFor(() => assert.deepEqual(onOpenChange.mock.calls, [[false]]));
  assert.equal(h.edit.mock.calls.length, 0);
});

test("a description over 500 characters is refused in the form", async () => {
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={() => {}}
      budgetName="Home"
      budgetKey={4}
    />,
  );
  await userEvent.click(
    screen.getByRole("textbox", { name: enMessages.description }),
  );
  await userEvent.paste("a".repeat(501));
  await userEvent.click(screen.getByRole("button", { name: enMessages.save }));

  await screen.findByText("Use 500 characters or fewer.");
  assert.equal(h.edit.mock.calls.length, 0);
});

test("the start day offers only days every month has, 1 to 28", async () => {
  renderWithClient(
    <BudgetEditModal
      isOpen
      onOpenChange={() => {}}
      budgetName="Home"
      budgetKey={4}
      periodStartDay={25}
    />,
  );

  const startDay = screen.getByRole("combobox", {
    name: enMessages["budget-period-start-day"],
  });
  assert.match(startDay.textContent ?? "", /Day 25/);
  await userEvent.click(startDay);
  const options = await screen.findAllByRole("option");
  assert.equal(options.length, 28);
  assert.equal(options[0].textContent, "Day 1");
  assert.equal(options.at(-1)?.textContent, "Day 28");
});

test("deleting a budget refreshes the route-backed overview and closes the dialog", async () => {
  const closeModal = vi.fn();
  const invalidated = renderWithClient(
    <BudgetDeleteModal isOpen closeModal={closeModal} budgetName="Home" budgetKey={4} />,
  );

  await userEvent.click(screen.getByRole("button", { name: enMessages.delete }));

  await vi.waitFor(() => assert.equal(closeModal.mock.calls.length, 1));
  assert.deepEqual(h.remove.mock.calls, [[{ budgetKey: 4 }]]);
  assert.equal(h.refresh.mock.calls.length, 1);
  assert.ok(touchesBudgetList(invalidated));
});
