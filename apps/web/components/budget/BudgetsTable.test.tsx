// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import BudgetsTable from "./BudgetsTable";

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => false,
}));
vi.mock("./BudgetEditModal", () => ({ default: () => null }));
vi.mock("./BudgetDeleteModal", () => ({ default: () => null }));

afterEach(cleanup);

function renderBudget(spent: number, planned: number, rolledOver: number) {
  const budget: BudgetFull = {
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
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...budgetMessages }}
    >
      <BudgetsTable budgets={[budget]} />
    </NextIntlClientProvider>,
  );
  return screen.getAllByRole("row").at(-1)?.textContent ?? "";
}

test("a budget's progress is its spending against plan plus carry", () => {
  assert.match(renderBudget(70, 100, 40), /50%/);
});

const barTransform = () =>
  (
    document.querySelector('[data-slot="progress-indicator"]') ??
    document.querySelector('[role="progressbar"] > *, [aria-hidden="true"] > *')
  )?.getAttribute("style") ?? "";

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
