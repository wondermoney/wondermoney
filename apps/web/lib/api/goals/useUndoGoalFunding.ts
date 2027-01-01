import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateGoals } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { goalActivityListQueryKey, goalQueryKey } from "./keys";
import type { FundGoalTransactionResponse } from "./types";

/** Gives a goal back what it paid toward a transaction. The API refuses a second time. */
const useUndoGoalFunding = (goalKey: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (goalTransactionFundingKey: number) =>
      api.delete<FundGoalTransactionResponse>(
        `/v1/goals/${goalKey}/fund-transaction/${goalTransactionFundingKey}`,
      ),
    // After an error too: without an answer it may be undone, and a refused one was undone before.
    onSettled: () => {
      void invalidateGoals(queryClient);
      queryClient.invalidateQueries({ queryKey: goalQueryKey(goalKey) });
      queryClient.invalidateQueries({
        queryKey: goalActivityListQueryKey(goalKey),
      });
    },
  });
};

export default useUndoGoalFunding;
