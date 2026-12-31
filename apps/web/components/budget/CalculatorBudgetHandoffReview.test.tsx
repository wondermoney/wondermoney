// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { BudgetFull } from "@/lib/api/budget/useBudgetsFull";
import type { Category } from "@/lib/api/category/useCategories";
import type { CalculatorBudgetHandoffPayload } from "@/lib/calculator-handoff/schema";

import budgetMessages from "../../messages/en/budget.json";
import calculatorHandoffMessages from "../../messages/en/calculator-handoff.json";
import categoriesMessages from "../../messages/en/categories.json";
import commonMessages from "../../messages/en/common.json";
import homeMessages from "../../messages/en/home.json";
import { CalculatorBudgetHandoffReview } from "./CalculatorBudgetHandoffReview";

const mocks = vi.hoisted(() => ({
  viewerCurrency: "EUR",
  accounts: [{}] as unknown[],
  addCategory: vi.fn(async (_variables: unknown) => ({})),
  addIncomes: vi.fn(async (_variables: unknown) => ({})),
  clearCookie: vi.fn(async () => undefined),
  createBudget: vi.fn(async (_variables: unknown) => ({
    data: { budgetKey: 99 },
  })),
  editCategory: vi.fn(async (_variables: unknown) => ({})),
  getTemplate: vi.fn(async () => ({
    budget: { categories: [{ category_key: 11 }] },
  })),
  replace: vi.fn(),
  track: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({
    data: { accounts: mocks.accounts, currencyCode: mocks.viewerCurrency },
    isSuccess: true,
  }),
}));

const CATEGORIES: Category[] = [
  {
    bgColor: "#eee",
    categoryKey: 1,
    childCategory: [
      {
        bgColor: "#eee",
        categoryKey: 11,
        isSystemCategory: true,
        name: "MORTGAGE",
        textColor: "#111",
      },
      {
        bgColor: "#eee",
        categoryKey: 12,
        isSystemCategory: true,
        name: "INSURANCE",
        textColor: "#111",
      },
    ],
    isSystemCategory: true,
    name: "HOUSING",
    textColor: "#111",
  },
  {
    bgColor: "#eee",
    categoryKey: 2,
    childCategory: [
      {
        bgColor: "#eee",
        categoryKey: 21,
        isSystemCategory: true,
        name: "ELECTRICITY",
        textColor: "#111",
      },
    ],
    isSystemCategory: true,
    name: "UTILITIES",
    textColor: "#111",
  },
];

vi.mock("@/lib/api/category/useCategories", () => ({
  default: () => ({ data: { categories: CATEGORIES }, isLoading: false }),
}));
vi.mock("@/lib/api/budget/useCreateBudget", () => ({
  default: () => ({ mutateAsync: mocks.createBudget }),
}));
vi.mock("@/lib/api/budget/useAddBudgetCategory", () => ({
  default: () => ({ mutateAsync: mocks.addCategory }),
}));
vi.mock("@/lib/api/budget/useAddBudgetIncomes", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/api/budget/useAddBudgetIncomes")
  >()),
  default: () => ({ mutateAsync: mocks.addIncomes }),
}));
vi.mock("@/lib/api/budget/useEditBudgetCategory", () => ({
  default: () => ({ mutateAsync: mocks.editCategory }),
}));
vi.mock("@/lib/api/budget/useBudgetTemplateByYearAndMonth", () => ({
  getBudgetTemplateByYearAndMonth: mocks.getTemplate,
}));
vi.mock("@/lib/analytics/track", () => ({ track: mocks.track }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "new-user" }),
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => ({
    data: {
      members: [{ appuserKey: 1, role: "owner" }],
      viewerAppuserKey: 1,
    },
    isSuccess: true,
  }),
}));
vi.mock("@/lib/api/instance/useInstance", () => ({
  useConfirmedFeature: () => true,
}));
vi.mock("@/lib/calculator-handoff/client", () => ({
  clearCalculatorHandoffCookie: mocks.clearCookie,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  mocks.viewerCurrency = "EUR";
  mocks.accounts = [{}];
  mocks.addCategory.mockClear();
  mocks.addIncomes.mockClear();
  mocks.clearCookie.mockClear();
  mocks.createBudget.mockClear();
  mocks.editCategory.mockClear();
  mocks.getTemplate.mockClear();
  mocks.replace.mockClear();
  mocks.track.mockClear();
  mocks.toastError.mockClear();
  mocks.toastSuccess.mockClear();
});

const MESSAGES = {
  ...commonMessages,
  ...homeMessages,
  ...budgetMessages,
  ...categoriesMessages,
  ...calculatorHandoffMessages,
};

const HANDOFF: CalculatorBudgetHandoffPayload = {
  currency: "EUR",
  items: [
    {
      amount: 850,
      id: "mortgage_payment",
      recurrency: "MONTHLY",
      suggestedCategory: "MORTGAGE",
    },
    {
      amount: 45,
      id: "mortgage_fees",
      recurrency: "MONTHLY",
      suggestedCategory: "INSURANCE",
    },
  ],
  locale: "en",
  source: "toolMortgage",
  target: "budget",
  version: 1,
};

const EXISTING_BUDGET: BudgetFull = {
  accounts: [],
  budgetKey: 7,
  categories: [
    {
      category_amount: 0,
      category_bg_color: "#eee",
      category_budgeted_amount: 700,
      category_icon: "home",
      category_is_system_category: true,
      category_key: 11,
      category_recurrency: "MONTHLY",
      category_text_color: "#111",
      child_category_bg_color: "#eee",
      child_category_icon: "home",
      child_category_name: "MORTGAGE",
      child_category_text_color: "#111",
      parent_category_name: "HOUSING",
    },
  ],
  currencyCode: "EUR",
  incomes: [],
  month: 5,
  name: "Household budget",
  period: { firstDay: "2026-05-01", lastDay: "2026-05-31" },
  periodStartDay: 1,
  rolloverCarriesOverspend: false,
  rolloverComplete: true,
  year: 2026,
};

const PERSONAL_BUDGET: BudgetFull = {
  ...EXISTING_BUDGET,
  budgetKey: 8,
  name: "My budget",
  visibility: "personal",
};

function renderReview(
  budgets: BudgetFull[] = [EXISTING_BUDGET],
  handoff: CalculatorBudgetHandoffPayload = HANDOFF,
  queryClient = new QueryClient(),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={handoff.locale} messages={MESSAGES}>
        <CalculatorBudgetHandoffReview handoff={handoff} budgets={budgets} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("edits proposed amount, unchecks an item, and saves only the checked item without auto-saving", async () => {
  const user = userEvent.setup();
  renderReview();

  // Never auto-saves on mount.
  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 0);

  // Uncheck the fees item so only the mortgage payment is saved.
  await user.click(
    screen.getByRole("checkbox", {
      name: "Monthly mortgage insurance & fees",
    }),
  );

  // Adjust the mortgage payment amount before saving.
  const amountInput = document.getElementById(
    "handoff-amount-mortgage_payment",
  ) as HTMLInputElement;
  await user.clear(amountInput);
  await user.type(amountInput, "910.50");

  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.equal(mocks.editCategory.mock.calls.length, 1);
  assert.deepEqual(mocks.editCategory.mock.calls[0]?.[0], {
    amount: 910.5,
    applyToFollowingMonths: true,
    budgetKey: 7,
    categoryKey: 11,
    month: 5,
    recurrency: "MONTHLY",
    year: 2026,
  });
  assert.equal(mocks.addCategory.mock.calls.length, 0);
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.deepEqual(mocks.replace.mock.calls[0], ["/budgets/7/2026/5"]);
});

test("puts the electricity comparison's month in the electricity category, once changed and saved", async () => {
  const user = userEvent.setup();
  renderReview([EXISTING_BUDGET], {
    currency: "EUR",
    items: [
      {
        amount: 47.83,
        id: "electricity",
        recurrency: "MONTHLY",
        suggestedCategory: "ELECTRICITY",
      },
    ],
    locale: "en",
    source: "toolElectricityTariffComparison",
    target: "budget",
    version: 1,
  });

  screen.getByText(/^From the Electricity tariff comparison\./);
  screen.getByRole("checkbox", { name: "Monthly electricity" });
  const amount = document.getElementById(
    "handoff-amount-electricity",
  ) as HTMLInputElement;
  assert.equal(amount.value, "47.83");
  assert.equal(mocks.addCategory.mock.calls.length, 0);

  await user.clear(amount);
  await user.type(amount, "52");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 1);
  assert.partialDeepStrictEqual(mocks.addCategory.mock.calls[0]?.[0], {
    amountBudgeted: 52,
    budgetKey: 7,
    categoryKey: 21,
    recurrency: "MONTHLY",
  });
});

test("puts the Porta 65 rent in the rent category, once changed and saved", async () => {
  const user = userEvent.setup();
  renderReview([EXISTING_BUDGET], {
    ...HANDOFF,
    items: [
      {
        amount: 540.35,
        id: "rent_to_pay",
        recurrency: "MONTHLY",
        suggestedCategory: "RENT_AND_MAINTENANCE",
      },
    ],
    source: "toolPorta65",
  });

  screen.getByText(/^From the Porta 65 Jovem calculator\./);
  screen.getByRole("checkbox", { name: "Monthly rent you pay" });
  const amount = document.getElementById(
    "handoff-amount-rent_to_pay",
  ) as HTMLInputElement;
  assert.equal(amount.value, "540.35");

  await user.clear(amount);
  await user.type(amount, "560");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  // The sample household keeps rent and mortgage together, as the system category does.
  assert.equal(mocks.addCategory.mock.calls.length, 0);
  assert.equal(mocks.editCategory.mock.calls.length, 1);
  assert.partialDeepStrictEqual(mocks.editCategory.mock.calls[0]?.[0], {
    amount: 560,
    budgetKey: 7,
    categoryKey: 11,
    recurrency: "MONTHLY",
  });
});

test.each([
  ["toolEarlyRepayment", "Early repayment calculator"],
  ["toolPersonalLoan", "Personal loan calculator"],
] as const)(
  "asks where the %s instalment goes before saving it",
  async (source, name) => {
    const user = userEvent.setup();
    renderReview([EXISTING_BUDGET], {
      ...HANDOFF,
      items: [
        {
          amount: 650.81,
          id: "loan_payment",
          recurrency: "MONTHLY",
          suggestedCategory: "LOAN",
        },
      ],
      source,
    });

    screen.getByText(new RegExp(`^From the ${name}\\.`));
    screen.getByRole("checkbox", { name: "Monthly loan payment" });
    const save = screen.getByRole("button", { name: "Save selected items" });

    // No category is for loans, so none is proposed and nothing is saved without one.
    await user.click(save);
    screen.getByText("Choose a category for this item.");
    assert.equal(mocks.addCategory.mock.calls.length, 0);
    assert.equal(mocks.editCategory.mock.calls.length, 0);

    await user.click(screen.getByLabelText("Category"));
    await user.click(
      await screen.findByRole("option", { name: "Electricity" }),
    );
    await user.click(save);

    assert.equal(mocks.editCategory.mock.calls.length, 0);
    assert.equal(mocks.addCategory.mock.calls.length, 1);
    assert.partialDeepStrictEqual(mocks.addCategory.mock.calls[0]?.[0], {
      amountBudgeted: 650.81,
      budgetKey: 7,
      categoryKey: 21,
      recurrency: "MONTHLY",
    });
  },
);

test("adds categories not yet on the budget and creates a new budget when none exist", async () => {
  const user = userEvent.setup();
  renderReview([]);

  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.equal(mocks.createBudget.mock.calls.length, 1);
  // Category 11 already exists on the newly created template -> PATCH; category 12 does not -> POST.
  assert.equal(mocks.editCategory.mock.calls.length, 1);
  assert.equal(mocks.addCategory.mock.calls.length, 1);
  assert.deepEqual(mocks.addCategory.mock.calls[0]?.[0], {
    amountBudgeted: 45,
    budgetKey: 99,
    categoryKey: 12,
    recurrency: "MONTHLY",
  });
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
});

test("resumes a partially saved handoff in the budget it already created", async () => {
  mocks.addCategory.mockRejectedValueOnce(new Error("Temporary failure"));
  const user = userEvent.setup();
  renderReview([]);
  const save = screen.getByRole("button", { name: "Save selected items" });

  await user.click(save);
  assert.equal(mocks.toastError.mock.calls.length, 1);
  assert.equal(mocks.clearCookie.mock.calls.length, 0);
  await user.click(save);

  assert.equal(mocks.createBudget.mock.calls.length, 1);
  assert.equal(mocks.editCategory.mock.calls.length, 1);
  assert.equal(mocks.addCategory.mock.calls.length, 2);
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
});

test("rejects a typed item amount that would save as zero", async () => {
  const user = userEvent.setup();
  renderReview();
  const amount = screen.getByDisplayValue("850");
  await user.clear(amount);
  await user.type(amount, "0.001");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 0);
});

test("discarding clears the handoff cookie without saving anything", async () => {
  const user = userEvent.setup();
  renderReview();

  await user.click(screen.getByRole("button", { name: "Discard" }));

  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 0);
  assert.equal(mocks.createBudget.mock.calls.length, 0);
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.deepEqual(mocks.replace.mock.calls[0], ["/budgets"]);
});

const NET_SALARY_HANDOFF: CalculatorBudgetHandoffPayload = {
  currency: "EUR",
  incomes: [
    { amount: 1234.56, id: "net_salary", recurrency: "MONTHLY" },
    { amount: 2200.02, id: "salary_allowances", recurrency: "ANNUALLY" },
  ],
  items: [],
  locale: "en",
  source: "toolNetSalary",
  target: "budget",
  version: 1,
};

test("retries a category failure without adding the same budget income twice", async () => {
  mocks.addCategory.mockRejectedValueOnce(new Error("Temporary failure"));
  const user = userEvent.setup();
  renderReview([PERSONAL_BUDGET], {
    ...NET_SALARY_HANDOFF,
    items: HANDOFF.items.filter(({ id }) => id === "mortgage_fees"),
  });
  const save = screen.getByRole("button", { name: "Save selected items" });

  await user.click(save);
  screen.getByText(
    calculatorHandoffMessages.calculatorHandoff.partialBudgetSave,
  );
  await user.click(save);

  assert.equal(mocks.addIncomes.mock.calls.length, 1);
  assert.equal(mocks.addCategory.mock.calls.length, 2);
  assert.deepEqual(mocks.replace.mock.calls, [["/budgets/8/2026/5"]]);
});

test("switching to a new KWD budget keeps comma-decimal edits in the preview and the save", async () => {
  const user = userEvent.setup();
  mocks.viewerCurrency = "KWD";
  renderReview([PERSONAL_BUDGET], {
    ...NET_SALARY_HANDOFF,
    locale: "pt",
    items: HANDOFF.items,
  });

  for (const [initial, edited] of [
    ["850", "1,234"],
    ["1234,56", "11,111"],
    ["2200,02", "12,018"],
  ] as const) {
    const field = screen.getByDisplayValue(initial);
    await user.clear(field);
    await user.type(field, edited);
  }
  await user.click(screen.getByLabelText("Budget to update"));
  await user.click(screen.getByRole("option", { name: "Create a new budget" }));

  // The untouched fees are 45. The annual 12.018 becomes 1.002 per month.
  screen.getByText(/^Monthly impact: .*46,234/);
  screen.getByText(/^Monthly income: .*12,113/);
  await user.click(screen.getByRole("button", { name: "Create budget" }));

  assert.partialDeepStrictEqual(mocks.createBudget.mock.calls[0]?.[0], {
    incomes: [
      { amount: 11.111, recurrency: "MONTHLY" },
      { amount: 1.002, recurrency: "ANNUALLY" },
    ],
  });
  assert.partialDeepStrictEqual(mocks.editCategory.mock.calls[0]?.[0], {
    amount: 1.234,
    recurrency: "MONTHLY",
  });
});

test("the monthly impact rounds annual spending once across the selected categories", async () => {
  const user = userEvent.setup();
  renderReview([{ ...EXISTING_BUDGET, currencyCode: "JPY" }], {
    ...HANDOFF,
    items: HANDOFF.items.map((item) => ({
      ...item,
      amount: 90,
      recurrency: "ANNUALLY",
    })),
  });

  // ¥90 each a year shows ¥8 per item, but ¥180 a year is ¥15 per month.
  assert.equal(screen.getAllByText("¥8 / month").length, 2);
  screen.getByText("Monthly impact: ¥15");
  await user.click(screen.getByRole("checkbox", { name: "Monthly mortgage payment" }));
  screen.getByText("Monthly impact: ¥8");
});

test("a yen budget shows whole payments and keeps the monthly share of annual income", async () => {
  const user = userEvent.setup();
  renderReview([{ ...EXISTING_BUDGET, currencyCode: "JPY" }], {
    ...NET_SALARY_HANDOFF,
    items: [{ ...HANDOFF.items[0], amount: 875.92, recurrency: "ANNUALLY" }],
  });
  await user.click(screen.getByLabelText("Budget to update"));
  await user.click(screen.getByRole("option", { name: /Household budget/ }));
  screen.getByDisplayValue("876");
  screen.getByText("¥73 / month");

  const salary = screen.getByDisplayValue("1235");
  await user.clear(salary);
  await user.type(salary, "1500");
  const annual = screen.getByDisplayValue("2200");
  await user.clear(annual);
  await user.type(annual, "1000");
  screen.getByText("Monthly income: ¥1,583");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  assert.partialDeepStrictEqual(mocks.addIncomes.mock.calls[0]?.[0], {
    incomes: [
      { amount: 1500, recurrency: "MONTHLY" },
      { amount: 83.33, recurrency: "ANNUALLY" },
    ],
  });
  assert.partialDeepStrictEqual(mocks.editCategory.mock.calls[0]?.[0], {
    amount: 876,
    recurrency: "ANNUALLY",
  });
});

test("switching away from KWD keeps typed amounts and blocks saving fractions of a yen", async () => {
  const user = userEvent.setup();
  mocks.viewerCurrency = "KWD";
  renderReview([{ ...EXISTING_BUDGET, currencyCode: "JPY" }], {
    ...NET_SALARY_HANDOFF,
    items: HANDOFF.items,
  });

  for (const [initial, edited] of [["850", "1.234"], ["1234.56", "2.345"]]) {
    const field = screen.getByDisplayValue(initial);
    await user.clear(field);
    await user.type(field, edited);
  }
  await user.click(screen.getByLabelText("Budget to update"));
  await user.click(screen.getByRole("option", { name: /Household budget/ }));
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  for (const value of ["1.234", "2.345"]) {
    assert.equal(screen.getByDisplayValue(value).getAttribute("aria-invalid"), "true");
  }
  assert.equal(mocks.addIncomes.mock.calls.length, 0);
  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.clearCookie.mock.calls.length, 0);
});

test("rejects yearly income that would be stored as zero monthly income", async () => {
  const user = userEvent.setup();
  renderReview([PERSONAL_BUDGET], NET_SALARY_HANDOFF);
  const amount = screen.getByDisplayValue("2200.02");
  await user.clear(amount);
  await user.type(amount, "0.01");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  assert.equal(mocks.addIncomes.mock.calls.length, 0);
});

/** The choice an income's "In this budget" control shows. */
const incomeChoice = (id: string) =>
  document.getElementById(`handoff-income-target-${id}`)?.textContent;

async function chooseIncome(
  user: ReturnType<typeof userEvent.setup>,
  id: string,
  option: string,
) {
  const trigger = document.getElementById(`handoff-income-target-${id}`);
  assert.ok(trigger, `no choice for ${id}`);
  await user.click(trigger);
  await user.click(screen.getByRole("option", { name: option }));
}

test("adds a net salary to the person's own personal budget in its currency, replacing its salary", async () => {
  const user = userEvent.setup();
  const queryClient = new QueryClient();
  const invalidated = vi.spyOn(queryClient, "invalidateQueries");
  renderReview(
    [
      EXISTING_BUDGET,
      { ...PERSONAL_BUDGET, budgetKey: 9, currencyCode: "USD" },
      {
        ...PERSONAL_BUDGET,
        incomes: [
          {
            amount: 1200,
            budgetTemplateIncomeKey: 4,
            name: "net salary ",
            recurrency: "MONTHLY",
          },
        ],
      },
    ],
    NET_SALARY_HANDOFF,
    queryClient,
  );

  // The personal budget in euros is proposed: not the shared one, not a second budget.
  screen.getByText("My budget · Personal");
  assert.equal(screen.queryByText(/Saving creates a new budget/), null);
  assert.equal(
    incomeChoice("net_salary"),
    "Replace net salary  (€1,200.00 a month)",
  );
  assert.equal(incomeChoice("salary_allowances"), "Add as a new income");
  // 1234.56 a month and 2200.02 a year in place of the 1200 a month.
  screen.getByText("Monthly income: €1,200.00 now, €1,417.90 after saving");

  const amountInput = document.getElementById(
    "handoff-income-amount-net_salary",
  ) as HTMLInputElement;
  await user.clear(amountInput);
  await user.type(amountInput, "1300");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.equal(mocks.createBudget.mock.calls.length, 0);
  assert.equal(mocks.addIncomes.mock.calls.length, 1);
  assert.deepEqual(mocks.addIncomes.mock.calls[0]?.[0], {
    budgetKey: 8,
    incomes: [
      {
        amount: 1300,
        isRecurrent: true,
        name: "Net salary",
        recurrency: "MONTHLY",
        replaceIncomeKey: 4,
      },
      // 2200.02 a year, stored as its monthly equivalent beside its frequency.
      {
        amount: 183.34,
        isRecurrent: true,
        name: "Holiday and Christmas allowances",
        recurrency: "ANNUALLY",
      },
    ],
  });
  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 0);
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.deepEqual(mocks.replace.mock.calls[0], ["/budgets/8/2026/5"]);
  // Every budget view refreshes, the year views included.
  const invalidatedKeys = invalidated.mock.calls.map(([filters]) =>
    JSON.stringify(filters?.queryKey),
  );
  for (const key of [["budgets-full"], ["budget"], ["budget-template-year"]]) {
    assert.ok(invalidatedKeys.includes(JSON.stringify(key)), String(key));
  }
});

/** A budget the budget wizard made: its default "Salary", 1500 paid 14 times a year. */
const WIZARD_BUDGET: BudgetFull = {
  ...PERSONAL_BUDGET,
  incomes: [
    {
      amount: 1750,
      budgetTemplateIncomeKey: 3,
      name: "Salary",
      recurrency: "MONTHLY_14",
    },
  ],
};

test("proposes replacing a wizard-made budget's Salary with the net salary, and shows its monthly income before and after", async () => {
  const user = userEvent.setup();
  renderReview([WIZARD_BUDGET], NET_SALARY_HANDOFF);

  assert.equal(
    incomeChoice("net_salary"),
    "Replace Salary (€1,750.00 a month)",
  );
  assert.equal(incomeChoice("salary_allowances"), "Add as a new income");
  // The 1750 a month already counted holiday and Christmas pay; the calculator's 1234.56 a month
  // and 2200.02 a year take its place.
  screen.getByText("Monthly income: €1,750.00 now, €1,417.90 after saving");

  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.deepEqual(
    (
      mocks.addIncomes.mock.calls[0]?.[0] as {
        incomes: { name: string; replaceIncomeKey?: number }[];
      }
    ).incomes.map(({ name, replaceIncomeKey }) => [name, replaceIncomeKey]),
    [
      ["Net salary", 3],
      ["Holiday and Christmas allowances", undefined],
    ],
  );
});

test("adds the net salary beside the budget's Salary when the person chooses to", async () => {
  const user = userEvent.setup();
  renderReview([WIZARD_BUDGET], NET_SALARY_HANDOFF);

  await chooseIncome(user, "net_salary", "Add as a new income");

  assert.equal(incomeChoice("net_salary"), "Add as a new income");
  screen.getByText("Monthly income: €1,750.00 now, €3,167.90 after saving");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  const sent = mocks.addIncomes.mock.calls[0]?.[0] as {
    incomes: { replaceIncomeKey?: number }[];
  };
  assert.deepEqual(
    sent.incomes.map((income) => "replaceIncomeKey" in income),
    [false, false],
  );
});

test("replaces the income the person picks, and refuses two incomes replacing the same one", async () => {
  const user = userEvent.setup();
  renderReview(
    [
      {
        ...WIZARD_BUDGET,
        incomes: [
          ...WIZARD_BUDGET.incomes,
          {
            amount: 200,
            budgetTemplateIncomeKey: 5,
            name: "Bonus",
            recurrency: "MONTHLY",
          },
        ],
      },
    ],
    NET_SALARY_HANDOFF,
  );

  await chooseIncome(
    user,
    "salary_allowances",
    "Replace Salary (€1,750.00 a month)",
  );
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  // Both incomes say so, beside the choice that clashes.
  assert.equal(
    screen.getAllByText("Another income already replaces this one.").length,
    2,
  );
  assert.equal(mocks.addIncomes.mock.calls.length, 0);

  await chooseIncome(
    user,
    "salary_allowances",
    "Replace Bonus (€200.00 a month)",
  );
  screen.getByText("Monthly income: €1,950.00 now, €1,417.90 after saving");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.deepEqual(
    (
      mocks.addIncomes.mock.calls[0]?.[0] as {
        incomes: { replaceIncomeKey?: number }[];
      }
    ).incomes.map((income) => income.replaceIncomeKey),
    [3, 5],
  );
});

test("matches a budget's incomes named in another language", async () => {
  const user = userEvent.setup();
  renderReview(
    [
      {
        ...PERSONAL_BUDGET,
        incomes: [
          {
            amount: 300,
            budgetTemplateIncomeKey: 2,
            name: "Renda do T1",
            recurrency: "MONTHLY",
          },
          {
            amount: 1400,
            budgetTemplateIncomeKey: 3,
            name: "Salário",
            recurrency: "MONTHLY",
          },
          {
            amount: 200,
            budgetTemplateIncomeKey: 6,
            name: "Subsídio de Natal",
            recurrency: "ANNUALLY",
          },
        ],
      },
    ],
    NET_SALARY_HANDOFF,
  );

  assert.equal(
    incomeChoice("net_salary"),
    "Replace Salário (€1,400.00 a month)",
  );
  assert.equal(
    incomeChoice("salary_allowances"),
    "Replace Subsídio de Natal (€200.00 a month)",
  );
  screen.getByText("Monthly income: €1,900.00 now, €1,717.90 after saving");
  await user.click(screen.getByRole("button", { name: "Save selected items" }));

  assert.deepEqual(
    (
      mocks.addIncomes.mock.calls[0]?.[0] as {
        incomes: { replaceIncomeKey?: number }[];
      }
    ).incomes.map((income) => income.replaceIncomeKey),
    [3, 6],
  );
});

test("proposes a new personal budget for a salary when the person has only shared budgets or budgets in another currency", async () => {
  const user = userEvent.setup();
  renderReview(
    [EXISTING_BUDGET, { ...PERSONAL_BUDGET, currencyCode: "USD" }],
    NET_SALARY_HANDOFF,
  );

  screen.getByText(/Saving creates a new budget with these incomes/);
  screen.getByRole("radio", { name: "Personal", checked: true });
  // The picker says whose each budget is, and its currency when it is not the calculator's.
  await user.click(screen.getByLabelText("Budget to update"));
  assert.deepEqual(
    screen.getAllByRole("option").map((option) => option.textContent),
    [
      "Household budget · Household",
      "My budget · Personal · USD",
      "Create a new budget",
    ],
  );
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Create budget" }));

  assert.equal(mocks.addIncomes.mock.calls.length, 0);
  assert.equal(mocks.createBudget.mock.calls.length, 1);
  assert.equal(
    (mocks.createBudget.mock.calls[0]?.[0] as { visibility: string })
      .visibility,
    "personal",
  );
});

test("creates a new budget with the incomes when the person chooses one over their personal budget", async () => {
  const user = userEvent.setup();
  renderReview([PERSONAL_BUDGET], NET_SALARY_HANDOFF);

  await user.click(screen.getByLabelText("Budget to update"));
  await user.click(screen.getByRole("option", { name: "Create a new budget" }));
  screen.getByText(/Saving creates a new budget with these incomes/);
  assert.equal(screen.queryByLabelText("In this budget"), null);
  await user.click(
    screen.getByRole("checkbox", { name: "Holiday and Christmas allowances" }),
  );
  await user.click(screen.getByRole("button", { name: "Create budget" }));

  assert.equal(mocks.addIncomes.mock.calls.length, 0);
  assert.equal(mocks.createBudget.mock.calls.length, 1);
  assert.deepEqual(mocks.createBudget.mock.calls[0]?.[0], {
    dependentsNum: 0,
    houseHoldSize: 1,
    incomes: [
      {
        amount: 1234.56,
        isRecurrent: true,
        name: "Net salary",
        recurrency: "MONTHLY",
      },
    ],
    // A salary budget starts personal.
    visibility: "personal",
  });
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.match(String(mocks.replace.mock.calls[0]?.[0]), /^\/budgets\/99\//);
});

test("stores the allowances as their monthly equivalent beside their frequency, as the budget reads them", async () => {
  const user = userEvent.setup();
  renderReview([], NET_SALARY_HANDOFF);

  await user.click(screen.getByRole("radio", { name: "Household" }));
  await user.click(screen.getByRole("button", { name: "Create budget" }));

  const body = mocks.createBudget.mock.calls[0]?.[0] as {
    incomes: { amount: number; recurrency: string }[];
    visibility: string;
  };
  assert.deepEqual(
    body.incomes.map(({ amount, recurrency }) => [amount, recurrency]),
    [
      [1234.56, "MONTHLY"],
      // 2200.02 a year: what the budget adds up as monthly income.
      [183.34, "ANNUALLY"],
    ],
  );
  // Together the €1,417.90 a month the screen showed.
  assert.equal(
    Math.round(
      body.incomes.reduce((sum, income) => sum + income.amount, 0) * 100,
    ) / 100,
    1417.9,
  );
  assert.equal(body.visibility, "household");
});

test("says so when the chosen budget is in another currency than the calculator's figures", () => {
  renderReview([{ ...EXISTING_BUDGET, currencyCode: "USD" }]);
  screen.getByText(
    "The calculator's figures are in EUR, and this budget is in USD. Check the amounts before saving.",
  );
});

test("warns when a new budget will use a different currency from the calculator", () => {
  mocks.viewerCurrency = "USD";
  renderReview([]);
  screen.getByText(
    "The calculator's figures are in EUR, and this budget is in USD. Check the amounts before saving.",
  );
});

test("after saving a budget without accounts, Not now opens that budget", async () => {
  mocks.accounts = [];
  const user = userEvent.setup();
  renderReview();
  await user.click(screen.getByRole("button", { name: "Save selected items" }));
  screen.getByRole("heading", {
    name: calculatorHandoffMessages.calculatorHandoff.bridge.budget,
  });
  assert.equal(mocks.replace.mock.calls.length, 0);
  await user.click(screen.getByRole("button", { name: "Not now" }));
  assert.deepEqual(mocks.replace.mock.calls, [["/budgets/7/2026/5"]]);
  assert.deepEqual(mocks.track.mock.calls.at(-1), [
    "in_app_nudge_interacted",
    { action: "dismissed", nudge: "calculator_bridge" },
  ]);
});

test("discarding a budget proposal with no accounts offers a statement import without saving", async () => {
  mocks.accounts = [];
  const user = userEvent.setup();
  renderReview();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  screen.getByRole("heading", {
    name: calculatorHandoffMessages.calculatorHandoff.bridge.discarded,
  });
  assert.equal(mocks.clearCookie.mock.calls.length, 1);
  assert.equal(mocks.createBudget.mock.calls.length, 0);
  assert.equal(mocks.editCategory.mock.calls.length, 0);
  assert.equal(mocks.addCategory.mock.calls.length, 0);
  assert.deepEqual(mocks.track.mock.calls[1], [
    "in_app_nudge_interacted",
    { action: "dismissed", nudge: "calculator_review" },
  ]);
  await user.click(screen.getByRole("button", { name: "Import a statement" }));
  assert.deepEqual(mocks.replace.mock.calls, [["/?start=import"]]);
});
