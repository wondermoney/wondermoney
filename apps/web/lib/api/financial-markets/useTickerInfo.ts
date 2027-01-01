import { skipToken, useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "../api";

// The strict info DTO shape returned by the API, wrapped in the
// { companyInformation } envelope (null when the provider has no profile).
interface CompanyInfoDto {
  symbol: string;
  name: string | null;
  currency: string | null;
  industry: string | null;
  image: string | null;
  employees: number | null;
  sector: string | null;
  website: string | null;
  price: number | null;
  changePercentage: number | null;
}

export type CompanyInformationResponse = Awaited<ReturnType<typeof getCompanyInfo>>;

// Neutral placeholder when the provider has no (https) logo — Next <Image>
// rejects an empty src, and this asset already ships as the search fallback.
const FALLBACK_LOGO = "/chart-candlestick.svg";

async function getCompanyInfo(
  ticker: string,
  apiClient: AxiosInstance = api,
) {
  const { data } = await apiClient.get<{ companyInformation: CompanyInfoDto | null }>(
    `/v1/financial-markets/ticker/${ticker}/info`,
  );
  const info = data.companyInformation;
  if (!info) return { companyInformation: null };

  return {
    companyInformation: {
      symbol: info.symbol,
      companyName: info.name ?? "",
      currency: info.currency ?? undefined,
      industry: info.industry ?? "",
      image: info.image ?? FALLBACK_LOGO,
      employees: info.employees,
      sector: info.sector,
      website: info.website,
      // Without a live quote, the card falls back to the last close.
      // Keep null distinct from a price or change of zero.
      price: info.price,
      changePercentage: info.changePercentage,
    },
  };
}

export default function useCompanyInfo<R = CompanyInformationResponse>(
  ticker: string | null,
  options?: Omit<
    UseQueryOptions<CompanyInformationResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["company-info", ticker],
    queryFn: ticker ? () => getCompanyInfo(ticker) : skipToken,
    ...options,
  });
}
