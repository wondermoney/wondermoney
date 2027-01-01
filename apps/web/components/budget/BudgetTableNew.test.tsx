// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import categoryMessages from "../../messages/en/categories.json";
import enMessages from "../../messages/en/common.json";
import BudgetTable, { type BudgetRow } from "./BudgetTableNew";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  notifyRateLimit: vi.fn(() => false),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/budget/useEditBudgetCategory", () => ({
  default: () => ({ mutate: mocks.mutate }),
}));
vi.mock("@/lib/api/budget/useRemoveCategoryFromBudget", () => ({
  default: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => mocks.notifyRateLimit,
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({
  useBreakpoint: () => false,
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}));

afterEach(() => {
  cleanup();
  mocks.mutate.mockReset();
  mocks.notifyRateLimit.mockReset().mockReturnValue(false);
  mocks.toastError.mockClear();
});

const subRow = {
  key: 7,
  name: "Groceries",
  budgeted: 100,
  icon: "cart",
  textColor: "",
  bgColor: "",
  isSystemCategory: false,
};
const budget: BudgetRow[] = [
  { ...subRow, key: 1, name: "Living", subRows: [subRow] },
];

function renderBudget(rows = budget, locale = "en", monthlyIncome = 2000) {
  render(
    <NextIntlClientProvider locale={locale} messages={{ ...enMessages, ...categoryMessages }}>
      <BudgetTable
        budget={rows}
        budgetKey={3}
        year={2026}
        month={5}
        monthlyIncome={monthlyIncome}
        currency="EUR"
      />
      <button type="button">elsewhere</button>
    </NextIntlClientProvider>,
  );
}

async function commit(value: string) {
  renderBudget();
  // The mobile list and the desktop table share the same editor; either one will do.
  const [input] = screen.getAllByDisplayValue("100") as HTMLInputElement[];
  if (!input) throw new Error("no editable budget cell");
  await userEvent.clear(input);
  if (value) await userEvent.type(input, value);
  await userEvent.click(screen.getByRole("button", { name: "elsewhere" }));
  return input;
}

for (const [label, value] of [
  ["blank", ""],
  ["zero", "0"],
  ["negative", "-5"],
] as const) {
  test(`a ${label} amount is refused before anything is saved, and the cell reverts`, async () => {
    const input = await commit(value);

    assert.equal(mocks.mutate.mock.calls.length, 0);
    assert.equal(mocks.toastError.mock.calls.length, 1);
    assert.equal(input.value, "100");
  });
}

test("a comma-decimal amount is saved as the number the user meant", async () => {
  await commit("12,5");

  assert.equal(mocks.mutate.mock.calls.length, 1);
  assert.deepEqual(mocks.mutate.mock.calls[0]?.[0], {
    amount: 12.5,
    budgetKey: 3,
    categoryKey: 7,
    month: 5,
    // The edit reaches the following months, which may have another recurrence.
    recurrency: "MONTHLY",
    year: 2026,
  });
});

test("blurring an unchanged budget amount does not save it to following months", async () => {
  renderBudget();
  const input = screen.getAllByRole("textbox")[0]!;
  await userEvent.click(input);
  await userEvent.click(screen.getByRole("button", { name: "elsewhere" }));

  assert.equal(mocks.mutate.mock.calls.length, 0);
});

test("shows the recorded decimal amount in the budget reader's locale", () => {
  renderBudget(
    [{ ...budget[0]!, subRows: [{ ...subRow, budgeted: 12.345 }] }],
    "pt",
  );
  assert.ok(screen.getAllByDisplayValue("12,345").length > 0);
});

test("a rate-limited save rolls the amount back", async () => {
  mocks.notifyRateLimit.mockReturnValue(true);
  let refuse!: () => void;
  mocks.mutate.mockImplementation((_body, handlers) => {
    refuse = () => {
      handlers.onError(new Error("Rate limited"));
      handlers.onSettled();
    };
  });
  await commit("120");
  assert.ok(screen.getAllByDisplayValue("120").length > 0);
  await act(async () => refuse());

  assert.equal(mocks.notifyRateLimit.mock.calls.length, 1);
  assert.equal(screen.queryAllByDisplayValue("120").length, 0);
  assert.ok(screen.getAllByDisplayValue("100").length > 0);
});

for (const { label, recurrency, budgeted, field, monthly, share, yearly } of [
  { label: "monthly", recurrency: 12, budgeted: 105, field: "Amount per month", monthly: null, share: "5.25%", yearly: "€1,260.00" },
  { label: "yearly", recurrency: 1, budgeted: 1260, field: "Amount per year", monthly: "€105.00", share: "5.25%", yearly: "€1,260.00" },
  { label: "14-times", recurrency: 14, budgeted: 90, field: "Amount 14 times a year", monthly: "€105.00", share: "5.25%", yearly: "€1,260.00" },
]) {
  test(`a ${label} row shows its monthly figure, share of income and yearly total, on phone and desktop`, () => {
    // The parent plans something else, so a figure found in the child's row is the child's own.
    renderBudget([{ ...budget[0]!, budgeted: 777, subRows: [{ ...subRow, budgeted, recurrency }] }]);

    const inputs = screen.getAllByRole("textbox", { name: field }) as HTMLInputElement[];
    const desktop = inputs.find((input) => input.closest("table"))?.closest("tr");
    const phone = inputs.find((input) => !input.closest("table"))?.closest<HTMLElement>("div.rounded-lg");
    assert.equal(inputs.length, 2);
    for (const input of inputs) assert.equal(input.value, String(budgeted));

    for (const row of [desktop, phone]) {
      assert.ok(row);
      const text = row.textContent ?? "";
      assert.ok(text.includes(share), text);
      assert.ok(text.includes(yearly), text);
      if (monthly) {
        assert.ok(text.includes(monthly), text);
        assert.ok(text.includes(field), text);
      }
    }
  });
}

test("a budget without income has no share of it to show", () => {
  renderBudget(budget, "en", 0);

  const text = document.body.textContent ?? "";
  assert.doesNotMatch(text, /NaN|∞|Infinity|\d%/);
  // The month's result is still there: €100 planned and nothing coming in.
  assert.match(text, /-€100\.00/);
});

test("the footer's shares of income are in the reader's number format", () => {
  renderBudget(budget, "pt");

  const footer = document.querySelector("tfoot")?.textContent ?? "";
  assert.match(footer, /5,00\s?%/);
  assert.match(footer, /95,00\s?%/);
});

test("the buttons that open and close categories have names, and say whether they are open", async () => {
  // A category that comes with the app is named as the table shows it, not by its stored name.
  renderBudget([
    { ...budget[0]!, name: "RENT_AND_MAINTENANCE", isSystemCategory: true },
    { ...budget[0]!, key: 2, name: "Living" },
  ]);
  const expanded = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-expanded");

  assert.equal(expanded("Collapse all categories"), "true");
  assert.equal(expanded(`Collapse ${categoryMessages.categories["rent-and-maintenance"]}`), "true");

  await userEvent.click(screen.getByRole("button", { name: "Collapse Living" }));

  assert.equal(expanded("Expand Living"), "false");
  assert.equal(expanded("Expand all categories"), "false");
});
