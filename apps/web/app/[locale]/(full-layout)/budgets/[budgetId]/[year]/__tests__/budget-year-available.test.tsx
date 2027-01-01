// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import { BudgetYearSummary } from "@/components/budget/BudgetYearSummary";
import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import {
  setStoredPrivacyMode,
  WithPrivacyMode,
} from "@/lib/privacy/privacy-test-utils";

import budgetMessages from "../../../../../../../messages/en/budget.json";
import commonMessages from "../../../../../../../messages/en/common.json";
import BudgetYearClient from "../budget-year-client";

/*
 * A year may spend its plans, what the year before carried in, and the
 * adjustments of its months. What is left and the share spent use that
 * amount; Planned and the planned result stay the plan's.
 */

vi.mock("@/components/budget/BudgetForecast", () => ({ default: () => null }));
vi.mock("@/lib/api/budget/useDeleteBudgetCategory", () => ({
  default: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => false,
}));

afterEach(() => {
  cleanup();
  setStoredPrivacyMode(false);
});

const messages = { ...commonMessages, ...budgetMessages };

interface Figures {
  planned: number;
  spent: number;
  rolledOver?: number;
  adjustment?: number;
}

const rows = ({ planned, spent, rolledOver, adjustment }: Figures) => {
  const shared = {
    parent_category_name: "Fun",
    category_amount: spent,
    category_budgeted_amount: planned,
    child_category_icon: "",
    child_category_text_color: "",
    child_category_bg_color: "",
    category_is_system_category: false,
    category_icon: "",
    category_text_color: "",
    category_bg_color: "",
    category_rolled_over: rolledOver,
    category_adjustment: adjustment,
  };
  return [
    { ...shared, child_category_name: null, category_key: 1, category_recurrency: null },
    { ...shared, child_category_name: "Travel", parent_category_key: 1, category_key: 2, category_recurrency: "MONTHLY" },
  ] satisfies BudgetCategory[];
};

const yearData = (figures: Figures, rolloverComplete?: boolean) => ({
  budget: {
    budgetKey: 1,
    currencyCode: "EUR" as const,
    name: "Home",
    month: 1,
    year: 2026,
    accounts: [],
    categories: rows(figures),
    incomes: [],
  },
  rolloverComplete,
});

function renderYear(
  year: ReturnType<typeof yearData>,
  toDate: ReturnType<typeof yearData> | null = null,
  hidden = false,
) {
  setStoredPrivacyMode(hidden);
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WithPrivacyMode hidden={hidden}>
        <BudgetYearClient
          budgetKey={1}
          year={2026}
          budgetCategoriesData={year}
          budgetCategoriesUntilNowData={toDate}
        />
      </WithPrivacyMode>
    </NextIntlClientProvider>,
  );
  return (container.textContent ?? "").replace(/\s+/g, " ");
}

const overviewRow = (name: string) =>
  screen
    .getAllByRole("row")
    .find((row) => row.textContent?.startsWith(name))
    ?.textContent?.replace(/\s+/g, " ") ?? "";

test("an adjustment counts in what the year has left, and not in its plan or planned result", () => {
  const page = renderYear(yearData({ planned: 50, adjustment: 400, spent: 90 }));

  assert.match(page, /€360\.00left to spend in 2026/);
  assert.match(page, /20% of the available amount spent/);
  assert.match(page, /Planned€50\.00Adjustments€400\.00/);
  assert.match(page, /Yearly result planned−€50\.00/);
  assert.match(page, /\+€400\.00 adjustment/);
  assert.doesNotMatch(page, /Carried in|over plan/);
  assert.equal(screen.queryAllByText(commonMessages["over-budget"]).length, 0);
});

test("money taken out of what the year before left doesn't put the year over its plan", () => {
  const page = renderYear(
    yearData({ planned: 600, rolledOver: 400, adjustment: -300, spent: 600 }),
    yearData({ planned: 50, rolledOver: 400, adjustment: -300, spent: 50 }),
  );

  assert.match(page, /€100\.00left to spend in 2026/);
  assert.match(page, /Carried in€400\.00Adjustments−€300\.00/);
  assert.match(page, /\+€400\.00 from 2025/);
  assert.match(overviewRow(commonMessages["year-to-date"]), /€100\.00 \(67%\)$/);
  assert.match(overviewRow(commonMessages["full-year"]), /€100\.00 \(14%\)$/);
});

test("an overspend carried in lowers what the year may spend and names its year", () => {
  const page = renderYear(yearData({ planned: 600, rolledOver: -40, spent: 580 }));

  assert.match(page, /€20\.00over plan in 2026/);
  assert.match(page, /−€40\.00 overspent in 2025/);
});

test("a year with neither shows no line for them", () => {
  const page = renderYear(yearData({ planned: 600, spent: 90 }));

  assert.match(page, /€510\.00left to spend in 2026/);
  assert.match(page, /15% of the plan spent/);
  assert.doesNotMatch(page, /Carried in|Adjustments|adjustment|from 2025/);
});

test("adjustments and carries that cancel out show no line", () => {
  // Added up as doubles these leave a sliver of a cent below zero.
  const cancelled = -150.3 + 100.1 + 50.2;
  assert.notEqual(cancelled, 0);
  const page = renderYear(
    yearData({ planned: 600, rolledOver: cancelled, adjustment: cancelled, spent: 90 }),
  );

  assert.match(page, /€510\.00left to spend in 2026/);
  assert.doesNotMatch(page, /Carried in|Adjustments|adjustment|2025/);
});

test("says when the amount carried in may be too high", () => {
  const note = budgetMessages.budgetPage["rollover-incomplete-month"];
  renderYear(yearData({ planned: 600, rolledOver: 40, spent: 0 }, false));
  assert.ok(screen.getByText(note));
  cleanup();

  renderYear(yearData({ planned: 600, rolledOver: 40, spent: 0 }, true));
  assert.equal(screen.queryByText(note), null);
});

test("hidden amounts hide what was carried in and the adjustments", () => {
  const page = renderYear(
    yearData({ planned: 600, rolledOver: 421, adjustment: -317, spent: 90 }),
    null,
    true,
  );

  assert.match(page, /Carried in/);
  assert.doesNotMatch(page, /421|317/);
});

test("the year beside a month measures what is left the same way", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetYearSummary
        year={2026}
        planned={50}
        rolledOver={0}
        adjustment={400}
        spent={90}
        currency="EUR"
      />
    </NextIntlClientProvider>,
  );

  assert.match(container.textContent ?? "", /80% left.*Adjustments€400\.00Left€360\.00$/);
});
