import { useQuery, type UseQueryOptions } from "@tanstack/react-query";

import { getBudget, type GetBudgetResponse } from "./getBudget";

export default function useBudget<R = GetBudgetResponse>(
  budgetKey: number,
  options?: Omit<
    UseQueryOptions<GetBudgetResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["budget", budgetKey],
    queryFn: () => getBudget(budgetKey),
    ...options,
  });
}
