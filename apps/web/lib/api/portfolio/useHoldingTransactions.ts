import { usePortfolioTransactionPages } from "./portfolioTransactionPages";
import { getPortfoliosTransactions } from "./usePortfoliosTransactions";
import { getPortfolioTransactions } from "./usePortfolioTransactions";

/**
 * One asset's transactions, in one portfolio or across all of them, a page at a
 * time for the holding's list. The API filters by asset ID. The holding's
 * totals come from the API (`useHoldingTotals`), never from these rows.
 */
export default function useHoldingTransactions(params: {
  financialAssetKey?: number;
  portfolioId?: string;
  enabled?: boolean;
  types?: string[];
  portfolioIds?: number[];
}) {
  const {
    enabled = true,
    portfolioId,
    financialAssetKey,
    types,
    portfolioIds,
  } = params;
  const request = {
    assetIds: financialAssetKey ? [financialAssetKey] : [],
    types,
    portfolioIds,
  };
  return usePortfolioTransactionPages(
    // Under the lists' own keys, so a transaction change refreshes this list too.
    portfolioId
      ? ["portfolio-transactions", { portfolioId, ...request }]
      : ["portfolios-transactions", request],
    (cursor) =>
      portfolioId
        ? getPortfolioTransactions({ ...request, cursor, portfolioId })
        : getPortfoliosTransactions({ ...request, cursor }),
    { enabled: enabled && Boolean(financialAssetKey) },
  );
}
