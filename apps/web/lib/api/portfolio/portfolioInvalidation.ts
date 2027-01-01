import type { QueryClient } from "@tanstack/react-query";

import { netWorthHistoryKey } from "@/lib/utils/queryInvalidation";

import { reportsKeys } from "../reports/keys";

/**
 * After a portfolio is created: the list and the aggregate dashboard, each
 * once. Resolves when the list is fresh, which is what a caller waits for (the
 * create dialog selects the new portfolio from it). The dashboard refreshes on
 * its own: the list arriving can swap the page's empty state for the main
 * layout and unmount the caller long before the dashboard answers.
 */
export const invalidateAfterPortfolioCreate = (queryClient: QueryClient) => {
  void queryClient.invalidateQueries({ queryKey: ["portfolio-dashboard"] });
  return queryClient.invalidateQueries({ queryKey: ["portfolios"] });
};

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

/**
 * Of those, what is read from the stored day-by-day history: the chart, its figures and net worth
 * over time.
 */
export const portfolioHistoryKeys = [
  ["portfolio-dashboard"],
  ["portfolio-performance"],
  ["portfolio-metrics"],
  [...reportsKeys.all, "portfolio-performance"],
  [...netWorthHistoryKey],
];

/** Refetches everything `getPortfolioTransactionMutationInvalidationKeys` names. */
export const invalidateAfterPortfolioTransaction = (queryClient: QueryClient) =>
  Promise.all(
    getPortfolioTransactionMutationInvalidationKeys().map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
