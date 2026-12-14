import {
  keepPreviousData,
  type QueryKey,
  useInfiniteQuery,
} from "@tanstack/react-query";

import { dateRangeParams } from "../date-range";
import type { PortfolioTransaction } from "./portfolioTransactionTypes";

/**
 * One page of `GET /v1/portfolio/transactions` or `GET /v1/portfolio/:id/transactions`: real rows
 * newest first, with the stock splits that fall among them.
 *
 * `nextCursor` is null on the last page; `total` (every page's rows, splits included) comes on the
 * first page only. An API older than paging sends neither, and its one page is then all there is.
 */
export interface PortfolioTransactionsPage {
  transactions: PortfolioTransaction[];
  nextCursor?: string | null;
  total?: number | null;
}

export interface PortfolioTransactionsPageRequest {
  fromDate?: Date;
  toDate?: Date;
  /** Real rows per page; the API's default (100) when left out. */
  limit?: number;
  /** Only these assets' rows, filtered by the API. Empty or absent for every asset. */
  tickers?: string[];
  /**
   * The previous page's `nextCursor`; omit for the first page. The API's to define: never build
   * or parse one.
   */
  cursor?: string;
}

/** The query string of a page request. */
export function portfolioTransactionsQueryParams(
  params: PortfolioTransactionsPageRequest,
) {
  return {
    ...(params.limit && { limit: params.limit }),
    ...(params.cursor && { cursor: params.cursor }),
    ...(params.tickers?.length && { ticker: params.tickers.join(",") }),
    ...dateRangeParams(params),
  };
}

/** Every page loaded so far, as one list. */
export interface LoadedPortfolioTransactions {
  transactions: PortfolioTransaction[];
  /** The API's count across every page; undefined from an API older than paging. */
  total?: number;
  hasMore: boolean;
}

/**
 * A portfolio transaction list a page at a time ("Load more" calls `fetchNextPage`), shaped like
 * `useInfiniteTransactions`: `data` holds every loaded row and the first page's total.
 */
export function usePortfolioTransactionPages(
  queryKey: QueryKey,
  fetchPage: (cursor: string | undefined) => Promise<PortfolioTransactionsPage>,
  options?: {
    enabled?: boolean;
    initialData?: PortfolioTransactionsPage;
    initialDataUpdatedAt?: () => number;
  },
) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }: { pageParam?: string }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    // A nullish cursor stops paging: the last page, or an API that does not page.
    getNextPageParam: (lastPage: PortfolioTransactionsPage) =>
      lastPage.nextCursor ?? undefined,
    enabled: options?.enabled,
    placeholderData: keepPreviousData,
    initialData: options?.initialData
      ? { pageParams: [undefined], pages: [options.initialData] }
      : undefined,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
  });

  const pages = query.data?.pages;
  const data: LoadedPortfolioTransactions | undefined = pages
    ? {
        transactions: pages.flatMap((page) => page.transactions),
        total: pages[0]?.total ?? undefined,
        hasMore: query.hasNextPage,
      }
    : undefined;
  return { ...query, data };
}

/** Rows per request when every row is wanted: the API's largest page. */
export const EVERY_ROW_PAGE_SIZE = 1000;
/** The most pages {@link fetchEveryPortfolioTransactionPage} reads: 10,000 rows of one asset. */
export const EVERY_ROW_MAX_PAGES = 10;

export interface EveryPortfolioTransaction {
  transactions: PortfolioTransaction[];
  /** The API's count; undefined from an API older than paging. */
  total?: number;
  /** False when a page failed or the cap was reached: `transactions` are the newest rows only. */
  complete: boolean;
}

/**
 * Reads a list to its end, for figures that need every row (a holding's totals). Bounded: it stops
 * at `maxPages`, and at the first later page that fails, returning what loaded with `complete`
 * false rather than retrying. Only a failed first page fails the whole read.
 */
export async function fetchEveryPortfolioTransactionPage(
  fetchPage: (cursor: string | undefined) => Promise<PortfolioTransactionsPage>,
  maxPages: number = EVERY_ROW_MAX_PAGES,
): Promise<EveryPortfolioTransaction> {
  const first = await fetchPage(undefined);
  const transactions = [...first.transactions];
  const total = first.total ?? undefined;
  let cursor = first.nextCursor ?? undefined;
  for (let pages = 1; cursor && pages < maxPages; pages += 1) {
    let page: PortfolioTransactionsPage;
    try {
      page = await fetchPage(cursor);
    } catch {
      return { transactions, total, complete: false };
    }
    transactions.push(...page.transactions);
    const next = page.nextCursor ?? undefined;
    // A cursor that does not move would read the same page again.
    if (next === cursor) return { transactions, total, complete: false };
    cursor = next;
  }
  return { transactions, total, complete: cursor === undefined };
}
