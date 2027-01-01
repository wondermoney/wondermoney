import type { AxiosInstance } from "axios";

import { useUser } from "@/lib/auth/user-context";
import { rememberFirstBudget } from "@/lib/budget/first-budget";
import type { BudgetVisibility } from "@/lib/budget/visibility";
import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";

import api from "../api";

interface Income {
  name: string;
  amount: number;
  isRecurrent: boolean;
  recurrency?: string;
}

export interface BudgetCreateRequest {
  houseHoldSize: number;
  dependentsNum: number;
  incomes: Income[];
  /** Chosen once, here: the budget cannot change it later. Defaults to `household`. */
  visibility?: BudgetVisibility;
}

export interface BudgetCreateResponse {
  budgetKey: number;
  firstBudget?: boolean;
}

export type BudgetCreateClient = Pick<AxiosInstance, "post">;

export function createBudget(
  {
    houseHoldSize,
    dependentsNum,
    incomes,
    visibility = "household",
  }: BudgetCreateRequest,
  apiClient: BudgetCreateClient = api,
) {
  return apiClient.post<BudgetCreateResponse>(`/v1/budget`, {
    houseHoldSize,
    dependentsNum,
    incomes,
    visibility,
  });
}

const useCreateBudget = () => {
  const user = useUser();
  return useAdditiveMutation({
    lists: [["budgets"], ["budgets-full"]],
    onSuccess: ({ data }) => {
      if (data.firstBudget && user) rememberFirstBudget(user.id, data.budgetKey);
    },
    mutationFn: (request: BudgetCreateRequest) => createBudget(request),
  });
};

export default useCreateBudget;
