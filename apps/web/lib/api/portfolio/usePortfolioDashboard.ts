import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import { type AxiosInstance, isAxiosError } from "axios";

import type { AmountsCompleteness } from "@/lib/api/completeness";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import api from "../api";
import {
  portfolioMembersKey,
  portfolioMembersParams,
} from "./portfolioMembers";

// The API adds opt-in summary fields only when asked, so strict older clients keep parsing.
const DASHBOARD_INCLUDE = "feeConversion,periodReturns,completeness";
// What a server older than `completeness` knows; it refused any other name with a 400.
const LEGACY_DASHBOARD_INCLUDE = "feeConversion,periodReturns";

/**
 * Reads a dashboard with the opt-in fields. A server that refuses the request
 * (400) predates `completeness`: it is asked again without it, and the figures
 * then carry no completeness, read as whole as before.
 */
async function getDashboard<T>(
  apiClient: AxiosInstance,
  path: string,
  params: Record<string, unknown>,
): Promise<T> {
  try {
    const { data } = await apiClient.get<T>(path, {
      params: { ...params, ...viewerTimeZoneParams(), include: DASHBOARD_INCLUDE },
    });
    return data;
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 400) throw error;
    const { data } = await apiClient.get<T>(path, {
      params: { ...params, ...viewerTimeZoneParams(), include: LEGACY_DASHBOARD_INCLUDE },
    });
    return data;
  }
}

export type Period = "1M" | "3M" | "6M" | "YTD" | "1Y" | "ALL";

/**
 * Returns over the selected period, as percentages (10 = +10%). Null when the
 * period has too little to measure.
 */
export interface PeriodReturns {
  /** How the investments did, cash going in and out taken out of the picture. */
  timeWeighted: number | null;
  /** XIRR: a yearly rate when `moneyWeightedAnnualized`, else the rate over the period itself. */
  moneyWeighted: number | null;
  /** True only for periods of a year or more. */
  moneyWeightedAnnualized: boolean;
  /** `YYYY-MM-DD` days in the period with no snapshot; the day before's value was carried over. */
  missingSnapshotDates: string[];
}

export interface DashboardSummary {
  totalValue: number;
  totalGainLoss: number;
  totalGainLossPercent: number;
  periodReturn: number | null;
  periodLabel: string;
  assetCount: number;
  portfolioCount?: number;
  currency: SupportedCurrencyCodes;
  lastUpdated: string;
  unrealizedGains: number;
  realizedGains: number;
  /**
   * Assets with a trade fee the API could not convert to the user's currency
   * (counted as zero). Sent only when requested with `include=feeConversion`
   * and non-empty; covers fully sold assets, which have no holding to flag.
   */
  feeConversionIncompleteAssetKeys?: number[];
  /** Sent only when requested with `include=periodReturns`. */
  periodReturns?: PeriodReturns;
  /**
   * False when a holding has no current price: the period return is null and
   * the gains leave that holding out, so they read as unknown. Sent only when
   * requested with `include=completeness`.
   */
  isComplete?: boolean;
  /**
   * The trades no exchange rate converts into `currency`: when not whole, the
   * gains leave their holdings out. Sent only with `include=completeness`.
   */
  completeness?: AmountsCompleteness;
  /** The sales whose gain reads such a trade, left out of `realizedGains`. Sent with `completeness`. */
  realizedCompleteness?: AmountsCompleteness;
  /** The buys open positions hold that no rate converts, left out of `unrealizedGains`. Sent with `completeness`. */
  unrealizedCompleteness?: AmountsCompleteness;
}

export interface PortfolioBreakdownItem {
  portfolioKey: number;
  name: string;
  value: number;
  weight: number;
  gainPercent: number;
  currency: string;
  /**
   * Switched to "Exclude from aggregate dashboard": listed so its page can be
   * opened, but outside the totals, so its weight is 0. Absent on older APIs.
   */
  excluded?: boolean;
  /**
   * False when a holding has no current price or its cost misses an exchange
   * rate: `gainPercent` then reads as unknown. Absent on older APIs.
   */
  isComplete?: boolean;
}

export interface QuickStats {
  holdingsCount: number | null;
  biggestPosition: { ticker: string | null; weight: number | null } | null;
  bestPerformer: { ticker: string | null; change: number | null } | null;
  worstPerformer: { ticker: string | null; change: number | null } | null;
}

export interface AggregateDashboardResponse {
  summary: DashboardSummary;
  portfolios: PortfolioBreakdownItem[];
}

export interface IndividualDashboardResponse {
  summary: Omit<DashboardSummary, "portfolioCount">;
  quickStats: QuickStats;
}

/**
 * Fetches aggregate dashboard data for all portfolios, or with `memberKeys`
 * for the portfolios those members own (`portfolioMembers.ts`).
 */
export async function getAggregateDashboard(
  period: Period = "YTD",
  apiClient: AxiosInstance = api,
  memberKeys?: readonly string[],
): Promise<AggregateDashboardResponse> {
  return getDashboard<AggregateDashboardResponse>(
    apiClient,
    `/v1/portfolio/dashboard`,
    { period, ...portfolioMembersParams(memberKeys) },
  );
}

/**
 * Fetches dashboard data for a specific portfolio
 */
export async function getPortfolioDashboard(
  portfolioId: number,
  period: Period = "YTD",
  apiClient: AxiosInstance = api,
): Promise<IndividualDashboardResponse> {
  return getDashboard<IndividualDashboardResponse>(
    apiClient,
    `/v1/portfolio/${portfolioId}/dashboard`,
    { period },
  );
}

export function useAggregateDashboard<R = AggregateDashboardResponse>(
  period: Period = "YTD",
  options?: Omit<
    UseQueryOptions<AggregateDashboardResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
  memberKeys?: readonly string[],
) {
  return useQuery({
    queryKey: [
      "portfolio-dashboard",
      "aggregate",
      period,
      ...portfolioMembersKey(memberKeys),
      viewerTimeZoneParams(),
    ],
    queryFn: () => getAggregateDashboard(period, api, memberKeys),
    ...options,
  });
}

export function usePortfolioDashboard<R = IndividualDashboardResponse>(
  portfolioId: number,
  period: Period = "YTD",
  options?: Omit<
    UseQueryOptions<IndividualDashboardResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["portfolio-dashboard", portfolioId, period, viewerTimeZoneParams()],
    queryFn: () => getPortfolioDashboard(portfolioId, period),
    enabled: !!portfolioId,
    ...options,
  });
}
