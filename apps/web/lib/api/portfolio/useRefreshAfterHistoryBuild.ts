import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { invalidateAfterPortfolioTransaction } from "./portfolioInvalidation";

/**
 * Refreshes the portfolio's views once its history rebuild finishes (the
 * polled status leaves "processing"). The rebuilt history moves the same views
 * a manual transaction does, so it goes through the same helper: each key is
 * a prefix and is named once.
 */
export default function useRefreshAfterHistoryBuild(status?: string) {
  const queryClient = useQueryClient();
  const previousStatusRef = useRef(status);

  useEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = status;

    if (previousStatus === "processing" && status && status !== "processing") {
      void invalidateAfterPortfolioTransaction(queryClient);
    }
  }, [status, queryClient]);
}
