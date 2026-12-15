import { useQuery } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";
import type { AmountsCompleteness } from "../completeness";
import {
  portfolioMembersKey,
  portfolioMembersParams,
} from "./portfolioMembers";

/**
 * What a holding's trades add up to, summed by the API over every trade of the
 * asset, in the viewer's currency (`currencyCode`). A trade no exchange rate
 * converts is left out of the amounts and counted in `completeness`; the count
 * and the dates cover every trade.
 */
export interface HoldingTotals {
  completeness: AmountsCompleteness;
  currencyCode: string;
  dividendsReceived: number;
  /** ISO 8601; null when the holding has no trades. */
  firstTransactionDate: string | null;
  lastTransactionDate: string | null;
  netInvested: number;
  totalBought: number;
  totalSold: number;
  transactionCount: number;
}

/**
 * One portfolio's trades of the asset, or (with no `portfolioId`) those of
 * every portfolio the combined views cover, narrowed by `memberKeys`.
 */
export async function getHoldingTotals(
  financialAssetKey: number,
  portfolioId: string | undefined,
  memberKeys?: readonly string[],
  apiClient: AxiosInstance = api,
): Promise<HoldingTotals> {
  const portfolio = portfolioId ? Number(portfolioId) : null;
  const { data } = await apiClient.get<HoldingTotals>(
    `/v1/portfolio/holding/${financialAssetKey}/totals`,
    {
      params: {
        ...(portfolio ? { portfolioId: portfolio } : {}),
        ...portfolioMembersParams(memberKeys, portfolio),
      },
    },
  );
  return data;
}

export default function useHoldingTotals(params: {
  financialAssetKey?: number;
  portfolioId?: string;
  memberKeys?: readonly string[];
  enabled?: boolean;
}) {
  const { enabled = true, financialAssetKey, memberKeys, portfolioId } = params;
  const portfolio = portfolioId ? Number(portfolioId) : null;
  return useQuery({
    queryKey: [
      "holding-totals",
      financialAssetKey,
      portfolio,
      ...portfolioMembersKey(memberKeys, portfolio),
    ],
    queryFn: () =>
      getHoldingTotals(financialAssetKey!, portfolioId, memberKeys),
    enabled: enabled && financialAssetKey != null,
  });
}
