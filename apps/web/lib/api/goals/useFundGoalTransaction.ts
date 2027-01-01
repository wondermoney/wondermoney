import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";
import { invalidateGoals } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { goalActivityListQueryKey, goalQueryKey, goalsQueryKey } from "./keys";
import type { FundGoalTransactionRequest, FundGoalTransactionResponse } from "./types";

const useFundGoalTransaction = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [goalsQueryKey, goalQueryKey(goalKey), goalActivityListQueryKey(goalKey)],
    mutationFn: (body: FundGoalTransactionRequest, keyed) =>
      api.post<FundGoalTransactionResponse>(`/v1/goals/${goalKey}/fund-transaction`, body, keyed),
    onSuccess: () => {
      void invalidateGoals(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
    },
  });
};

export default useFundGoalTransaction;
