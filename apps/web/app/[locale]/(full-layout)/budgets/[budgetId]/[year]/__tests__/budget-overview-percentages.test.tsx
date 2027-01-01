// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";

import budgetMessages from "../../../../../../../messages/en/budget.json";
import commonMessages from "../../../../../../../messages/en/common.json";
import BudgetMonthClient from "../[month]/budget-month-client";
import BudgetYearClient from "../budget-year-client";

/*
 * Spending and what is left as shares of the plan. A plan of zero or less has
 * no share: the amounts show alone.
 */

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/lib/household/useIsHouseholdViewer", () => ({
  useIsHouseholdViewer: () => false,
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({ viewer: false, canWrite: true }),
}));
vi.mock("@/components/goals/GoalsBudgetSection", () => ({
  default: () => null,
}));
vi.mock("@/components/budget/BudgetIncomeSection", () => ({
  BudgetIncomeSection: () => null,
  OverIncomeWarning: () => null,
}));
vi.mock("@/components/budget/BudgetMove", () => ({
  BudgetMoveProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/budget/BudgetForecast", () => ({ default: () => null }));
const access = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => access,
}));
vi.mock("@/components/budget/BudgetTable", () => ({
  default: ({ noActions }: { noActions?: boolean }) =>
    noActions ? null : <button>Category actions</button>,
}));

// January 2027 is still to come: in the running month the page also says how much of it has passed.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-15T12:00:00"), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  access.canWrite = true;
});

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

function renderMonth(category: BudgetCategory, year = food(0, 0)) {
  const { container } = render(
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
        budgetCategoriesYearlyData={data(year)}
      />
    </NextIntlClientProvider>,
  );
  return container.textContent ?? "";
}

test.each([true, false])("monthly category actions follow household write access (%s)", (canWrite) => {
  access.canWrite = canWrite;
  renderMonth(food(40, 100));
  assert.equal(!!screen.queryByRole("button", { name: "Category actions" }), canWrite);
});

test("a month with a plan shows how much of it is spent", () => {
  assert.match(renderMonth(food(40, 100)), /40% of the plan spent/);
});

test("the year beside it shows what is left with its share", () => {
  renderMonth(food(0, 0), food(40, 100));
  const year = screen.getByRole("region", { name: "All of 2027" }).textContent;

  assert.match(year ?? "", /60% left/);
  assert.match(year ?? "", /€60\.00$/);
});

test.each([
  ["nothing planned or spent", food(0, 0), /€0\.00left to spend/],
  ["spending without a plan", food(40, 0), /€40\.00over plan/],
  ["a carried overspend that uses up the plan", food(40, 100, -100), /€40\.00over plan/],
  ["a carried overspend past the plan", food(40, 100, -150), /€90\.00over plan/],
])("a month with %s shows the amount alone", (_label, category, expected) => {
  const page = renderMonth(category);

  assert.match(page, expected);
  assert.doesNotMatch(page, /%|NaN|∞/);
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
