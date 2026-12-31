// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import BudgetsTable from "./BudgetsTable";

const h = vi.hoisted(() => ({
  desktop: false,
  viewer: false,
  householdLoading: false,
  push: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: h.push }),
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => h.desktop,
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer && !h.householdLoading,
  }),
}));
vi.mock("@/lib/api/budget/useEditBudget", () => ({
  default: () => ({ mutateAsync: h.edit }),
}));
vi.mock("@/lib/api/budget/useDeleteBudget", () => ({
  default: () => ({ mutateAsync: h.remove }),
}));

beforeAll(() => {
  // The menu and sheet use layout and pointer APIs that jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  h.desktop = false;
  h.viewer = false;
  h.householdLoading = false;
});

function budget(spent: number, planned: number, rolledOver: number): BudgetFull {
  return {
    budgetKey: 2,
    name: "Household",
    currencyCode: "EUR",
    month: 11,
    year: 2026,
    accounts: [],
    categories: [
      {
        category_key: 1,
        parent_category_name: "Food",
        child_category_name: null,
        category_budgeted_amount: planned,
        category_amount: spent,
        category_recurrency: null,
        category_icon: "",
        category_text_color: "",
        category_bg_color: "",
        category_is_system_category: false,
        child_category_icon: "",
        child_category_text_color: "",
        child_category_bg_color: "",
        category_rolled_over: rolledOver,
        category_rollover_enabled: true,
      },
    ],
    incomes: [],
    period: { firstDay: "2026-11-01", lastDay: "2026-11-30" },
    periodStartDay: 1,
    rolloverCarriesOverspend: true,
    rolloverComplete: true,
  };
}

function renderTable(budgets: BudgetFull[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...budgetMessages }}
      >
        <BudgetsTable budgets={budgets} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

function renderBudget(spent: number, planned: number, rolledOver: number) {
  renderTable([budget(spent, planned, rolledOver)]);
  return screen.getAllByRole("row").at(-1)?.textContent ?? "";
}

test("a budget's progress is its spending against plan plus carry", () => {
  assert.match(renderBudget(70, 100, 40), /50%/);
});

const barTransform = () =>
  document
    .querySelector('[role="progressbar"] > *')
    ?.getAttribute("style") ?? "";

/** The over-budget words, when anyone can see them. */
const visibleOverBudget = () =>
  screen
    .queryAllByText(commonMessages["over-budget"])
    .filter((element) => !element.classList.contains("sr-only")).length;

test.each([
  ["with spending", 40],
  ["before any spending", 0],
])(
  "a plan used up by a carried overspend says over budget in words, %s",
  (_label, spent) => {
    const row = renderBudget(spent, 100, -150);

    assert.doesNotMatch(row, /%/);
    assert.equal(visibleOverBudget(), 1);
    assert.match(barTransform(), /translateX\(-?0%\)/);
  },
);

test("with nothing available, a net refund within the limit leaves the bar empty", () => {
  const row = renderBudget(-60, 100, -150);

  assert.match(row, /—/);
  assert.doesNotMatch(row, new RegExp(commonMessages["over-budget"]));
  assert.match(barTransform(), /translateX\(-100%\)/);
});

test("a budget spent exactly to its plan is not over it", () => {
  const spent = 0.1 + 0.2;
  assert.ok(spent > 0.3);
  const row = renderBudget(spent, 0.3, 0);

  assert.match(row, /100%/);
  assert.doesNotMatch(row, new RegExp(commonMessages["over-budget"]));
});

test("spending past a carried surplus shows its share and over budget without a plan", () => {
  const row = renderBudget(80, 0, 50);

  assert.match(row, /160%/);
  assert.match(row, new RegExp(commonMessages["over-budget"]));
});

test("no plan and nothing carried in still says nothing is budgeted", () => {
  assert.match(
    renderBudget(80, 0, 0),
    new RegExp(commonMessages["budget-row-nothing-budgeted"]),
  );
});

for (const desktop of [false, true]) {
  const layout = desktop ? "desktop" : "phone";

  test(`the ${layout} menu edits or deletes the selected budget without opening its month`, async () => {
    h.desktop = desktop;
    const user = userEvent.setup();
    const first = budget(70, 100, 40);
    renderTable([
      first,
      { ...first, budgetKey: 8, name: "Travel", visibility: "personal" },
    ]);

    const menu = screen.getByRole("button", { name: /Open menu.*Travel/ });
    menu.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => assert.ok(document.activeElement === menu));
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const name = await screen.findByRole("textbox", { name: /^Name/ });
    assert.ok(name instanceof HTMLInputElement);
    assert.equal(name.value, "Travel");
    await user.clear(name);
    await user.type(name, "Trip");
    assert.equal(name.value, "Trip");
    await user.keyboard("{Escape}");
    await waitFor(() => assert.ok(document.activeElement === menu));

    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByRole("alertdialog", { name: /Travel/ });
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => assert.ok(document.activeElement === menu));
    assert.equal(h.edit.mock.calls.length, 0);
    assert.equal(h.remove.mock.calls.length, 0);
    assert.equal(h.push.mock.calls.length, 0);
    await user.click(screen.getByText("Travel"));
    assert.deepEqual(h.push.mock.calls, [["/budgets/8/2026/11"]]);
  });

  test(`a household viewer can still open the month on ${layout} without write actions`, async () => {
    h.desktop = desktop;
    h.viewer = true;
    const first = budget(70, 100, 40);
    renderTable([
      first,
      { ...first, budgetKey: 8, name: "Travel", visibility: "personal" },
    ]);
    assert.equal(
      screen.queryAllByRole("button", { name: /Open menu/ }).length,
      0,
    );
    await userEvent.click(screen.getByText("Household"));
    assert.deepEqual(h.push.mock.calls, [["/budgets/2/2026/11"]]);
  });

  test(`the ${layout} menu appears once the household allows it, without another column`, () => {
    h.desktop = desktop;
    const menus = () =>
      screen.queryAllByRole("button", { name: /Open menu/ }).length;
    const columns = () => screen.getAllByRole("columnheader").length;
    const shown = (access: Partial<typeof h>) => {
      cleanup();
      Object.assign(h, { viewer: false, householdLoading: false }, access);
      renderTable([budget(70, 100, 40)]);
      return { menus: menus(), columns: columns() };
    };

    const owner = shown({});
    const loading = shown({ householdLoading: true });
    const viewer = shown({ viewer: true });

    assert.equal(owner.menus, 1);
    assert.deepEqual(loading, { menus: 0, columns: owner.columns });
    assert.deepEqual(viewer, { menus: 0, columns: owner.columns - 1 });
  });
}
