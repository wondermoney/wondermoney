import { useQuery } from "@tanstack/react-query";

import api from "../api";
import { goalLeftToPayQueryKey } from "./keys";
import type { GoalLeftToPayResponse } from "./types";

/**
 * What goals can still pay toward a transaction, read each time it is asked for. Servers up to
 * v1.49.0 refuse the question: what is left is unknown then, and only a payment finds out.
 */
export default function useGoalLeftToPay(
  transactionKey: number,
  { enabled }: { enabled: boolean },
) {
  return useQuery({
    queryKey: goalLeftToPayQueryKey(transactionKey),
    queryFn: async () => {
      const { data } = await api.get<GoalLeftToPayResponse>(
        "/v1/goals/left-to-pay",
        { params: { transactionKey } },
      );
      return data.amounts;
    },
    enabled,
    gcTime: 0,
    retry: false,
    staleTime: 0,
  });
}
