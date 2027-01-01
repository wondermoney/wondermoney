import { useQueryClient } from "@tanstack/react-query";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { withBalanceTimeZone } from "./balance-timezone";
import { goalsQueryKey } from "./keys";
import type { CreateGoalRequest, CreateGoalResponse } from "./types";

const useCreateGoal = () => {
  const queryClient = useQueryClient();

  return useAdditiveMutation({
    lists: [goalsQueryKey],
    mutationFn: (body: CreateGoalRequest) => api.post<CreateGoalResponse>("/v1/goals", withBalanceTimeZone(body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: goalsQueryKey });
      void invalidateBudgets(queryClient);
    },
  });
};

export default useCreateGoal;
