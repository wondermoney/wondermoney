import type { AxiosInstance } from "axios";

import api from "../api";
import type { Budget } from "./useBudgets";

export interface GetBudgetResponse {
  budget: Budget;
}

/** One budget's settings (`GET /v1/budget/:budgetKey`); hook-free, so a server page can call it. */
export async function getBudget(
  budgetKey: number,
  apiClient: AxiosInstance = api,
): Promise<GetBudgetResponse> {
  const { data } = await apiClient.get<GetBudgetResponse>(
    `/v1/budget/${budgetKey}`,
  );
  return data;
}
