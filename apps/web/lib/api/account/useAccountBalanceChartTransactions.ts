"use client";

import { startOfDay, subDays } from "date-fns";
import { useEffect, useState } from "react";

import { useInfiniteAccountTransactions } from "./useAccountTransactions";

/** The days the account's balance chart covers, up to today. */
export const BALANCE_CHART_DAYS = 90;
/** A runaway guard: 20 pages of 500 is 10,000 rows in the chart's window. */
const BALANCE_CHART_MAX_PAGES = 20;

/**
 * Every transaction of an account over the balance chart's window (the last
 * {@link BALANCE_CHART_DAYS} days), all pages of it: the chart plots each row's running
 * balance, so drawing it from the list's first 100 rows covered only as many days as those
 * rows spanned. `complete` is false while pages are still coming.
 */
export function useAccountBalanceChartTransactions(
  accountId: number,
  enabled: boolean,
) {
  // Fixed for the page's life: a fresh date on each render would make a new query each time.
  const [fromDate] = useState(() =>
    startOfDay(subDays(new Date(), BALANCE_CHART_DAYS)),
  );
  const query = useInfiniteAccountTransactions(
    { accountId, fromDate, limit: 500 },
    { enabled },
  );
  const {
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = query;
  const loadedRows = query.data?.transactions.length ?? 0;
  // Paging stops at the cap, or at a page that failed (retrying it in a loop would hammer the
  // API); the chart is then drawn from the rows loaded so far.
  const stopped =
    isFetchNextPageError || loadedRows >= 500 * BALANCE_CHART_MAX_PAGES;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !stopped) void fetchNextPage();
    // `loadedRows` too: a fast page can arrive without a render showing it in flight.
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadedRows, stopped]);

  return {
    transactions: query.data?.transactions,
    isLoading: query.isLoading,
    complete: query.data !== undefined && (!hasNextPage || stopped),
    isError: query.isError,
  };
}
