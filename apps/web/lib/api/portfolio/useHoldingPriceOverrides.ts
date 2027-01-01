import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type AxiosInstance, isAxiosError } from "axios";

import api from "../api";
import { isAnswerLost } from "../errors";
import { invalidateAfterPortfolioTransaction, portfolioHistoryKeys } from "./portfolioInvalidation";

export type HoldingPriceSource = "manual" | "market";

/** The market-data provider a server took a market price from (`MARKET_DATA_PROVIDERS`). */
export type HoldingPriceProvider = "coingecko" | "eodhd" | "stooq";

/** One day's price: the market's, or the household's manual price for that day. */
export interface HoldingPricePoint {
  /** `YYYY-MM-DD`. */
  date: string;
  price: number;
  /** Where a market price came from; null for a manual price or one stored before sources were recorded. */
  provider: HoldingPriceProvider | null;
  source: HoldingPriceSource;
}

export interface HoldingPriceHistory {
  /** The security's currency, which every price is in. Null when the catalogue has none. */
  currency: string | null;
  prices: HoldingPricePoint[];
}

export interface HoldingPriceOnDay {
  currency: string | null;
  date: string;
  /** The household's manual price set for exactly this day. */
  override: { note: string | null; price: number } | null;
  /** The price in effect that day, which may come from an earlier manual price. */
  price: number | null;
  provider: HoldingPriceProvider | null;
  source: HoldingPriceSource | null;
}

export interface SaveHoldingPriceInput {
  currency: string;
  date: string;
  financialAssetKey: number;
  note?: string;
  price: number;
}

const historyKey = (financialAssetKey: number) => ["portfolio-holding-price-history", financialAssetKey];
const dayKey = (financialAssetKey: number, date?: string) =>
  date === undefined ? ["portfolio-holding-price", financialAssetKey] : ["portfolio-holding-price", financialAssetKey, date];

export async function getHoldingPriceHistory(financialAssetKey: number, client: AxiosInstance = api) {
  const { data } = await client.get<HoldingPriceHistory>(`/v1/portfolio/holding/${financialAssetKey}/prices`);
  return data;
}

export async function getHoldingPriceOnDay(financialAssetKey: number, date: string, client: AxiosInstance = api) {
  const { data } = await client.get<HoldingPriceOnDay>(`/v1/portfolio/holding/${financialAssetKey}/prices/${date}`);
  return data;
}

export function useHoldingPriceHistory(financialAssetKey: number, enabled = true) {
  return useQuery({
    enabled: enabled && financialAssetKey > 0,
    queryFn: () => getHoldingPriceHistory(financialAssetKey),
    queryKey: historyKey(financialAssetKey),
  });
}

export function useHoldingPriceOnDay(financialAssetKey: number, date: string, enabled = true) {
  return useQuery({
    enabled: enabled && financialAssetKey > 0 && Boolean(date),
    queryFn: () => getHoldingPriceOnDay(financialAssetKey, date),
    queryKey: dayKey(financialAssetKey, date),
  });
}

/** What the worker usually needs to rebuild the history of a few portfolios. The app waits as long. */
export const HISTORY_REBUILD_MS = 5000;

/**
 * Reads the portfolio's history and net worth over time again once the worker has had time to
 * rebuild them, which nothing reports. They stay out of date after that, so the next visit reads
 * them once more if the worker took longer.
 */
function refreshHistoryLater(queryClient: QueryClient) {
  const invalidate = (refetchType: "active" | "none") =>
    Promise.all(portfolioHistoryKeys.map((queryKey) => queryClient.invalidateQueries({ queryKey, refetchType })));
  setTimeout(() => {
    void invalidate("active").finally(() => invalidate("none"));
  }, HISTORY_REBUILD_MS);
}

/**
 * A manual price counts in the holding's value at once, so everything a trade moves refreshes.
 * Unlike after a trade, the stored history isn't rebuilt yet, so that is read a second time later.
 */
async function invalidateAfterPriceChange(queryClient: QueryClient, financialAssetKey: number) {
  refreshHistoryLater(queryClient);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: historyKey(financialAssetKey) }),
    queryClient.invalidateQueries({ queryKey: dayKey(financialAssetKey) }),
    invalidateAfterPortfolioTransaction(queryClient),
  ]);
}

/** It may be saved all the same, or what the form shows is no longer there: the page is read again. */
const mayHaveChanged = (error: unknown) =>
  isAnswerLost(error) || (isAxiosError(error) && error.response?.status === 404);

export function useSaveHoldingPriceOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ date, financialAssetKey, ...body }: SaveHoldingPriceInput) => {
      const { data } = await api.put<HoldingPriceOnDay>(`/v1/portfolio/holding/${financialAssetKey}/prices/${date}`, body);
      return data;
    },
    onError: (error, input) => {
      if (mayHaveChanged(error)) void invalidateAfterPriceChange(queryClient, input.financialAssetKey);
    },
    onSuccess: (_data, input) => invalidateAfterPriceChange(queryClient, input.financialAssetKey),
  });
}

export function useDeleteHoldingPriceOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ date, financialAssetKey }: { date: string; financialAssetKey: number }) => {
      await api.delete(`/v1/portfolio/holding/${financialAssetKey}/prices/${date}`);
    },
    onError: (error, input) => {
      if (mayHaveChanged(error)) void invalidateAfterPriceChange(queryClient, input.financialAssetKey);
    },
    onSuccess: (_data, input) => invalidateAfterPriceChange(queryClient, input.financialAssetKey),
  });
}
