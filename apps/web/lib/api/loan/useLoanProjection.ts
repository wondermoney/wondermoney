import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type { LoanProjection, LoanProjectionFilters } from "./types";

export interface GetLoanProjectionResponse {
  projection: LoanProjection;
}

async function getLoanProjection(
  loanId: number,
  filters: LoanProjectionFilters = {},
  apiClient: AxiosInstance = api,
): Promise<GetLoanProjectionResponse> {
  const { data } = await apiClient.get<GetLoanProjectionResponse>(
    `/v1/loan/${loanId}/projection`,
    { params: { ...filters, ...viewerTimeZoneParams() } },
  );
  return data;
}

export default function useLoanProjection<R = GetLoanProjectionResponse>(
  loanId: number,
  filters: LoanProjectionFilters = {},
  options?: Omit<
    UseQueryOptions<GetLoanProjectionResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...loanKeys.projection(loanId, filters), viewerTimeZoneParams()],
    queryFn: () => getLoanProjection(loanId, filters),
    enabled: loanId !== undefined && loanId !== null,
    ...options,
  });
}
