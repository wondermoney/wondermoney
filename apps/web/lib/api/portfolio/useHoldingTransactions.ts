import { useQuery } from "@tanstack/react-query";

import {
  EVERY_ROW_PAGE_SIZE,
  fetchEveryPortfolioTransactionPage,
} from "./portfolioTransactionPages";
import { getPortfoliosTransactions } from "./usePortfoliosTransactions";
import { getPortfolioTransactions } from "./usePortfolioTransactions";

/**
 * Every transaction of one asset, in one portfolio or across all of them, for the holding's
 * totals. The API filters by the ticker and the pages are read to the end (bounded:
 * `fetchEveryPortfolioTransactionPage`), so a holding last traded long ago still adds up.
 */
export default function useHoldingTransactions(params: {
  ticker?: string;
  portfolioId?: string;
  enabled?: boolean;
}) {
  const { enabled = true, portfolioId, ticker } = params;
  const request = {
    limit: EVERY_ROW_PAGE_SIZE,
    tickers: ticker ? [ticker] : [],
  };
  return useQuery({
    // Under the lists' own keys, so a transaction change refreshes the totals too.
    queryKey: portfolioId
      ? ["portfolio-transactions", { portfolioId, ...request, every: true }]
      : ["portfolios-transactions", { ...request, every: true }],
    queryFn: () =>
      fetchEveryPortfolioTransactionPage((cursor) =>
        portfolioId
          ? getPortfolioTransactions({ ...request, cursor, portfolioId })
          : getPortfoliosTransactions({ ...request, cursor }),
      ),
    enabled: enabled && Boolean(ticker),
  });
}
