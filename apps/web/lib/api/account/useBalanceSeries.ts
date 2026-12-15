import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { dateRangeParams } from "../date-range";

/** One day of a balance chart, on the viewer's calendar, in the viewer's currency. */
export interface BalanceSeriesPoint {
  /** `YYYY-MM-DD`. */
  date: string;
  /** The accounts' balances summed at the end of the day. */
  balance: number;
  /** The day's booked amounts, each taken as positive. */
  dailyAmount: number;
}

/** The accounts a balance chart had to leave out because no exchange rate converts them. */
export interface BalanceSeriesCompleteness {
  currencyCode: string;
  isComplete: boolean;
  /** True when at least one incomplete account still counts on some days (e.g. today). */
  partialDays?: boolean;
  unconvertedAccounts: number;
  unconvertedCurrencies: string[];
}

export interface BalanceSeries {
  currencyCode: string;
  /** One per day, oldest first, never past today; empty when no account can be counted. */
  points: BalanceSeriesPoint[];
  completeness: BalanceSeriesCompleteness;
}

export interface BalanceSeriesRequest {
  /** One account's line; without it, every account the viewer can see. */
  accountId?: number;
  fromDate?: Date;
  toDate?: Date;
}

/**
 * A balance chart's line, in one request: `GET /v1/account/balance-series` (or one account's),
 * summed on the server from the stored running balances, with today's point on the accounts
 * list's balances. The period is whole days on the viewer's calendar, and the time zone goes with
 * it even without a period, so "All time" names the viewer's days too.
 */
export async function getBalanceSeries(
  { accountId, fromDate, toDate }: BalanceSeriesRequest,
  apiClient: AxiosInstance = api,
): Promise<BalanceSeries> {
  const timezone = resolveViewerTimeZone();
  const { data } = await apiClient.get<BalanceSeries>(
    accountId === undefined
      ? "/v1/account/balance-series"
      : `/v1/account/${accountId}/balance-series`,
    {
      params: {
        ...dateRangeParams({ fromDate, toDate }),
        ...(timezone && { timezone }),
      },
    },
  );
  return data;
}

/** Pass memoized dates: they are the query's key. */
export default function useBalanceSeries(
  request: BalanceSeriesRequest,
  options?: Omit<UseQueryOptions<BalanceSeries>, "queryKey" | "queryFn">,
) {
  return useQuery({
    queryKey: ["account-balance-series", request],
    queryFn: () => getBalanceSeries(request),
    ...options,
  });
}
