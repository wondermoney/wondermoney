import { useQuery } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";

export interface RedemptionEstimateRequest {
  assetSymbol: string;
  portfolioId: number;
  /** The principal to redeem, in euros. */
  quantity: number;
  /** ISO 8601. */
  transactionDate: string;
  /** The redemption being edited, which the estimate leaves out. */
  transactionId?: number;
}

/** What the API reckons a redemption pays; a null amount when it can't tell. */
export interface RedemptionEstimate {
  currencyCode: string;
  estimatedAmount: number | null;
}

export async function getRedemptionEstimate(
  { portfolioId, ...params }: RedemptionEstimateRequest,
  apiClient: AxiosInstance = api,
): Promise<RedemptionEstimate> {
  const { data } = await apiClient.get<RedemptionEstimate>(
    `/v1/portfolio/${portfolioId}/redemption-estimate`,
    { params },
  );
  return data;
}

/** Asks nothing while `request` is null. Never retried: the form waits for it, and works without. */
export default function useRedemptionEstimate(
  request: RedemptionEstimateRequest | null,
) {
  return useQuery({
    // Under "portfolio", which every trade refreshes.
    queryKey: ["portfolio", "redemption-estimate", request],
    queryFn: () => getRedemptionEstimate(request!),
    enabled: request !== null,
    retry: false,
  });
}
