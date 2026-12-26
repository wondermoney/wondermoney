import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type { LoanOverview } from "./types";

export interface GetLoanOverviewResponse {
  overview: LoanOverview;
}

async function getLoanOverview(
  apiClient: AxiosInstance = api,
): Promise<GetLoanOverviewResponse> {
  const { data } = await apiClient.get<GetLoanOverviewResponse>(
    "/v1/loan/overview",
    { params: viewerTimeZoneParams() },
  );
  return data;
}

export default function useLoanOverview<R = GetLoanOverviewResponse>(
  options?: Omit<
    UseQueryOptions<GetLoanOverviewResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...loanKeys.overview(), viewerTimeZoneParams()],
    queryFn: () => getLoanOverview(),
    ...options,
  });
}
