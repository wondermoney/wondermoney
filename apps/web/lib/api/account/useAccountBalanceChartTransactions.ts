"use client";

import { startOfDay, subDays } from "date-fns";
import { useEffect, useState } from "react";

import { useInfiniteAccountTransactions } from "./useAccountTransactions";
import { useInfiniteTransactions } from "./useTransactions";

/** The days the account's balance chart covers, up to today. */
export const BALANCE_CHART_DAYS = 90;
/** The largest page the list endpoint answers. */
const BALANCE_CHART_PAGE_SIZE = 500;
/** A runaway guard: 20 pages of 500 is 10,000 rows in the chart's window. */
const BALANCE_CHART_MAX_PAGES = 20;

/** The parts of an infinite transaction-list query the paging reads. */
interface InfiniteTransactionsQuery<Row> {
  data?: { transactions: Row[] };
  fetchNextPage: () => Promise<unknown>;
  hasNextPage: boolean;
  isError: boolean;
  isFetchNextPageError: boolean;
  isFetchingNextPage: boolean;
  isLoading: boolean;
  isPlaceholderData: boolean;
}

/**
 * Loads every page of a balance chart's window, one after another. Paging stops at the cap, or
 * at a page that failed (retrying it in a loop would hammer the API); the chart is then drawn
 * from the rows loaded so far, which are the newest (the list runs newest first), and
 * `truncated` says the window's oldest rows are missing.
 */
function useEveryPage<Row>(query: InfiniteTransactionsQuery<Row>) {
  const {
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
  } = query;
  const loadedRows = query.data?.transactions.length ?? 0;
  const stopped =
    isFetchNextPageError ||
    loadedRows >= BALANCE_CHART_PAGE_SIZE * BALANCE_CHART_MAX_PAGES;
  // Not while the previous window's rows stand in for this one's: their cursor is not this
  // window's.
  const paging = hasNextPage && !stopped && !isPlaceholderData;
  useEffect(() => {
    if (paging && !isFetchingNextPage) void fetchNextPage();
    // `loadedRows` too: a fast page can arrive without a render showing it in flight.
  }, [fetchNextPage, isFetchingNextPage, loadedRows, paging]);

  return {
    transactions: query.data?.transactions,
    isLoading: query.isLoading,
    complete:
      query.data !== undefined &&
      !isPlaceholderData &&
      (!hasNextPage || stopped),
    truncated: hasNextPage && stopped,
    isError: query.isError,
  };
}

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
    { accountId, fromDate, limit: BALANCE_CHART_PAGE_SIZE },
    { enabled },
  );
  return useEveryPage(query);
}

/**
 * Every transaction of every account over the accounts overview's period, all pages of it, for
 * its Balance growth chart (issue #1398: drawn from the list's first 100 rows, an account with
 * no row among them added nothing). Pass memoized dates: they are the query's key.
 */
export function useAccountsBalanceChartTransactions({
  fromDate,
  toDate,
}: {
  fromDate?: Date;
  toDate?: Date;
}) {
  const query = useInfiniteTransactions({
    fromDate,
    toDate,
    // Hidden rows are in the balance chain: they move the balance like any other.
    includeHidden: true,
    limit: BALANCE_CHART_PAGE_SIZE,
  });
  return useEveryPage(query);
}
