import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { AmountsCompleteness } from "@/lib/api/completeness";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";

export interface PortfolioHolding {
  currentPrice: number | null;
  currentValue: number | null;
  financialAssetKey: number;
  financialAssetName: string;
  financialAssetSymbol: string;
  financialAssetType: string;
  quantity: number;
  /** Reads as unknown when `completeness.isComplete` is false. */
  averageBuyPrice: number;
  /** Safe all-in cost per open unit; absent on older servers. */
  averageUnitCost?: number | null;
  /** Distinct unconverted trades across open and realized positions. */
  gainsCompleteness?: AmountsCompleteness;
  allocation: number | null;
  currency: string;
  unrealizedGains: number | null;
  unrealizedGainsPercentage: number | null;
  /**
   * The buys the open position holds that no exchange rate converts into
   * `currency`. When not whole, the unrealized gain is null and the average
   * buy price is unknown. Absent from older API versions.
   */
  completeness?: AmountsCompleteness;
  /**
   * The same for the trades the asset's sales' gains read: when not whole,
   * `realizedGains` is null. Absent from older API versions.
   */
  realizedCompleteness?: AmountsCompleteness;
  financialAssetEsgScore?: number;
  /** Present (true) only when `currentPrice` is the last stored market price, because the market-data provider no longer knows the symbol. */
  priceStale?: boolean;
  /** Present (true) only when the market-data provider doesn't recognise the symbol and there is no price at all: `currentPrice` is null and not pending. */
  symbolUnrecognised?: boolean;
  /**
   * Present only for Savings Certificate (Certificado de Aforro) holdings.
   * `currentRateBps`/`premiumTierBps` come from a single representative lot
   * (not genuinely per-lot); the `lots[]` entries themselves are per-lot.
   */
  certificadoAforroDetail?: {
    currentRateBps: number;
    premiumTierBps: number;
    nextCapitalizationDate: string;
    lots: {
      transactionKey: number;
      subscriptionDate: string;
      principal: number;
      accruedValue: number;
      taxExempt: boolean;
      yearsHeld: number;
    }[];
  };
}

export interface GetPortfolioHoldingsResponse {
  holdings: PortfolioHolding[];
}

export async function getPortfolioHoldings(
  portfolioId: string,
  apiClient: AxiosInstance = api,
): Promise<GetPortfolioHoldingsResponse> {
  const { data } = await apiClient.get<GetPortfolioHoldingsResponse>(
    `/v1/portfolio/${portfolioId}/holdings`,
    { params: viewerTimeZoneParams() },
  );
  return data;
}

export default function usePortfolioHoldings<R = GetPortfolioHoldingsResponse>(
  portfolioId: string,
  options?: Omit<
    UseQueryOptions<GetPortfolioHoldingsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["portfolio-holdings", portfolioId, viewerTimeZoneParams()],
    queryFn: () => getPortfolioHoldings(portfolioId),
    ...options,
  });
}
