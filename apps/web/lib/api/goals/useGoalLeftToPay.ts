import { useQuery } from "@tanstack/react-query";

import api from "../api";
import { goalLeftToPayQueryKey } from "./keys";
import type { GoalLeftToPayResponse } from "./types";

/** How long the form waits for it before going on without. */
const LEFT_TO_PAY_TIMEOUT_MS = 5_000;

/** Rejects when it takes too long, whatever the request is waiting on. */
function getLeftInTime(transactionKey: number) {
  let timer: ReturnType<typeof setTimeout>;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("What is left to pay took too long")),
      LEFT_TO_PAY_TIMEOUT_MS,
    );
  });
  const answer = api
    .get<GoalLeftToPayResponse>("/v1/goals/left-to-pay", {
      params: { transactionKey },
    })
    .then(({ data }) => data);
  return Promise.race([answer, tooLate]).finally(() => clearTimeout(timer));
}

/**
 * What goals can still pay toward a transaction, read each time it is asked for. Unknown when the
 * answer takes too long, or from a server up to v1.49.0: only a payment finds out then.
 */
export default function useGoalLeftToPay(
  transactionKey: number,
  { enabled }: { enabled: boolean },
) {
  return useQuery({
    queryKey: goalLeftToPayQueryKey(transactionKey),
    queryFn: () => getLeftInTime(transactionKey),
    enabled,
    gcTime: 0,
    retry: false,
    staleTime: 0,
  });
}
