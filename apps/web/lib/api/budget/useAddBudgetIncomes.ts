import type { AxiosInstance } from "axios";

import type { KeyedRequestConfig } from "@/lib/api/request-key";
import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";
import type { BudgetIncome } from "./useBudgetTemplateByYearAndMonth";

/** An income as a budget stores it: `amount` is its monthly equivalent or full one-time payment. */
export interface BudgetIncomeInput {
  name: string;
  amount: number;
  isRecurrent: boolean;
  recurrency?: string;
  oneTimeMonth?: number;
  /** The budget's income this one replaces (`budgetTemplateIncomeKey`); without it, it is added. */
  replaceIncomeKey?: number;
}

export interface BudgetAddIncomesRequest {
  budgetKey: number;
  incomes: BudgetIncomeInput[];
}

export interface BudgetAddIncomesResponse {
  incomes: (BudgetIncome & { budgetTemplateIncomeKey: number })[];
}

export type BudgetAddIncomesClient = Pick<AxiosInstance, "post">;

/**
 * Adds incomes to an existing budget. An income with a `replaceIncomeKey` replaces that income's
 * amount and frequency, and any other is added; the API answers with all of the budget's incomes.
 */
export function addBudgetIncomes(
  { budgetKey, incomes }: BudgetAddIncomesRequest,
  apiClient: BudgetAddIncomesClient = api,
  keyed?: KeyedRequestConfig,
) {
  return apiClient.post<BudgetAddIncomesResponse>(
    `/v1/budget/${budgetKey}/incomes`,
    { incomes },
    keyed,
  );
}

const useAddBudgetIncomes = () => {
  return useAdditiveMutation({
    lists: [["budget-template-year-month"]],
    mutationFn: (request: BudgetAddIncomesRequest, keyed) =>
      addBudgetIncomes(request, api, keyed),
  });
};

export default useAddBudgetIncomes;
