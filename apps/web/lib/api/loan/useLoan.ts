import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type { LoanDetail } from "./types";

export interface GetLoanResponse {
  loan: LoanDetail;
}

async function getLoan(
  loanId: number,
  apiClient: AxiosInstance = api,
): Promise<GetLoanResponse> {
  const { data } = await apiClient.get<GetLoanResponse>(`/v1/loan/${loanId}`, {
    params: viewerTimeZoneParams(),
  });
  return data;
}

export default function useLoan<R = GetLoanResponse>(
  loanId: number,
  options?: Omit<
    UseQueryOptions<GetLoanResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...loanKeys.detail(loanId), viewerTimeZoneParams()],
    queryFn: () => getLoan(loanId),
    enabled: loanId !== undefined && loanId !== null,
    ...options,
  });
}
