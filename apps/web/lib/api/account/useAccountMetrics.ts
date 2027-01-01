import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";
import type { GetAccountsMetricsResponse } from "./useAccountsMetrics";

export async function getAccountMetrics(
  accountId: string | number,
  apiClient: AxiosInstance = api,
): Promise<GetAccountsMetricsResponse> {
  const { data } = await apiClient.get<GetAccountsMetricsResponse>(
    `/v1/account/${accountId}/metrics`,
  );
  return data;
}

export default function useAccountsMetrics<R = GetAccountsMetricsResponse>(
  accountId: string | number,
  options?: Omit<
    UseQueryOptions<GetAccountsMetricsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["account-metrics", accountId],
    queryFn: () => getAccountMetrics(accountId),
    ...options,
  });
}
