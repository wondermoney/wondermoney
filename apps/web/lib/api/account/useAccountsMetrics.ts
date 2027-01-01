import {
  keepPreviousData,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import api from "../api";
import type { AmountsCompleteness } from "../completeness";
import { type DateRange, transactionDateRangeParams } from "../date-range";

export interface AccountMetrics {
  type: "inflow" | "outflow";
  accountKey: number;
  /** Null when the account is stored with a blank name. */
  accountName: string | null;
  currencyCode: SupportedCurrencyCodes;
  transactionType: string;
  inflowCurrentPeriod: number;
  outflowCurrentPeriod: number;
  transactionCountCurrentPeriod: number;
  inflowPastPeriod: number;
  outflowPastPeriod: number;
  transactionCountPastPeriod: number;
  inflowDelta: number;
  inflowDeltaPercentage: number;
  outflowDelta: number;
  outflowDeltaPercentage: number;
  transactionCountDelta: number;
  transactionCountDeltaPercentage: number;
}

export type GetAccountsMetricsResponse = {
  completeness?: AmountsCompleteness;
  currencyCode?: string;
  metrics: AccountMetrics[];
};

export async function getAccountsMetrics(
  params: DateRange,
  apiClient: AxiosInstance = api,
): Promise<GetAccountsMetricsResponse> {
  const _params = transactionDateRangeParams(params);
  const { data } = await apiClient.get<GetAccountsMetricsResponse>(
    "/v1/account/metrics",
    {
      params: _params,
    },
  );
  return data;
}

export default function useAccountsMetrics<R = GetAccountsMetricsResponse>(
  params: DateRange,
  options?: Omit<
    UseQueryOptions<GetAccountsMetricsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["accounts-metrics", params],
    queryFn: () => getAccountsMetrics(params),
    placeholderData: keepPreviousData,
    ...options,
  });
}
