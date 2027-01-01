import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateGoals } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { withBalanceTimeZone } from "./balance-timezone";
import { goalActivityListQueryKey, goalQueryKey } from "./keys";
import type { UpdateGoalRequest, UpdateGoalResponse } from "./types";

const useUpdateGoal = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: UpdateGoalRequest) =>
      api.patch<UpdateGoalResponse>(`/v1/goals/${goalKey}`, withBalanceTimeZone(body)),
    onSuccess: () => {
      void invalidateGoals(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
    },
  });
};

export default useUpdateGoal;
