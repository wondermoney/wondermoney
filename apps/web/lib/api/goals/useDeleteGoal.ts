import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateGoals } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { goalActivityListQueryKey, goalQueryKey } from "./keys";

const useDeleteGoal = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => api.delete(`/v1/goals/${goalKey}`),
    onSuccess: () => {
      void invalidateGoals(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({ queryKey: goalActivityListQueryKey(goalKey) });
    },
  });
};

export default useDeleteGoal;
