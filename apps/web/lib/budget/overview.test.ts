import assert from "node:assert/strict";

import { test } from "vitest";

import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import { convertBudgetTemplatesIntoRows } from "@/lib/utils/budget";

import { budgetsTotals, closestToLimit, isUnplanned } from "./overview";

let nextKey = 100;
const line = (
  parent: string,
  child: string | null,
  spent: number,
  planned: number,
): BudgetCategory => ({
  category_key: nextKey++,
  parent_category_name: parent,
  child_category_name: child,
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
});

const budget = (overrides: Partial<BudgetFull> = {}): BudgetFull => ({
  budgetKey: 1,
  name: "Home",
  currencyCode: "EUR",
  month: 11,
  year: 2026,
  accounts: [{ accountKey: 1, accountName: "Current" }],
  categories: [line("Food", null, 40, 100)],
  incomes: [],
  period: { firstDay: "2026-11-01", lastDay: "2026-11-30" },
  periodStartDay: 1,
  rolloverCarriesOverspend: true,
  rolloverComplete: true,
  ...overrides,
});

const other = (overrides: Partial<BudgetFull> = {}) =>
  budget({
    budgetKey: 2,
    accounts: [{ accountKey: 2, accountName: "Savings" }],
    ...overrides,
  });

test("budgets over the same days, in one currency and with accounts of their own add up", () => {
  assert.deepEqual(budgetsTotals([budget(), other()]), {
    planned: 200,
    available: 200,
    spent: 80,
  });
});

test.each([
  ["watch the same account", { accounts: budget().accounts }],
  ["are in different currencies", { currencyCode: "USD" as const }],
  [
    "cover different days",
    { period: { firstDay: "2026-10-25", lastDay: "2026-11-24" } },
  ],
])("budgets that %s have no total", (_label, overrides) => {
  assert.equal(budgetsTotals([budget(), other(overrides)]), null);
});

test("a subcategory past its plan comes first, though its parent has room", () => {
  const lines = closestToLimit(
    [
      budget({
        categories: [
          line("Food", null, 130, 300),
          line("Food", "Groceries", 20, 200),
          line("Food", "Restaurants", 110, 100),
          line("Services", null, 90, 100),
          line("Travel", null, 0, 100),
        ],
      }),
    ],
    4,
  );

  assert.deepEqual(
    lines.map(({ row, over }) => [row.name, over]),
    [
      ["Restaurants", true],
      ["Services", false],
      ["Groceries", false],
    ],
  );
});

test("a category is unplanned only when nothing under it is planned or spent", () => {
  const [empty, spent] = convertBudgetTemplatesIntoRows([
    line("Travel", null, 0, 0),
    line("Travel", "Flights", 0, 0),
    line("Fun", null, 0, 0),
    line("Fun", "Cinema", 12, 0),
  ]);

  assert.equal(isUnplanned(empty), true);
  assert.equal(isUnplanned(spent), false);
  assert.equal(isUnplanned({ ...empty, adjustment: 400 }), false);
});
