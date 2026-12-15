import type { QueryClient } from "@tanstack/react-query";

import { invalidateNetWorth } from "@/lib/utils/queryInvalidation";

import { invalidateSecuredAssets } from "./secured-assets";

/**
 * After a loan is created or changed: the loans list and overview (`["loans"]`
 * covers `["loans", "overview"]`), the loan's page with everything under
 * `["loan", id]` (its repayments, candidates, schedule, projection and
 * history), the asset it is secured against, and net worth today and over
 * time. Each key is named once; naming a sub-key as well would fetch it twice.
 */
export const invalidateAfterLoanChange = (
  queryClient: QueryClient,
  loanId?: number | string,
) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["loans"] }),
    loanId === undefined
      ? undefined
      : queryClient.invalidateQueries({ queryKey: ["loan", loanId] }),
    invalidateNetWorth(queryClient),
    invalidateSecuredAssets(queryClient),
  ]);
