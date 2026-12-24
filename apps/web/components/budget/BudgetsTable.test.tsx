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

test("a plan used up by a carried overspend is over budget, with no percentage", () => {
  const row = renderBudget(40, 100, -150);

  assert.doesNotMatch(row, /%/);
  assert.match(row, /—/);
  assert.match(row, new RegExp(commonMessages["over-budget"]));
});
