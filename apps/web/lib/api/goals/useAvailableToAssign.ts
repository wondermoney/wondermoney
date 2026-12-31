import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";
import { availableToAssignInQueryKey, availableToAssignQueryKey } from "./keys";
import type { GetAvailableToAssignResponse } from "./types";

async function getAvailableToAssign(
  currency?: string,
  apiClient: AxiosInstance = api,
): Promise<GetAvailableToAssignResponse> {
  const { data } = await apiClient.get<GetAvailableToAssignResponse>(
    "/v1/goals/available-to-assign",
    currency ? { params: { currency } } : undefined,
  );
  return data;
}

/** In the person's main currency, or in `currency`: a goal takes money in its own. */
export default function useAvailableToAssign<R = GetAvailableToAssignResponse>({
  currency,
  ...options
}: Omit<
  UseQueryOptions<GetAvailableToAssignResponse, Error, R>,
  "queryKey" | "queryFn"
> & { currency?: string } = {}) {
  return useQuery({
    queryKey: currency
      ? availableToAssignInQueryKey(currency)
      : availableToAssignQueryKey,
    queryFn: () => getAvailableToAssign(currency),
    ...options,
  });
}
