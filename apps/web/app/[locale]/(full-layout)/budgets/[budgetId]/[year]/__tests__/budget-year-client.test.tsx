// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";

import commonMessages from "../../../../../../../messages/en/common.json";
import BudgetYearClient from "../budget-year-client";

/*
 * The year view compares the year to date with the full year. A year that has
 * not started has no year to date: only the full year is shown.
 */

vi.mock("@/components/budget/BudgetForecast", () => ({ default: () => null }));
vi.mock("@/components/budget/BudgetTable", () => ({ default: () => null }));

afterEach(cleanup);

const groceries = (spent: number, planned: number): BudgetCategory => ({
  child_category_name: "Groceries",
  parent_category_name: "Food",
  parent_category_key: 1,
  category_amount: spent,
  category_recurrency: "MONTHLY",
  category_budgeted_amount: planned,
  child_category_icon: "",
  child_category_text_color: "#fff",
  child_category_bg_color: "#000",
  category_is_system_category: false,
  category_icon: "",
  category_text_color: "#fff",
  category_bg_color: "#000",
  category_key: 2,
});

const yearData = (spent: number, planned: number) => ({
  budget: {
    budgetKey: 1,
    currencyCode: "EUR" as const,
    name: "Home",
    month: 1,
    year: 2027,
    accounts: [],
    categories: [groceries(spent, planned)],
    incomes: [],
  },
});

function renderYear(toDate: ReturnType<typeof yearData> | null) {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <BudgetYearClient
        budgetKey={1}
        year={2027}
        budgetCategoriesData={yearData(300, 1200)}
        budgetCategoriesUntilNowData={toDate}
      />
    </NextIntlClientProvider>,
  );
}

test("shows the year to date beside the full year", () => {
  renderYear(yearData(300, 200));

  assert.ok(screen.queryByText(commonMessages["year-to-date"]));
  assert.ok(screen.queryByText(commonMessages["full-year"]));
});

test("a year that has not started shows the full year only", () => {
  renderYear(null);

  assert.equal(screen.queryByText(commonMessages["year-to-date"]), null);
  assert.ok(screen.queryByText(commonMessages["full-year"]));
});
