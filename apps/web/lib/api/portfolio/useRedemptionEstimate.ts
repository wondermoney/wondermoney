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

/** How long the form waits for an estimate before going on without one. */
const ESTIMATE_TIMEOUT_MS = 4_000;

/** Rejects when the estimate takes too long, whatever the request is waiting on. */
function getEstimateInTime(request: RedemptionEstimateRequest) {
  let timer: ReturnType<typeof setTimeout>;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("The redemption estimate took too long")),
      ESTIMATE_TIMEOUT_MS,
    );
  });
  return Promise.race([getRedemptionEstimate(request), tooLate]).finally(() =>
    clearTimeout(timer),
  );
}

/**
 * Asks nothing while `request` is null. Never asked again on its own (a retry, a return to the
 * tab): the form waits for it, and works without.
 */
export default function useRedemptionEstimate(
  request: RedemptionEstimateRequest | null,
) {
  return useQuery({
    // Under "portfolio", which every trade refreshes.
    queryKey: ["portfolio", "redemption-estimate", request],
    queryFn: () => getEstimateInTime(request!),
    enabled: request !== null,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
