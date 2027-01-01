import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { availableToAssignQueryKey, goalActivityListQueryKey, goalQueryKey, goalsQueryKey } from "./keys";
import type { MoveGoalMoneyOutRequest } from "./types";

const useMoveGoalMoneyOut = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [goalsQueryKey, goalQueryKey(goalKey), goalActivityListQueryKey(goalKey)],
    mutationFn: (body: MoveGoalMoneyOutRequest) => api.post(`/v1/goals/${goalKey}/move-out`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: goalsQueryKey });
      void invalidateBudgets(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: availableToAssignQueryKey });
    },
  });
};

export default useMoveGoalMoneyOut;
