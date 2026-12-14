import type { AxiosInstance } from "axios";

import api from "../api";
import {
  type PortfolioTransactionsPage,
  type PortfolioTransactionsPageRequest,
  portfolioTransactionsQueryParams,
  usePortfolioTransactionPages,
} from "./portfolioTransactionPages";

export type GetPortfoliosTransactionsResponse = PortfolioTransactionsPage;

export type GetPortfoliosTransactionsRequest = PortfolioTransactionsPageRequest;

/** One page of every household portfolio's transactions. */
export async function getPortfoliosTransactions(
  params: GetPortfoliosTransactionsRequest = {},
  apiClient: AxiosInstance = api,
): Promise<GetPortfoliosTransactionsResponse> {
  const { data } = await apiClient.get<GetPortfoliosTransactionsResponse>(
    `/v1/portfolio/transactions`,
    { params: portfolioTransactionsQueryParams(params) },
  );
  return data;
}

/** Every portfolio's transactions, a page at a time (`usePortfolioTransactionPages`). */
export default function usePortfoliosTransactions(
  params: Omit<GetPortfoliosTransactionsRequest, "cursor"> = {},
  options?: Parameters<typeof usePortfolioTransactionPages>[2],
) {
  return usePortfolioTransactionPages(
    ["portfolios-transactions", params],
    (cursor) => getPortfoliosTransactions({ ...params, cursor }),
    options,
  );
}
