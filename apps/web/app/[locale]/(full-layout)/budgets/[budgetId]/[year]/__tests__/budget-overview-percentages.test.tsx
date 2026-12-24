// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";

import budgetMessages from "../../../../../../../messages/en/budget.json";
import commonMessages from "../../../../../../../messages/en/common.json";
import BudgetMonthClient from "../[month]/budget-month-client";
import BudgetYearClient from "../budget-year-client";

/*
 * What is left as a share of the plan. A plan of zero or less has no share:
 * the overview shows the amount alone.
 */

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/components/goals/GoalsBudgetSection", () => ({
  default: () => null,
}));
vi.mock("@/components/budget/BudgetForecast", () => ({ default: () => null }));
vi.mock("@/components/budget/BudgetTable", () => ({ default: () => null }));

afterEach(cleanup);

const messages = { ...commonMessages, ...budgetMessages };

const food = (
  spent: number,
  planned: number,
  rolledOver = 0,
): BudgetCategory => ({
  child_category_name: null,
  parent_category_name: "Food",
  category_amount: spent,
  category_recurrency: null,
  category_budgeted_amount: planned,
  child_category_icon: "",
  child_category_text_color: "",
  child_category_bg_color: "",
  category_is_system_category: false,
  category_icon: "",
  category_text_color: "",
  category_bg_color: "",
  category_key: 1,
  category_rolled_over: rolledOver,
  category_rollover_enabled: rolledOver !== 0,
});

const data = (category: BudgetCategory) => ({
  budget: {
    budgetKey: 1,
    currencyCode: "EUR" as const,
    name: "Home",
    month: 1,
    year: 2027,
    accounts: [],
    categories: [category],
    incomes: [],
    period: { firstDay: "2027-01-01", lastDay: "2027-01-31" },
    periodStartDay: 1,
  },
});

const rowText = (name: string) =>
  screen
    .getAllByRole("row")
    .find((row) => row.textContent?.startsWith(name))
    ?.textContent?.replace(/\s+/g, " ") ?? "";

function monthRow(category: BudgetCategory) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetMonthClient
        budgetKey={1}
        year={2027}
        month={1}
        budgetCategoriesData={{
          ...data(category),
          hasNextMonth: false,
          hasPreviousMonth: false,
        }}
        budgetCategoriesYearlyData={data(food(0, 0))}
      />
    </NextIntlClientProvider>,
  );
  assert.doesNotMatch(rowText(commonMessages.year), /%|NaN|∞/);
  return rowText(commonMessages.month);
}

test("a month with a plan shows what is left with its share", () => {
  assert.match(monthRow(food(40, 100)), /€60\.00 \(60%\)$/);
});

test("a month spent exactly to plan keeps its real 0%", () => {
  assert.match(monthRow(food(100, 100)), /€0\.00 \(0%\)$/);
});

test.each([
  ["nothing planned or spent", food(0, 0), /€0\.00$/],
  ["spending without a plan", food(40, 0), /−€40\.00$/],
  ["a carried overspend that uses up the plan", food(40, 100, -100), /−€40\.00$/],
  ["a carried overspend past the plan", food(40, 100, -150), /−€90\.00$/],
])("a month with %s shows the amount alone", (_label, category, expected) => {
  const row = monthRow(category);

  assert.match(row, expected);
  assert.doesNotMatch(row, /%|NaN|∞/);
});

test("a year without a plan shows the amounts alone", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetYearClient
        budgetKey={1}
        year={2027}
        budgetCategoriesData={data(food(0, 0))}
        budgetCategoriesUntilNowData={data(food(40, 0))}
      />
    </NextIntlClientProvider>,
  );

  assert.match(rowText(commonMessages["full-year"]), /€0\.00$/);
  assert.match(rowText(commonMessages["year-to-date"]), /−€40\.00$/);
});
