import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { loanKeys } from "./keys";
import type { LoanSchedule } from "./types";

export interface GetLoanScheduleResponse {
  schedule: LoanSchedule;
}

async function getLoanSchedule(
  loanId: number,
  apiClient: AxiosInstance = api,
): Promise<GetLoanScheduleResponse> {
  const { data } = await apiClient.get<GetLoanScheduleResponse>(
    `/v1/loan/${loanId}/schedule`,
    { params: viewerTimeZoneParams() },
  );
  return data;
}

export default function useLoanSchedule<R = GetLoanScheduleResponse>(
  loanId: number,
  options?: Omit<
    UseQueryOptions<GetLoanScheduleResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...loanKeys.schedule(loanId), viewerTimeZoneParams()],
    queryFn: () => getLoanSchedule(loanId),
    enabled: loanId !== undefined && loanId !== null,
    ...options,
  });
}
