import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type { LoanRepayment } from "./types";

export interface GetLoanRepaymentsResponse {
  repayments: LoanRepayment[];
}

async function getLoanRepayments(
  loanId: number,
  apiClient: AxiosInstance = api,
): Promise<GetLoanRepaymentsResponse> {
  const { data } = await apiClient.get<GetLoanRepaymentsResponse>(
    `/v1/loan/${loanId}/repayments`,
    { params: viewerTimeZoneParams() },
  );
  return data;
}

export default function useLoanRepayments<R = GetLoanRepaymentsResponse>(
  loanId: number,
  options?: Omit<
    UseQueryOptions<GetLoanRepaymentsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...loanKeys.repayments(loanId), viewerTimeZoneParams()],
    queryFn: () => getLoanRepayments(loanId),
    enabled: loanId !== undefined && loanId !== null,
    ...options,
  });
}
