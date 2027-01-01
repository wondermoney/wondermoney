// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type AbstractIntlMessages, NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import budgetMessages from "../../messages/en/budget.json";
import commonMessages from "../../messages/en/common.json";
import BudgetTable, { type BudgetRow } from "./BudgetTable";

vi.mock("@/lib/api/budget/useDeleteBudgetCategory", () => ({
  default: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/lib/api/useRateLimitToast", () => ({
  useRateLimitToast: () => () => false,
}));
vi.mock("@/lib/utils/useTailwindBreakpoints", () => ({ useBreakpoint: () => false }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(cleanup);

const messages = { ...commonMessages, ...budgetMessages };

const child = (overrides: Partial<BudgetRow>) => ({
  key: 7,
  name: "Groceries",
  budgeted: 100,
  recurrency: 12,
  spent: 120,
  icon: "cart",
  textColor: "",
  bgColor: "",
  isSystemCategory: false,
  ...overrides,
});

function renderTable(
  subRows: ReturnType<typeof child>[],
  tableMessages: AbstractIntlMessages = messages,
  locale = "en",
) {
  const rolledOver = subRows.reduce((sum, row) => sum + (row.rolledOver ?? 0), 0);
  const budget: BudgetRow[] = [
    {
      ...child({ key: 1, name: "Living" }),
      budgeted: subRows.reduce((sum, row) => sum + row.budgeted, 0),
      spent: subRows.reduce((sum, row) => sum + row.spent, 0),
      recurrency: undefined,
      rolledOver,
      adjustment: subRows.reduce((sum, row) => sum + (row.adjustment ?? 0), 0),
      subRows,
    },
  ];
  render(
    <NextIntlClientProvider locale={locale} messages={tableMessages}>
      <BudgetTable
        budget={budget}
        budgetKey={3}
        year={2026}
        month={5}
        currency="EUR"
        noActions
      />
    </NextIntlClientProvider>,
  );
}

// The table's text, spaces normalised: the carry line spreads over spans.
const pageText = () => (document.body.textContent ?? "").replace(/\s+/g, " ");

test("a category with a surplus carried in says so under its plan, and measures what is left against plan plus carry", () => {
  renderTable([child({ rolledOver: 40, rolloverEnabled: true })]);

  assert.match(pageText(), /\+€40\.00 from last month/);
  // 100 planned + 40 carried − 120 spent: €20 left, not €20 over.
  assert.equal(screen.queryAllByText(commonMessages["over-budget"]).length, 0);
  assert.ok(
    screen.getAllByRole("img", {
      name: "Groceries: €120.00 spent of €140.00 available",
    }).length > 0,
  );
});

test("an overspend carried in reads as a minus and the words, and can push the row over budget", () => {
  renderTable([child({ spent: 90, rolledOver: -25, rolloverEnabled: true })]);

  assert.match(pageText(), /−€25\.00 overspent last month/);
  // 100 planned − 25 carried − 90 spent: €15 over.
  assert.ok(screen.getAllByText(commonMessages["over-budget"]).length > 0);
});

test("a carry resting on unconverted spending carries an accessible warning", () => {
  renderTable([
    child({ rolledOver: 40, rolloverEnabled: true, rolloverIncomplete: true }),
  ]);

  assert.ok(
    screen.getAllByText(budgetMessages.budgetPage["rollover-incomplete"]).length > 0,
  );
});

test("an adjustment has a line of its own beside the carry, and counts in what is left but not in the plan", () => {
  renderTable([child({ adjustment: 30, rolledOver: 40, rolloverEnabled: true, spent: 150 })]);

  assert.match(pageText(), /\+€40\.00 from last month/);
  assert.match(pageText(), /\+€30\.00 adjustment/);
  assert.ok(
    screen.getAllByRole("img", {
      name: "Groceries: €150.00 spent of €170.00 available",
    }).length > 0,
  );
});

test("an adjustment that takes out reads as a minus", () => {
  renderTable([child({ adjustment: -30, rolloverEnabled: true, spent: 80 })]);

  assert.match(pageText(), /−€30\.00 adjustment/);
  assert.ok(screen.getAllByText(commonMessages["over-budget"]).length > 0);
});

test("a category without a carry shows no carry line", () => {
  renderTable([child({ spent: 50 })]);

  assert.doesNotMatch(pageText(), /last month|adjustment/);
});

/** Every percentage on the page, each the whole text of its element. */
const percentages = () =>
  screen
    .queryAllByText(/^[−-]?(?:[\d.,]+|NaN|∞)%$/)
    .map((element) => element.textContent);

test("a category with nothing to spend shows no percentage, whatever was spent", () => {
  // Nothing planned; then a carried overspend larger than the plan.
  renderTable([child({ budgeted: 0, spent: 40 })]);
  assert.deepEqual(percentages(), []);
  assert.ok(screen.getAllByText("—").length > 0);
  cleanup();

  renderTable([
    child({ budgeted: 100, spent: 40, rolledOver: -150, rolloverEnabled: true }),
  ]);
  assert.deepEqual(percentages(), []);
  assert.match(pageText(), /−€90\.00/);
});

test("a category spent to the cent has used all of its plan", () => {
  renderTable([child({ spent: 100 })]);

  assert.ok(percentages().includes("100%"));
  assert.equal(screen.queryAllByText("—").length, 0);
});

test("a line spent exactly to its plan has nothing left and is not over budget", () => {
  renderTable([child({ budgeted: 0.3, spent: 0.1 + 0.2 })]);

  assert.equal(screen.queryAllByText(commonMessages["over-budget"]).length, 0);
  assert.ok(percentages().includes("100%"));
  assert.equal(percentages().filter((text) => /^[−-]/.test(text ?? "")).length, 0);
});

test("categories with nothing planned or spent sit apart until shown", async () => {
  const row = (key: number, name: string, amount: number): BudgetRow => ({
    ...child({ key, name, budgeted: amount, spent: 0 }),
    subRows: [],
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BudgetTable
        budget={[row(1, "Food", 100), row(2, "Travel", 0)]}
        budgetKey={3}
        year={2026}
        month={5}
        currency="EUR"
      />
    </NextIntlClientProvider>,
  );
  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((line) => /Food|Travel/.exec(line.textContent ?? "")?.[0]);

  assert.deepEqual(names(), ["Food"]);
  assert.match(pageText(), /1 category, nothing spent/);

  await userEvent
    .setup()
    .click(
      screen.getByRole("button", {
        name: budgetMessages.budgetPage["no-plan-show"],
      }),
    );
  assert.deepEqual(names(), ["Food", "Travel"]);
});

for (const [locale, open, close] of [
  ["en", "Expand Living", "Collapse Living"],
  ["pt", "Expandir Living", "Recolher Living"],
  ["es", "Expandir Living", "Contraer Living"],
  ["it", "Espandi Living", "Comprimi Living"],
  ["fr", "Déplier Living", "Replier Living"],
  ["de", "Living aufklappen", "Living zuklappen"],
] as const) {
  test(`the button that opens a category is named after it, and says whether it is open (${locale})`, async () => {
    const [common, budget] = await Promise.all([
      import(`../../messages/${locale}/common.json`),
      import(`../../messages/${locale}/budget.json`),
    ]);
    renderTable([child({})], { ...common.default, ...budget.default }, locale);

    const button = screen.getByRole("button", { name: open });
    assert.equal(button.getAttribute("aria-expanded"), "false");

    await userEvent.click(button);

    assert.equal(
      screen.getByRole("button", { name: close }).getAttribute("aria-expanded"),
      "true",
    );
  });
}

test("the header's button opens and closes every category", async () => {
  renderTable([child({})]);

  const button = screen.getByRole("button", { name: "Expand all categories" });
  assert.equal(button.getAttribute("aria-expanded"), "false");
  await userEvent.click(button);

  assert.ok(screen.getByRole("button", { name: "Collapse Living" }));
  assert.equal(
    screen
      .getByRole("button", { name: "Collapse all categories" })
      .getAttribute("aria-expanded"),
    "true",
  );
});
