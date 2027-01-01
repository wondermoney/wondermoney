import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { goalActivityListQueryKey, goalQueryKey, goalsQueryKey } from "./keys";
import type { FundGoalTransactionRequest, FundGoalTransactionResponse } from "./types";

const useFundGoalTransaction = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [goalsQueryKey, goalQueryKey(goalKey), goalActivityListQueryKey(goalKey)],
    mutationFn: (body: FundGoalTransactionRequest) =>
      api.post<FundGoalTransactionResponse>(`/v1/goals/${goalKey}/fund-transaction`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: goalsQueryKey });
      void invalidateBudgets(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
    },
  });
};

export default useFundGoalTransaction;
