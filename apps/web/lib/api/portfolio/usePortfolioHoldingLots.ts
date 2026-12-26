import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { AmountsCompleteness } from "@/lib/api/completeness";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import type { PortfolioCostBasisMethod } from "./usePortfolio";

/** One purchase lot as the holding detail's lots section reads it. */
export interface PortfolioHoldingLot {
  /** Purchase date (ISO 8601). For an AVERAGE pool, the earliest open lot's date. */
  date: string;
  /** The fee recorded on the purchase. Null when no exchange rate converts the buy. */
  fees: number | null;
  /** The lot's quantity at purchase, split-adjusted. */
  quantity: number;
  /** What is still open from this lot. */
  remainingQuantity: number;
  status: "CLOSED" | "OPEN";
  /** The buy that created the lot; null for the single AVERAGE pooled position. */
  transactionKey: number | null;
  /** Per-unit cost excluding fees. Null when no exchange rate converts the buy. */
  unitCost: number | null;
}

/**
 * A holding's lots in the viewer's currency, each buy at its day's rate. The
 * position's costs are null when a buy has no rate (`completeness` counts
 * those buys).
 */
export interface PortfolioHoldingLots {
  /** All-in cost per open unit (fees included), matching the holding's average buy price. */
  averageUnitCost: number | null;
  /** Absent from older API versions. */
  completeness?: AmountsCompleteness;
  costBasisMethod: PortfolioCostBasisMethod;
  /** The currency the costs are in. Absent from older API versions. */
  currencyCode?: string;
  lots: PortfolioHoldingLot[];
  /** Cost basis of the open position, fees included. */
  openCostBasis: number | null;
  openQuantity: number;
  /** Cost relieved by sales so far, under this portfolio's method. */
  realizedCostBasis: number | null;
}

export async function getPortfolioHoldingLots(
  portfolioId: string,
  financialAssetKey: number,
  apiClient: AxiosInstance = api,
): Promise<PortfolioHoldingLots> {
  const { data } = await apiClient.get<PortfolioHoldingLots>(
    `/v1/portfolio/${portfolioId}/holding/${financialAssetKey}/lots`,
    { params: viewerTimeZoneParams() },
  );
  return data;
}

export default function usePortfolioHoldingLots(
  portfolioId: string,
  financialAssetKey: number | null | undefined,
  options?: Omit<
    UseQueryOptions<PortfolioHoldingLots, Error>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["portfolio-holding-lots", portfolioId, financialAssetKey, viewerTimeZoneParams()],
    queryFn: () => getPortfolioHoldingLots(portfolioId, financialAssetKey!),
    enabled: Boolean(portfolioId) && financialAssetKey != null,
    ...options,
  });
}
