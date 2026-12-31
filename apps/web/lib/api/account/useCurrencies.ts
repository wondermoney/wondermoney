import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { useCurrencyNames } from "@/lib/utils/useCurrencyNames";

import api from "../api";

export interface Currency {
  currencyKey: number;
  code: string;
  /** Its name: from the hooks in the reader's language, from the API in English. */
  description: string;
  /** The API's own name, from the hooks. */
  englishName?: string;
}

export interface GetCurrenciesResponse {
  currencies: Currency[];
}

async function getCurrencies(
  apiClient: AxiosInstance = api,
): Promise<GetCurrenciesResponse> {
  const { data } = await apiClient.get<GetCurrenciesResponse>(
    "/v1/account/currencies",
  );
  return data;
}

export default function useCurrencies(
  options?: Omit<
    UseQueryOptions<GetCurrenciesResponse>,
    "queryKey" | "queryFn" | "select"
  >,
) {
  const select = useCurrencyNames<GetCurrenciesResponse>();
  return useQuery({
    queryKey: ["currencies"],
    queryFn: () => getCurrencies(),
    select,
    ...options,
  });
}
