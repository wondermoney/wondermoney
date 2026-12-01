import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";

export interface TickerFinancials {
  calendarYear: string;
  revenue: number | null;
  netIncome: number | null;
}

export interface TickerFinancialsResponse {
  companyFinancials: TickerFinancials[];
  currency: string | null;
}

// The API's strict financials DTO: a { financials } list keyed by `period`.
interface FinancialsDto {
  currency?: string | null;
  financials: {
    period: string | null;
    revenue: number | null;
    netIncome: number | null;
  }[];
}

export async function getTickerFinancials(
  ticker: string,
  apiClient: AxiosInstance = api,
): Promise<TickerFinancialsResponse> {
  const { data } = await apiClient.get<FinancialsDto>(
    `/v1/financial-markets/ticker/${ticker}/financials`,
  );
  return {
    currency: data.currency ?? null,
    companyFinancials: data.financials.map((entry) => ({
      calendarYear: entry.period ?? "",
      revenue: entry.revenue,
      netIncome: entry.netIncome,
    })),
  };
}

export default function useTickerFinancials<R = TickerFinancialsResponse>(
  ticker: string,
  options?: Omit<
    UseQueryOptions<TickerFinancialsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["ticker-financials", ticker],
    queryFn: () => getTickerFinancials(ticker),
    ...options,
  });
}
