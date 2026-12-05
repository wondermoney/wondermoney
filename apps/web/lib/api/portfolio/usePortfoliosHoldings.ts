import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";
import {
  portfolioMembersKey,
  portfolioMembersParams,
} from "./portfolioMembers";

export interface PortfolioHolding {
  currentPrice: number | null;
  currentValue: number | null;
  financialAssetKey: number;
  financialAssetName: string;
  financialAssetSymbol: string;
  financialAssetType: string;
  financialAssetLogoUrl?: string;
  financialAssetEsgScore?: number;
  quantity: number;
  averageBuyPrice: number;
  allocation: number | null;
  currency: string;
  unrealizedGains: number | null;
  unrealizedGainsPercentage: number | null;
  /**
   * Lifetime realized gain of the asset (its sales' proceeds less the cost
   * they relieved), in `currency`. Null for an invalid holding; absent from
   * older API versions.
   */
  realizedGains?: number | null;
  isInvalid?: boolean;
  invalidReason?: string | null;
  /** Present (true) only when a fee of this asset had no usable exchange rate and was counted as zero. */
  feeConversionIncomplete?: boolean;
  /**
   * Present (true) only when `currentPrice` is the last stored market price,
   * because the market-data provider no longer knows the symbol. Absent from
   * older API versions.
   */
  priceStale?: boolean;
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

export interface GetPortfoliosHoldingsResponse {
  holdings: PortfolioHolding[];
}

/** Every household portfolio's holdings, or the member filter's (`portfolioMembers.ts`). */
export async function getPortfoliosHoldings(
  apiClient: AxiosInstance = api,
  memberKeys?: readonly string[],
): Promise<GetPortfoliosHoldingsResponse> {
  const { data } = await apiClient.get<GetPortfoliosHoldingsResponse>(
    `/v1/portfolio/holdings`,
    { params: portfolioMembersParams(memberKeys) },
  );
  return data;
}

export default function usePortfoliosHoldings<
  R = GetPortfoliosHoldingsResponse,
>(
  options?: Omit<
    UseQueryOptions<GetPortfoliosHoldingsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
  memberKeys?: readonly string[],
) {
  return useQuery({
    queryKey: ["portfolios-holdings", ...portfolioMembersKey(memberKeys)],
    queryFn: () => getPortfoliosHoldings(api, memberKeys),
    ...options,
  });
}
