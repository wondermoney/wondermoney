import type { AxiosInstance } from "axios";

import api from "../api";
import {
  type PortfolioTransactionsPage,
  type PortfolioTransactionsPageRequest,
  portfolioTransactionsQueryParams,
  usePortfolioTransactionPages,
} from "./portfolioTransactionPages";

export type GetPortfolioTransactionsResponse = PortfolioTransactionsPage;

export interface GetPortfolioTransactionsRequest extends PortfolioTransactionsPageRequest {
  portfolioId: string;
}

/** One page of a portfolio's transactions. */
export async function getPortfolioTransactions(
  params: GetPortfolioTransactionsRequest,
  apiClient: AxiosInstance = api,
): Promise<GetPortfolioTransactionsResponse> {
  const { portfolioId, ...rest } = params;
  const { data } = await apiClient.get<GetPortfolioTransactionsResponse>(
    `/v1/portfolio/${portfolioId}/transactions`,
    { params: portfolioTransactionsQueryParams(rest) },
  );
  return data;
}

/** A portfolio's transactions, a page at a time (`usePortfolioTransactionPages`). */
export default function usePortfolioTransactions(
  params: Omit<GetPortfolioTransactionsRequest, "cursor">,
  options?: Parameters<typeof usePortfolioTransactionPages>[2],
) {
  return usePortfolioTransactionPages(
    ["portfolio-transactions", params],
    (cursor) => getPortfolioTransactions({ ...params, cursor }),
    options,
  );
}
