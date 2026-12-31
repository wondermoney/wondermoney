// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type AxiosResponse } from "axios";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { BudgetCategory } from "@/lib/api/budget/useBudgetTemplateByYearAndMonth";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import BudgetMonthClient from "../../app/[locale]/(full-layout)/budgets/[budgetId]/[year]/[month]/budget-month-client";
import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";

/*
 * Adding a category from a budget's month page. The server adds it from the budget month today is
 * in, so that month decides what can still be added, whichever month is on screen.
 */

const h = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  refresh: vi.fn(),
  viewer: false,
  householdLoading: false,
}));

vi.mock("@/lib/api/api", () => ({ default: { get: h.get, post: h.post } }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useRouter: () => ({ push: () => {}, refresh: h.refresh }),
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer && !h.householdLoading,
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/activation/MilestoneNotice", () => ({
  FirstBudgetNotice: () => null,
}));
vi.mock("@/components/goals/GoalsBudgetSection", () => ({
  default: () => null,
}));
vi.mock("@/components/budget/BudgetIncomeSection", () => ({
  BudgetIncomeSection: () => null,
  OverIncomeWarning: () => null,
}));
vi.mock("@/components/budget/BudgetTable", () => ({ default: () => null }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.get.mockReset();
  h.post.mockReset();
  h.refresh.mockReset();
  h.viewer = false;
  h.householdLoading = false;
});

const row = (key: number, parent: string, child: string | null) =>
  ({
    category_key: key,
    parent_category_name: parent,
    child_category_name: child,
    category_amount: 0,
    category_budgeted_amount: 100,
    category_recurrency: "MONTHLY",
    category_is_system_category: false,
    category_icon: "",
    category_text_color: "",
    category_bg_color: "",
    child_category_icon: "",
    child_category_text_color: "",
    child_category_bg_color: "",
  }) satisfies BudgetCategory;

const child = (categoryKey: number, name: string) => ({
  categoryKey,
  name,
  bgColor: "#99f6e4",
  textColor: "#000000",
  icon: "",
  isSystemCategory: false,
});
const categories = [
  {
    ...child(1, "Food"),
    childCategory: [child(2, "Groceries"), child(3, "Eating out")],
  },
  { ...child(4, "Home"), childCategory: [child(5, "Rent")] },
];

const month = (
  rows: BudgetCategory[],
  year = 2026,
  monthNumber = 11,
  currencyCode: SupportedCurrencyCodes = "EUR",
) => ({
  hasNextMonth: true,
  hasPreviousMonth: true,
  budget: {
    budgetKey: 7,
    currencyCode,
    name: "Home",
    month: monthNumber,
    year,
    accounts: [],
    categories: rows,
    incomes: [],
    periodStartDay: 1,
  },
});

/** Today is 15 November 2026. */
function openMonth(
  rows: BudgetCategory[],
  {
    year = 2026,
    on = 11,
    now = [] as BudgetCategory[],
    currency = "EUR" as SupportedCurrencyCodes,
  } = {},
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-15T12:00:00Z"));
  h.get.mockImplementation(async (url: string) => ({
    data:
      url === "/v1/category"
        ? { categories }
        : url === "/v1/household"
          ? { members: [], viewerAppuserKey: null }
          : month(now),
  }));
  const data = month(rows, year, on, currency);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider
        locale="en"
        messages={{ ...commonMessages, ...budgetMessages }}
      >
        <BudgetMonthClient
          budgetKey={7}
          year={year}
          month={on}
          budgetCategoriesData={data}
          budgetCategoriesYearlyData={data}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const addButton = () => screen.queryByRole("button", { name: "Add category" });
const openSheet = async () => {
  await userEvent.click(addButton()!);
  await screen.findByRole("dialog", { name: "Add category" });
};
const options = async () => {
  await userEvent.click(
    await screen.findByRole("combobox", { name: /^Category/ }),
  );
  return screen.getAllByRole("option").map(({ textContent }) => textContent);
};
const fill = async (category: string, amount: string) => {
  await options();
  await userEvent.click(screen.getByRole("option", { name: category }));
  await userEvent.type(screen.getByRole("textbox", { name: /^Amount/ }), amount);
};
const submit = () =>
  userEvent.click(
    screen
      .getAllByRole("button", { name: "Add category" })
      .find((button) => button.getAttribute("type") === "submit")!,
  );

test("only subcategories the budget does not plan yet can be added", async () => {
  openMonth([row(1, "Food", null), row(2, "Food", "Groceries")]);
  await openSheet();

  assert.deepEqual(await options(), ["Eating out", "Rent"]);
});

test("adds that category alone, then the page shows it", async () => {
  h.post.mockResolvedValue({ data: "Created" });
  openMonth([row(2, "Food", "Groceries")]);
  await openSheet();
  await fill("Eating out", "300");
  await userEvent.click(
    screen.getByRole("combobox", { name: "How often does this expense occur?" }),
  );
  await userEvent.click(screen.getByRole("option", { name: commonMessages.recurrency_quarterly }));
  const sheet = screen.getByRole("dialog").textContent ?? "";
  assert.match(sheet, /€1,200\.00.*€100\.00/);
  await submit();

  await waitFor(() => assert.equal(h.refresh.mock.calls.length, 1));
  assert.deepEqual(h.post.mock.calls, [
    [
      "/v1/budget/7/category",
      { categoryKey: 3, amountBudgeted: 300, recurrency: "QUARTERLY" },
    ],
  ]);
  assert.equal(screen.queryByRole("dialog"), null);
});

test.each([
  ["JPY", "1500", 1500, /18,000 /],
  ["EUR", "12.34", 12.34, /148\.08/],
  // The type lists no currency with three decimals; the API has them.
  ["KWD" as SupportedCurrencyCodes, "1.234", 1.234, /14\.808/],
] as const)("an amount in %s is previewed and sent exactly as typed", async (currency, typed, sent, yearly) => {
  h.post.mockResolvedValue({ data: "Created" });
  openMonth([], { currency });
  await openSheet();
  await fill("Rent", typed);
  assert.match(screen.getByRole("dialog").textContent ?? "", yearly);
  await submit();

  await waitFor(() => assert.equal(h.post.mock.calls.length, 1));
  assert.equal(h.post.mock.calls[0]![1].amountBudgeted, sent);
});

test("on another month, the current month decides what is left to add", async () => {
  openMonth([], { on: 3, now: [row(5, "Home", "Rent")] });
  await openSheet();

  assert.deepEqual(await options(), ["Groceries", "Eating out"]);
  assert.ok(
    h.get.mock.calls.some(([url]) => url === "/v1/budget/7/2026/11"),
  );
});

test("a budget with every subcategory says so", async () => {
  openMonth([
    row(2, "Food", "Groceries"),
    row(3, "Food", "Eating out"),
    row(5, "Home", "Rent"),
  ]);
  await openSheet();

  await screen.findByText("Every subcategory you have is already in this budget.");
});

test("a category the server already plans is explained beside the field", async () => {
  h.post.mockRejectedValue(
    new AxiosError("refused", undefined, undefined, undefined, {
      status: 400,
    } as AxiosResponse),
  );
  openMonth([]);
  await openSheet();
  await fill("Rent", "850");
  await submit();

  await screen.findByText(
    "This category is already in the budget, this month or in a later one.",
  );
  // The page did not know of it: it is read again, behind the sheet.
  await waitFor(() => assert.equal(h.refresh.mock.calls.length, 1));
  assert.ok(screen.getByRole("dialog"));
});

test("nothing is sent without a category and a positive amount", async () => {
  openMonth([]);
  await openSheet();
  await userEvent.type(
    await screen.findByRole("textbox", { name: /^Amount/ }),
    "0",
  );
  await submit();

  await screen.findByText("Budget amount must be positive");
  assert.equal(h.post.mock.calls.length, 0);
});

test("nobody adds a category as a viewer, while the household loads or to a past year", () => {
  h.viewer = true;
  openMonth([]);
  assert.equal(addButton(), null);
  cleanup();

  h.viewer = false;
  h.householdLoading = true;
  openMonth([]);
  assert.equal(addButton(), null);
  cleanup();

  h.householdLoading = false;
  openMonth([], { year: 2025 });
  assert.equal(addButton(), null);
});
