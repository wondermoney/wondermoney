import assert from "node:assert/strict";

import { test } from "vitest";

import {
  addBudgetIncomes,
  type BudgetAddIncomesClient,
} from "../useAddBudgetIncomes";

test("incomes are sent to the budget they name, each with the income it replaces if any", async () => {
  const calls: { url: string; body: unknown }[] = [];
  const client = {
    post: async (url: string, body: unknown) => {
      calls.push({ url, body });
      return { data: { incomes: [] } };
    },
  } as BudgetAddIncomesClient;
  const incomes = [
    {
      amount: 1234.56,
      isRecurrent: true,
      name: "Net salary",
      recurrency: "MONTHLY",
      replaceIncomeKey: 3,
    },
    {
      amount: 183.34,
      isRecurrent: true,
      name: "Allowances",
      recurrency: "ANNUALLY",
    },
  ];

  await addBudgetIncomes({ budgetKey: 7, incomes }, client);

  assert.deepEqual(calls, [{ url: "/v1/budget/7/incomes", body: { incomes } }]);
});
