import assert from "node:assert/strict";

import { test } from "vitest";

import { budgetIncomeTotals, proposeReplacedIncomes } from "./budget-incomes";

const income = (
  budgetTemplateIncomeKey: number,
  name: string,
  amount = 1000,
  recurrency = "MONTHLY",
) => ({ amount, budgetTemplateIncomeKey, name, recurrency });

const BOTH = ["net_salary", "salary_allowances"] as const;

test("a wizard-made budget's salary is the net salary's match, and the allowances are added", () => {
  assert.deepEqual(
    proposeReplacedIncomes(BOTH, [income(3, "Salary", 1750, "MONTHLY_14")]),
    { net_salary: 3 },
  );
});

test.each([
  ["Salário", "Subsídio de Natal"],
  ["Salario", "Paga extra de Navidad"],
  ["Stipendio", "Tredicesima"],
  ["Salários", "Subsídios"],
  ["Salary", "Allowances"],
  ["Salarios", "Pagas-extra"],
  ["My salary", "Holiday and Christmas allowances"],
  ["Salário líquido", "Subsídios de férias e de Natal"],
])(
  "matches %s and %s by word in any of the app's languages",
  (salaryName, allowanceName) => {
    assert.deepEqual(
      proposeReplacedIncomes(BOTH, [
        income(1, "Rent from the flat"),
        income(2, allowanceName),
        income(5, salaryName),
      ]),
      { net_salary: 5, salary_allowances: 2 },
    );
  },
);

test("the budget's only income is the net salary's match whatever its name, unless it names holiday pay", () => {
  assert.deepEqual(proposeReplacedIncomes(BOTH, [income(4, "Wages")]), {
    net_salary: 4,
  });
  assert.deepEqual(
    proposeReplacedIncomes(BOTH, [income(4, "Christmas allowance")]),
    { salary_allowances: 4 },
  );
});

test("a one-time refund cannot be mistaken for the salary to replace", () => {
  const refund = { ...income(4, "Refund", 1200), oneTimeMonth: 202612 };
  assert.deepEqual(proposeReplacedIncomes(BOTH, [refund]), {});
});

test("with several incomes and none naming a salary, the net salary is added", () => {
  assert.deepEqual(
    proposeReplacedIncomes(BOTH, [income(1, "Wages"), income(2, "Rent")]),
    {},
  );
});

test("adds a salary beside the only income when that income is holiday pay", () => {
  assert.deepEqual(
    proposeReplacedIncomes(["net_salary"], [income(4, "Christmas allowance")]),
    {},
  );
});

test("of two salaries the oldest is proposed, and incomes without a key are never proposed", () => {
  assert.deepEqual(
    proposeReplacedIncomes(
      ["net_salary"],
      [
        income(9, "Salary"),
        income(2, "Salary"),
        { amount: 10, name: "Salary", recurrency: "MONTHLY" },
      ],
    ),
    { net_salary: 2 },
  );
  assert.deepEqual(
    proposeReplacedIncomes(
      ["net_salary"],
      [{ amount: 10, name: "Salary", recurrency: "MONTHLY" }],
    ),
    {},
  );
});

test("the totals take a replaced income's amount out and add the saved ones, without binary noise", () => {
  const budget = [income(3, "Salary", 1750.1), income(4, "Rent", 0.2)];
  assert.deepEqual(
    budgetIncomeTotals(budget, [
      { amount: 1234.56, replaceIncomeKey: 3 },
      { amount: 183.34 },
    ]),
    { after: 1418.1, current: 1750.3 },
  );
  assert.deepEqual(budgetIncomeTotals(budget, []), {
    after: 1750.3,
    current: 1750.3,
  });
});

test("the totals keep the third decimal of a currency that has one", () => {
  assert.deepEqual(
    budgetIncomeTotals(
      [income(3, "Salary", 1750.255), income(4, "Rent", 100.25)],
      [{ amount: 0.1 }],
    ),
    { after: 1850.605, current: 1850.505 },
  );
});

test("a word inside another word cannot nominate an unrelated income for replacement", () => {
  assert.deepEqual(
    proposeReplacedIncomes(BOTH, [
      income(1, "Prenatal benefit"),
      income(2, "Nonsalary grant"),
      income(3, "Salary"),
      income(4, "Christmas allowance"),
    ]),
    { net_salary: 3, salary_allowances: 4 },
  );
});
