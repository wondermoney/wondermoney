import type { QueryClient } from "@tanstack/react-query";

import { netWorthHistoryKey } from "@/lib/utils/queryInvalidation";

import { reportsKeys } from "../reports/keys";

export const getPortfolioCreateInvalidationKeys = () => [
  ["portfolios"],
  ["portfolio-dashboard"],
];

/** Net worth today and over time (home's chart and the net-worth report). */
export const getPortfolioMutationsNetWorthInvalidationKeys = () => [
  ["net-worth"],
  [...netWorthHistoryKey],
];

/**
 * Everything a manual transaction (or a holding's price) moves: the portfolio's
 * own views, the aggregate dashboard and the portfolios list, dividends and
 * the calendar, the tax lots, a holding's totals, realized gains, the portfolio report and net
 * worth. Each key is a prefix, so it covers every portfolio's query; naming a
 * portfolio's own key as well would fetch it twice.
 */
export const getPortfolioTransactionMutationInvalidationKeys = () => [
  ["portfolios"],
  ["portfolio"],
  ["portfolio-dashboard"],
  ["portfolio-performance"],
  ["portfolio-top-movers"],
  ["portfolio-allocation"],
  ["portfolio-holdings"],
  ["portfolios-holdings"],
  ["portfolio-holding-lots"],
  ["holding-totals"],
  ["portfolio-metrics"],
  ["portfolio-transactions"],
  ["portfolios-transactions"],
  ["portfolio-history-status"],
  ["portfolio-calendar"],
  ["dividend-income"],
  ["realized-gains"],
  [...reportsKeys.all, "portfolio-performance"],
  ...getPortfolioMutationsNetWorthInvalidationKeys(),
];

/** Refetches everything `getPortfolioTransactionMutationInvalidationKeys` names. */
export const invalidateAfterPortfolioTransaction = (queryClient: QueryClient) =>
  Promise.all(
    getPortfolioTransactionMutationInvalidationKeys().map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
