import { useMutation } from "@tanstack/react-query";

import api from "../api";
import type { BudgetIncomeInput } from "./useAddBudgetIncomes";

interface BudgetIncomeRef {
  budgetKey: number;
  /** The income's `budgetTemplateIncomeKey`. */
  incomeKey: number;
}

/** Update only the income fields the user changed. */
export const useEditBudgetIncome = () =>
  useMutation({
    mutationFn: ({
      budgetKey,
      incomeKey,
      income,
    }: BudgetIncomeRef & {
      income: Partial<Omit<BudgetIncomeInput, "replaceIncomeKey">>;
    }) => api.patch(`/v1/budget/${budgetKey}/incomes/${incomeKey}`, income),
  });

/** Removes one of a budget's incomes. */
export const useDeleteBudgetIncome = () =>
  useMutation({
    mutationFn: ({ budgetKey, incomeKey }: BudgetIncomeRef) =>
      api.delete(`/v1/budget/${budgetKey}/incomes/${incomeKey}`),
  });
