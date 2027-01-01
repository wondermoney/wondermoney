import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateGoals } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { goalActivityListQueryKey, goalQueryKey } from "./keys";

const useRestoreGoal = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => api.post(`/v1/goals/${goalKey}/restore`),
    onSuccess: () => {
      void invalidateGoals(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
    },
  });
};

export default useRestoreGoal;
