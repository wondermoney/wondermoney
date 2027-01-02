import assert from "node:assert/strict";

import { test } from "vitest";

import {
  applyBudgetAmountSuggestionsToBudgetRows,
  applyBudgetStarterCategorySuggestionsToBudgetRows,
  applyBudgetStarterProfileToBudgetRows,
  calculateAverageMonthlyIncome,
  calculateStarterProfileMonthlyTotal,
  calculateStoredMonthlyEquivalentAnnualIncome,
  getBudgetStarterCategorySuggestions,
  replaceIncomeById,
  shouldAddCreatedCategoryToBudget,
  toBudgetCreateIncomes,
} from ".";

test("wizard income calculations use the edited recurring amount", () => {
  const incomes = [
    {
      id: "salary",
      name: "Salary",
      amount: 3600,
      isRecurrent: true,
      recurrency: "MONTHLY_14" as const,
    },
  ];

  assert.equal(calculateAverageMonthlyIncome(incomes), 4200);
  assert.equal(toBudgetCreateIncomes(incomes)[0].amount, 4200);
  assert.deepEqual(toBudgetCreateIncomes(incomes), [
    {
      id: "salary",
      name: "Salary",
      amount: 4200,
      isRecurrent: true,
      recurrency: "MONTHLY_14",
    },
  ]);
});

test("a one-time income counts once for suggestions and is saved in full", () => {
  const refund = { id: "refund", name: "Tax refund", amount: 1200, isRecurrent: false };
  assert.equal(calculateAverageMonthlyIncome([refund]), 100);
  assert.deepEqual(toBudgetCreateIncomes([refund]), [
    { ...refund, recurrency: "ONE_TIME" },
  ]);
});

test("stored monthly-equivalent budget incomes annualize without applying recurrency again", () => {
  assert.equal(
    calculateStoredMonthlyEquivalentAnnualIncome([
      { name: "Salary", amount: 4200, recurrency: "MONTHLY_14" },
      { name: "Bonus", amount: 100, recurrency: "ANNUALLY" },
    ]),
    51600,
  );
});

test("income edits replace by id without mutating the existing array", () => {
  const original = [
    {
      id: "salary",
      name: "Salary",
      amount: 2000,
      isRecurrent: true,
      recurrency: "MONTHLY_14" as const,
    },
  ];

  const updated = replaceIncomeById(original, {
    ...original[0],
    amount: 3600,
  });

  assert.notEqual(updated, original);
  assert.equal(original[0].amount, 2000);
  assert.equal(updated[0].amount, 3600);
});

test("parent categories without a positive budget are created without adding zero budget rows", () => {
  assert.equal(
    shouldAddCreatedCategoryToBudget({
      parentCategoryKey: null,
      budgetAmount: 0,
    }),
    false,
  );
  assert.equal(
    shouldAddCreatedCategoryToBudget({
      parentCategoryKey: "123",
      budgetAmount: 50,
    }),
    true,
  );
});

test("starter profiles return conservative category suggestions", () => {
  const suggestions = getBudgetStarterCategorySuggestions({
    currency: "EUR",
    profileKey: "family",
    averageMonthlyIncome: 4000,
    householdSize: 4,
    dependentCount: 2,
  });

  assert.ok(suggestions.length >= 6);
  assert.ok(suggestions.every((suggestion) => suggestion.monthlyAmount >= 0));
  assert.ok(
    suggestions.some((suggestion) => suggestion.key === "childcare-education"),
  );
  assert.ok(
    suggestions.some((suggestion) => suggestion.key === "savings-buffer"),
  );
});

test("starter profile suggested amounts scale with income", () => {
  const lowerIncomeSuggestions = getBudgetStarterCategorySuggestions({
    currency: "EUR",
    profileKey: "single",
    averageMonthlyIncome: 3000,
  });
  const higherIncomeSuggestions = getBudgetStarterCategorySuggestions({
    currency: "EUR",
    profileKey: "single",
    averageMonthlyIncome: 6000,
  });

  const lowerHousing = lowerIncomeSuggestions.find(
    (suggestion) => suggestion.key === "housing",
  );
  const higherHousing = higherIncomeSuggestions.find(
    (suggestion) => suggestion.key === "housing",
  );

  assert.equal(lowerHousing?.monthlyAmount, 1050);
  assert.equal(higherHousing?.monthlyAmount, 2100);
});

test("starter profile totals do not exceed income", () => {
  for (const profileKey of [
    "single",
    "couple",
    "family",
    "freelancer",
  ] as const) {
    const suggestions = getBudgetStarterCategorySuggestions({
      currency: "EUR",
      profileKey,
      averageMonthlyIncome: 3200,
      householdSize: profileKey === "single" ? 1 : 3,
      dependentCount: profileKey === "family" ? 1 : 0,
    });

    assert.ok(calculateStarterProfileMonthlyTotal(suggestions, "EUR") <= 3200);
  }
});

test("starter suggestions are whole yen, so what is shown is what is saved", () => {
  const input = { currency: "JPY", profileKey: "single", averageMonthlyIncome: 333_333 } as const;
  const suggestions = getBudgetStarterCategorySuggestions(input);

  assert.equal(suggestions.find(({ key }) => key === "housing")?.monthlyAmount, 116_667);
  assert.ok(suggestions.every(({ monthlyAmount }) => Number.isInteger(monthlyAmount)));
  assert.ok(Number.isInteger(calculateStarterProfileMonthlyTotal(suggestions, "JPY")));

  const { changedRows } = applyBudgetStarterProfileToBudgetRows({
    ...input,
    rows: [{ key: 1, name: "HOUSING", budgeted: 0, subRows: [{ key: 2, name: "RENT_MORTGAGE", budgeted: 0 }] }],
  });
  assert.deepEqual(changedRows, [{ categoryKey: 2, amount: 116_667 }]);
});

test("custom starter profile preserves manual category behavior", () => {
  assert.deepEqual(
    getBudgetStarterCategorySuggestions({
      currency: "EUR",
      profileKey: "custom",
      averageMonthlyIncome: 5000,
      householdSize: 2,
      dependentCount: 1,
    }),
    [],
  );
});

test("starter suggestions only update safely matched system categories", () => {
  const rows = [
    {
      key: 1,
      name: "HOUSING",
      budgeted: 1500,
      subRows: [
        {
          key: 2,
          name: "RENT_MORTGAGE",
          budgeted: 1000,
        },
        {
          key: 3,
          name: "UTILITIES",
          budgeted: 500,
        },
      ],
    },
    {
      key: 4,
      name: "FOOD",
      budgeted: 300,
      subRows: [
        {
          key: 5,
          name: "GROCERIES",
          budgeted: 200,
        },
        {
          key: 6,
          name: "CAFE_RESTAURANTS_BARS",
          budgeted: 100,
        },
      ],
    },
  ];

  const result = applyBudgetStarterCategorySuggestionsToBudgetRows(rows, [
    {
      key: "housing",
      labelKey: "budget-starter-category-housing",
      group: "essentials",
      monthlyAmount: 900,
    },
    {
      key: "groceries",
      labelKey: "budget-starter-category-groceries",
      group: "essentials",
      monthlyAmount: 120,
    },
  ], "EUR");

  assert.equal(result.matchedCount, 2);
  assert.deepEqual(result.matchedRows, [
    { categoryKey: 2, amount: 1000 },
    { categoryKey: 5, amount: 200 },
  ]);
  assert.equal(result.changedCount, 2);
  assert.deepEqual(result.changedRows, [
    { categoryKey: 2, amount: 900 },
    { categoryKey: 5, amount: 120 },
  ]);
  assert.notEqual(result.rows, rows);
  assert.equal(rows[0].budgeted, 1500);
  assert.equal(result.rows[0].budgeted, 1400);
  assert.equal(result.rows[0].subRows[0].budgeted, 900);
  assert.equal(result.rows[0].subRows[1].budgeted, 500);
  assert.equal(result.rows[1].budgeted, 220);
  assert.equal(result.rows[1].subRows[0].budgeted, 120);
  assert.equal(result.rows[1].subRows[1].budgeted, 100);
});

test("starter suggestions do not update read-only parents or unmatched categories", () => {
  const rows = [
    {
      key: 1,
      name: "HOUSING",
      budgeted: 1200,
      subRows: [
        {
          key: 2,
          name: "MAINTENANCE",
          budgeted: 200,
        },
      ],
    },
  ];

  const result = applyBudgetStarterCategorySuggestionsToBudgetRows(rows, [
    {
      key: "housing",
      labelKey: "budget-starter-category-housing",
      group: "essentials",
      monthlyAmount: 900,
    },
  ], "EUR");

  assert.equal(result.matchedCount, 0);
  assert.equal(result.changedCount, 0);
  assert.deepEqual(result.rows, rows);
  assert.equal(result.rows[0].budgeted, 1200);
  assert.equal(result.rows[0].subRows[0].budgeted, 200);
});

test("starter suggestions report already-applied editable matches without changing rows", () => {
  const rows = [
    {
      key: 1,
      name: "FOOD",
      budgeted: 300,
      subRows: [
        {
          key: 2,
          name: "GROCERIES",
          budgeted: 120,
        },
      ],
    },
  ];

  const result = applyBudgetStarterCategorySuggestionsToBudgetRows(rows, [
    {
      key: "groceries",
      labelKey: "budget-starter-category-groceries",
      group: "essentials",
      monthlyAmount: 120,
    },
  ], "EUR");

  assert.equal(result.matchedCount, 1);
  assert.deepEqual(result.matchedRows, [{ categoryKey: 2, amount: 120 }]);
  assert.equal(result.changedCount, 0);
  assert.deepEqual(result.changedRows, []);
  assert.deepEqual(result.rows, rows);
});

test("starter suggestions skip duplicate unsafe matches", () => {
  const rows = [
    {
      key: 1,
      name: "FOOD",
      budgeted: 400,
      subRows: [
        {
          key: 2,
          name: "GROCERIES",
          budgeted: 200,
        },
      ],
    },
    {
      key: 3,
      name: "FOOD-2",
      budgeted: 200,
      subRows: [
        {
          key: 4,
          name: "GROCERIES",
          budgeted: 100,
        },
      ],
    },
  ];

  const result = applyBudgetStarterCategorySuggestionsToBudgetRows(rows, [
    {
      key: "groceries",
      labelKey: "budget-starter-category-groceries",
      group: "essentials",
      monthlyAmount: 120,
    },
  ], "EUR");

  assert.equal(result.changedCount, 0);
  assert.deepEqual(result.rows, rows);
});

test("custom starter profile leaves manual budget rows unchanged", () => {
  const rows = [
    {
      key: 1,
      name: "custom savings",
      budgeted: 80,
      subRows: [],
    },
  ];

  assert.deepEqual(
    applyBudgetStarterCategorySuggestionsToBudgetRows(rows, [], "EUR"),
    {
      rows,
      matchedCount: 0,
      matchedRows: [],
      changedCount: 0,
      changedRows: [],
    },
  );
});

test("starter profile application updates editable rows and preserves metadata", () => {
  const rows = [
    {
      key: 1,
      name: "HOUSING",
      budgeted: 1500,
      icon: "home",
      textColor: "fixture-text-primary",
      bgColor: "fixture-bg-primary",
      isSystemCategory: true,
      subRows: [
        {
          key: 2,
          name: "RENT_MORTGAGE",
          budgeted: 1000,
          icon: "house",
          textColor: "fixture-text-nested",
          bgColor: "fixture-bg-nested",
          isSystemCategory: true,
        },
      ],
    },
    {
      key: 3,
      name: "GROCERIES",
      budgeted: 200,
      icon: "cart",
      textColor: "fixture-text-primary",
      bgColor: "fixture-bg-primary",
      isSystemCategory: true,
      subRows: [
        {
          key: 4,
          name: "GROCERIES",
          budgeted: 200,
          icon: "cart",
          textColor: "fixture-text-primary",
          bgColor: "fixture-bg-primary",
          isSystemCategory: true,
        },
      ],
    },
  ];

  const result = applyBudgetStarterProfileToBudgetRows({
    rows,
    currency: "EUR",
    profileKey: "single",
    averageMonthlyIncome: 4000,
  });

  assert.ok(result.suggestions.length > 0);
  assert.equal(result.matchedCount > 0, true);
  assert.equal(result.changedCount > 0, true);
  assert.notEqual(result.rows, rows);
  assert.equal(result.rows[0].icon, "home");
  assert.equal(result.rows[0].textColor, "fixture-text-primary");
  assert.equal(result.rows[0].bgColor, "fixture-bg-primary");
  assert.equal(result.rows[0].subRows?.[0].icon, "house");
  assert.equal(result.rows[0].subRows?.[0].budgeted, 1400);
  assert.equal(result.rows[1].subRows?.[0].budgeted, 560);
});

test("a starter suggestion is saved as the amount per occurrence of a category that is not monthly", () => {
  const rows = [
    {
      key: 1,
      name: "INSURANCE_AND_HEALTH",
      budgeted: 20,
      subRows: [
        { key: 2, name: "INSURANCE", budgeted: 240, recurrency: 1 },
        { key: 3, name: "HEALTH", budgeted: 0, recurrency: 12 },
      ],
    },
  ];
  const suggestions = [
    { key: "insurance", labelKey: "budget-starter-category-insurance", group: "planning", monthlyAmount: 105 },
    { key: "health", labelKey: "budget-starter-category-health", group: "essentials", monthlyAmount: 50 },
  ];

  const result = applyBudgetStarterCategorySuggestionsToBudgetRows(rows, suggestions, "EUR");

  assert.deepEqual(result.changedRows, [
    { categoryKey: 2, amount: 1260 },
    { categoryKey: 3, amount: 50 },
  ]);
  assert.equal(result.rows[0].subRows[0].budgeted, 1260);
  assert.equal(result.rows[0].budgeted, 155);
  assert.equal(
    applyBudgetStarterCategorySuggestionsToBudgetRows(result.rows, suggestions, "EUR").changedCount,
    0,
    "applying twice changes nothing",
  );
});

test("applying spending suggestions sets leaf amounts and recomputes their parent", () => {
  const rows = [
    {
      key: 1,
      name: "Housing",
      budgeted: 1000,
      subRows: [
        { key: 10, name: "Rent", budgeted: 800 },
        { key: 11, name: "Utilities", budgeted: 200 },
      ],
    },
    { key: 2, name: "Groceries", budgeted: 300, subRows: [] },
  ];

  const updated = applyBudgetAmountSuggestionsToBudgetRows(rows, [
    { amount: 900, categoryKey: 10 },
    { amount: 350, categoryKey: 2 },
  ]);

  assert.equal(updated[0].subRows?.[0].budgeted, 900);
  assert.equal(updated[0].subRows?.[1].budgeted, 200);
  assert.equal(updated[0].budgeted, 1100);
  assert.equal(updated[1].budgeted, 350);
  // A suggestion for a category the table does not show changes nothing.
  assert.deepEqual(
    applyBudgetAmountSuggestionsToBudgetRows(rows, [{ amount: 1, categoryKey: 99 }]),
    rows,
  );
});

test("previews the same monthly equivalent that it saves for a recurring income without a frequency", () => {
  const incomes = [{ id: "salary", name: "Salary", amount: 2000, isRecurrent: true }];

  assert.equal(calculateAverageMonthlyIncome(incomes), 2000);
  assert.deepEqual(toBudgetCreateIncomes(incomes), [{ ...incomes[0], amount: 2000, recurrency: "MONTHLY" }]);
});
