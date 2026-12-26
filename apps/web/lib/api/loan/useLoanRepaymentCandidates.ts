import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type {
  LoanRepaymentCandidate,
  LoanRepaymentCandidatesFilters,
} from "./types";

export interface GetLoanRepaymentCandidatesResponse {
  candidates: LoanRepaymentCandidate[];
}

async function getLoanRepaymentCandidates(
  loanId: number,
  filters: LoanRepaymentCandidatesFilters = {},
  apiClient: AxiosInstance = api,
): Promise<GetLoanRepaymentCandidatesResponse> {
  const { data } = await apiClient.get<GetLoanRepaymentCandidatesResponse>(
    `/v1/loan/${loanId}/repayment-candidates`,
    {
      params: {
        ...filters,
        includeUnpriced: true,
        ...viewerTimeZoneParams(),
      },
    },
  );
  return data;
}

export default function useLoanRepaymentCandidates<
  R = GetLoanRepaymentCandidatesResponse,
>(
  loanId: number,
  filters: LoanRepaymentCandidatesFilters = {},
  options?: Omit<
    UseQueryOptions<GetLoanRepaymentCandidatesResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [
      ...loanKeys.repaymentCandidates(loanId, filters),
      viewerTimeZoneParams(),
    ],
    queryFn: () => getLoanRepaymentCandidates(loanId, filters),
    enabled: loanId !== undefined && loanId !== null,
    ...options,
  });
}
