import assert from "node:assert/strict";

import { test } from "vitest";

import type { Category } from "@/lib/api/category/useCategories";

import {
  calculatorHandoffDestinationPath,
  calculatorHandoffMonthlyEquivalent,
  decodeCalculatorHandoffCookie,
  encodeCalculatorHandoffCookie,
  parseCalculatorHandoffPayload,
  positiveHandoffAmount,
  resolveSuggestedCategoryKey,
} from "./schema";

const SAMPLE_CATEGORIES: Category[] = [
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
        name: "RENT_AND_MAINTENANCE",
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
        name: "TAXES_AND_GOVERNMENT_FEES",
        textColor: "#111",
      },
      {
        bgColor: "#eee",
        categoryKey: 22,
        isSystemCategory: true,
        name: "INSURANCE",
        textColor: "#111",
      },
    ],
    isSystemCategory: true,
    name: "GOVERNMENT_AND_NON_PROFIT",
    textColor: "#111",
  },
];

const mortgageItem = {
  amount: 850,
  id: "mortgage_payment",
  recurrency: "MONTHLY",
  suggestedCategory: "MORTGAGE",
};

const mortgageHandoff = {
  currency: "EUR",
  items: [mortgageItem],
  locale: "en",
  source: "toolMortgage",
  target: "budget",
  version: 1,
};

test("refuses a proposed amount that rounds to zero", () => {
  assert.equal(
    parseCalculatorHandoffPayload({
      ...mortgageHandoff,
      items: [{ ...mortgageItem, amount: 0.001 }],
    }),
    null,
  );
});

test("refuses repeated item or income identifiers", () => {
  assert.equal(
    parseCalculatorHandoffPayload({
      ...mortgageHandoff,
      items: [mortgageItem, { ...mortgageItem, amount: 900 }],
    }),
    null,
  );
  const salary = { amount: 1200, id: "net_salary", recurrency: "MONTHLY" };
  assert.equal(
    parseCalculatorHandoffPayload({
      ...mortgageHandoff,
      incomes: [salary, { ...salary, amount: 1300 }],
    }),
    null,
  );
});

test("validates budget and goal handoffs and round-trips through cookie encoding", () => {
  const budget = parseCalculatorHandoffPayload({
    currency: "EUR",
    items: [
      {
        amount: 842.556,
        id: "mortgage_payment",
        recurrency: "MONTHLY",
        suggestedCategory: "MORTGAGE",
      },
    ],
    locale: "pt",
    source: "toolMortgage",
    target: "budget",
    version: 1,
  });

  assert.ok(budget && budget.target === "budget");
  assert.equal(budget.items[0]?.amount, 842.56);

  const encoded = encodeCalculatorHandoffCookie(budget);
  assert.deepEqual(decodeCalculatorHandoffCookie(encoded), budget);

  const goal = parseCalculatorHandoffPayload(
    JSON.stringify({
      currency: "EUR",
      goal: {
        monthlyContributionTarget: 150.25,
        presetKey: "irs_payable",
        targetAmount: 1803,
      },
      locale: "en",
      source: "toolIrsAnnual",
      target: "goal",
      version: 1,
    }),
  );

  assert.ok(goal && goal.target === "goal");
  assert.equal(goal.goal.targetAmount, 1803);
  assert.equal(goal.goal.monthlyContributionTarget, 150.25);
});

test("rejects invalid tools, amounts, unknown fields, and tampered cookies", () => {
  assert.equal(parseCalculatorHandoffPayload(null), null);
  assert.equal(parseCalculatorHandoffPayload("not-json"), null);
  assert.equal(
    parseCalculatorHandoffPayload({
      currency: "EUR",
      items: [
        {
          amount: -10,
          id: "mortgage_payment",
          recurrency: "MONTHLY",
          suggestedCategory: "MORTGAGE",
        },
      ],
      locale: "en",
      source: "toolMortgage",
      target: "budget",
      version: 1,
    }),
    null,
  );
  assert.equal(
    parseCalculatorHandoffPayload({
      currency: "EUR",
      items: [
        {
          amount: 500,
          id: "unknown_item",
          recurrency: "MONTHLY",
          suggestedCategory: "MORTGAGE",
        },
      ],
      locale: "en",
      source: "toolMortgage",
      target: "budget",
      version: 1,
    }),
    null,
  );
  assert.equal(decodeCalculatorHandoffCookie("!!!invalid!!!"), null);
});

test("accepts the net salary, allowance and savings goal handoffs", () => {
  const netSalary = parseCalculatorHandoffPayload({
    currency: "EUR",
    incomes: [
      { amount: 1234.56, id: "net_salary", recurrency: "MONTHLY" },
      { amount: 2200.02, id: "salary_allowances", recurrency: "ANNUALLY" },
    ],
    items: [],
    locale: "pt",
    source: "toolNetSalary",
    target: "budget",
    version: 1,
  });
  assert.ok(netSalary && netSalary.target === "budget");
  assert.deepEqual(
    netSalary.incomes?.map((income) => [income.id, income.amount]),
    [
      ["net_salary", 1234.56],
      ["salary_allowances", 2200.02],
    ],
  );

  for (const [source, presetKey] of [
    ["toolChristmasAllowance", "christmas_allowance"],
    ["toolHolidayAllowance", "holiday_allowance"],
  ] as const) {
    const allowance = parseCalculatorHandoffPayload({
      currency: "EUR",
      goal: { presetKey, targetAmount: 987.65 },
      locale: "en",
      source,
      target: "goal",
      version: 1,
    });
    assert.ok(allowance && allowance.target === "goal");
    assert.equal(allowance.goal.presetKey, presetKey);
  }

  const savings = parseCalculatorHandoffPayload({
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 151.23,
      presetKey: "savings_goal",
      targetAmount: 10000,
      targetMonths: 60,
    },
    locale: "es",
    source: "toolSavingsGoal",
    target: "goal",
    version: 1,
  });
  assert.ok(savings && savings.target === "goal");
  assert.equal(savings.goal.targetMonths, 60);
});

test("accepts the FIRE calculator's goal and an allowance's monthly twelfth", () => {
  const fire = {
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 800,
      presetKey: "financial_independence",
      targetAmount: 600000,
    },
    locale: "pt",
    source: "pageFireCalculator",
    target: "goal",
    version: 1,
  };
  const twelfths = {
    ...fire,
    goal: {
      monthlyContributionTarget: 93.75,
      presetKey: "christmas_allowance",
      targetAmount: 1125,
    },
    source: "toolChristmasAllowance",
  };
  for (const handoff of [fire, twelfths]) {
    const parsed = parseCalculatorHandoffPayload(JSON.stringify(handoff));
    assert.deepEqual(parsed, handoff);
    assert.deepEqual(
      decodeCalculatorHandoffCookie(encodeCalculatorHandoffCookie(parsed!)),
      handoff,
    );
  }
});

test("accepts the electricity comparison's budget line and the compound interest goal", () => {
  const electricity = {
    currency: "EUR",
    items: [
      {
        amount: 47.83,
        id: "electricity",
        recurrency: "MONTHLY",
        suggestedCategory: "ELECTRICITY",
      },
    ],
    locale: "pt",
    source: "toolElectricityTariffComparison",
    target: "budget",
    version: 1,
  };
  const compoundInterest = {
    currency: "EUR",
    goal: {
      monthlyContributionTarget: 200,
      presetKey: "investment_goal",
      targetAmount: 144573,
      targetMonths: 240,
    },
    locale: "it",
    source: "toolCompoundInterest",
    target: "goal",
    version: 1,
  };
  const frenchCompoundInterest = { ...compoundInterest, locale: "fr" };
  const germanCompoundInterest = { ...compoundInterest, locale: "de" };
  for (const handoff of [electricity, compoundInterest, frenchCompoundInterest, germanCompoundInterest]) {
    const parsed = parseCalculatorHandoffPayload(JSON.stringify(handoff));
    assert.deepEqual(parsed, handoff);
    assert.deepEqual(
      decodeCalculatorHandoffCookie(encodeCalculatorHandoffCookie(parsed!)),
      handoff,
    );
  }
});

test("accepts the Porta 65 rent and the two loan instalments", () => {
  const rent = {
    currency: "EUR",
    items: [
      {
        amount: 540.35,
        id: "rent_to_pay",
        recurrency: "MONTHLY",
        suggestedCategory: "RENT_AND_MAINTENANCE",
      },
    ],
    locale: "pt",
    source: "toolPorta65",
    target: "budget",
    version: 1,
  };
  const loan = {
    ...rent,
    items: [
      {
        amount: 650.81,
        id: "loan_payment",
        recurrency: "MONTHLY",
        suggestedCategory: "LOAN",
      },
    ],
  };
  for (const handoff of [
    rent,
    { ...loan, source: "toolEarlyRepayment" },
    { ...loan, locale: "es", source: "toolPersonalLoan" },
  ]) {
    const parsed = parseCalculatorHandoffPayload(JSON.stringify(handoff));
    assert.deepEqual(parsed, handoff);
    assert.deepEqual(
      decodeCalculatorHandoffCookie(encodeCalculatorHandoffCookie(parsed!)),
      handoff,
    );
  }
});

test("rejects an empty budget handoff, unknown incomes and out-of-range goal periods", () => {
  const budget = {
    currency: "EUR",
    items: [],
    locale: "pt",
    source: "toolNetSalary",
    target: "budget",
    version: 1,
  };
  assert.equal(parseCalculatorHandoffPayload(budget), null);
  assert.equal(parseCalculatorHandoffPayload({ ...budget, incomes: [] }), null);
  assert.equal(
    parseCalculatorHandoffPayload({
      ...budget,
      incomes: [{ amount: 100, id: "bonus", recurrency: "MONTHLY" }],
    }),
    null,
  );
  assert.equal(
    parseCalculatorHandoffPayload({
      ...budget,
      incomes: [{ amount: 0, id: "net_salary", recurrency: "MONTHLY" }],
    }),
    null,
  );

  const goal = {
    currency: "EUR",
    locale: "pt",
    source: "toolSavingsGoal",
    target: "goal",
    version: 1,
  };
  for (const targetMonths of [0, 1.5, 1201]) {
    assert.equal(
      parseCalculatorHandoffPayload({
        ...goal,
        goal: { presetKey: "savings_goal", targetAmount: 1000, targetMonths },
      }),
      null,
    );
  }
});

test("destination paths never contain query parameters, hashes, or personal amounts", () => {
  const budgetPath = calculatorHandoffDestinationPath({
    locale: "pt",
    target: "budget",
  });
  const goalPath = calculatorHandoffDestinationPath({
    locale: "es",
    target: "goal",
  });

  assert.equal(budgetPath, "/pt/budgets/from-calculator");
  assert.equal(goalPath, "/es/goals/from-calculator");
  assert.equal(budgetPath.includes("?"), false);
  assert.equal(goalPath.includes("?"), false);
  assert.equal(budgetPath.includes("#"), false);
  assert.equal(goalPath.includes("#"), false);
});

test("resolves suggested categories against the user's real WonderMoney categories", () => {
  assert.equal(resolveSuggestedCategoryKey("MORTGAGE", SAMPLE_CATEGORIES), 11);
  assert.equal(
    resolveSuggestedCategoryKey("RENT_AND_MAINTENANCE", SAMPLE_CATEGORIES),
    12,
  );
  assert.equal(
    resolveSuggestedCategoryKey("TAXES_AND_GOVERNMENT_FEES", SAMPLE_CATEGORIES),
    21,
  );
  assert.equal(resolveSuggestedCategoryKey("INSURANCE", SAMPLE_CATEGORIES), 22);
  assert.equal(
    resolveSuggestedCategoryKey("EDUCATION", SAMPLE_CATEGORIES),
    null,
  );
});

test("puts electricity in its own category, never in another bill's", () => {
  const utilities = (names: string[]): Category => ({
    bgColor: "#eee",
    categoryKey: 4,
    childCategory: names.map((name, index) => ({
      bgColor: "#eee",
      categoryKey: 41 + index,
      isSystemCategory: true,
      name,
      textColor: "#111",
    })),
    isSystemCategory: true,
    name: "UTILITIES",
    textColor: "#111",
  });
  assert.equal(
    resolveSuggestedCategoryKey("ELECTRICITY", [
      ...SAMPLE_CATEGORIES,
      utilities(["WATER", "ELECTRICITY"]),
    ]),
    42,
  );
  assert.equal(
    resolveSuggestedCategoryKey("ELECTRICITY", [
      ...SAMPLE_CATEGORIES,
      utilities(["WATER", "GAS"]),
    ]),
    null,
  );
});

test("puts a loan only in a category for loans, which the person made", () => {
  // Never the mortgage's or another bill's: the loan can be for anything.
  assert.equal(resolveSuggestedCategoryKey("LOAN", SAMPLE_CATEGORIES), null);
  const ownLoans: Category = {
    bgColor: "#eee",
    categoryKey: 5,
    childCategory: [
      {
        bgColor: "#eee",
        categoryKey: 51,
        isSystemCategory: false,
        name: "Loans",
        textColor: "#111",
      },
    ],
    isSystemCategory: false,
    name: "Debts",
    textColor: "#111",
  };
  assert.equal(
    resolveSuggestedCategoryKey("LOAN", [...SAMPLE_CATEGORIES, ownLoans]),
    51,
  );
});

test("resolves suggested categories to subcategories only, never a household's own group", () => {
  const ownGroup: Category = {
    bgColor: "#eee",
    categoryKey: 3,
    childCategory: [],
    isSystemCategory: false,
    name: "Insurance",
    textColor: "#111",
  };

  assert.equal(
    resolveSuggestedCategoryKey("INSURANCE", [ownGroup, ...SAMPLE_CATEGORIES]),
    22,
  );
  assert.equal(resolveSuggestedCategoryKey("INSURANCE", [ownGroup]), null);
});

test("calculates monthly equivalents for monthly and annual recurrencies", () => {
  assert.equal(calculatorHandoffMonthlyEquivalent(600, "MONTHLY", "EUR"), 600);
  assert.equal(calculatorHandoffMonthlyEquivalent(1200, "ANNUALLY", "EUR"), 100);
  assert.equal(calculatorHandoffMonthlyEquivalent(12.018, "ANNUALLY", "KWD"), 1.002);
  assert.equal(calculatorHandoffMonthlyEquivalent(90, "ANNUALLY", "JPY"), 8);
});

test("calculator amounts and monthly equivalents round exact half cents up", () => {
  assert.equal(calculatorHandoffMonthlyEquivalent(0.42, "ANNUALLY", "EUR"), 0.04);
  assert.equal(calculatorHandoffMonthlyEquivalent(10.075, "MONTHLY", "EUR"), 10.08);
  assert.equal(positiveHandoffAmount(10.075), 10.08);
});
