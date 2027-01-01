import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { useAdditiveMutation } from "@/lib/query/useAdditiveMutation";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { isLoanClosedError } from "../errors";
import { loanKeys } from "./keys";
import { invalidateAfterLoanChange } from "./loanInvalidation";
import type {
  LoanAdjustment,
  LoanAdjustmentRequest,
  LoanRatePeriod,
  LoanRatePeriodRequest,
} from "./types";

/**
 * A loan's balance adjustments and rate changes. Both reshape the outstanding balance, the
 * schedule and the projection, so a change refreshes the whole loan and the totals it feeds.
 */

export interface GetLoanAdjustmentsResponse {
  adjustments: LoanAdjustment[];
}

export interface GetLoanRatePeriodsResponse {
  ratePeriods: LoanRatePeriod[];
}

export async function getLoanAdjustments(
  loanId: number,
  apiClient: AxiosInstance = api,
): Promise<GetLoanAdjustmentsResponse> {
  const { data } = await apiClient.get<GetLoanAdjustmentsResponse>(
    `/v1/loan/${loanId}/adjustments`,
  );
  return data;
}

export async function getLoanRatePeriods(
  loanId: number,
  apiClient: AxiosInstance = api,
): Promise<GetLoanRatePeriodsResponse> {
  const { data } = await apiClient.get<GetLoanRatePeriodsResponse>(
    `/v1/loan/${loanId}/rate-periods`,
  );
  return data;
}

export function useLoanAdjustments(loanId: number) {
  return useQuery({
    queryKey: loanKeys.adjustments(loanId),
    queryFn: () => getLoanAdjustments(loanId),
  });
}

export function useLoanRatePeriods(loanId: number) {
  return useQuery({
    queryKey: loanKeys.ratePeriods(loanId),
    queryFn: () => getLoanRatePeriods(loanId),
  });
}

function useLoanHistoryMutations<Body>(
  loanId: number,
  resource: "adjustments" | "rate-periods",
) {
  const queryClient = useQueryClient();
  // `["loan", id]` covers the loan, its schedule, projection and this list.
  const onSuccess = () => invalidateAfterLoanChange(queryClient, loanId);
  // Closed since the page loaded: read again, the page offers to reopen it.
  const onError = (error: unknown) => {
    if (!isLoanClosedError(error)) return;
    void queryClient.invalidateQueries({ queryKey: loanKeys.detail(loanId) });
  };
  const path = `/v1/loan/${loanId}/${resource}`;

  return {
    create: useAdditiveMutation({
      lists: [loanKeys.detail(loanId)],
      mutationFn: (body: Body, keyed) =>
        api.post(path, body, { ...keyed, params: viewerTimeZoneParams() }),
      onError,
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ key, body }: { key: number; body: Partial<Body> }) =>
        api.patch(`${path}/${key}`, body, { params: viewerTimeZoneParams() }),
      onError,
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (key: number) =>
        api.delete(`${path}/${key}`, { params: viewerTimeZoneParams() }),
      onSuccess,
    }),
  };
}

export function useLoanAdjustmentMutations(loanId: number) {
  return useLoanHistoryMutations<LoanAdjustmentRequest>(loanId, "adjustments");
}

export function useLoanRateMutations(loanId: number) {
  return useLoanHistoryMutations<LoanRatePeriodRequest>(loanId, "rate-periods");
}
