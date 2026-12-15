import {
  keepPreviousData,
  type QueryKey,
  useInfiniteQuery,
} from "@tanstack/react-query";

import { dateRangeParams } from "../date-range";
import type { PortfolioTransaction } from "./portfolioTransactionTypes";

/** An asset ever traded in the requested portfolios, independent of filters. */
export interface PortfolioTransactionAsset {
  financialAssetKey: number;
  symbol: string;
  name?: string;
  logoUrl?: string;
  exchange?: string;
}

/**
 * One page of `GET /v1/portfolio/transactions` or `GET /v1/portfolio/:id/transactions`: real rows
 * newest first, with the stock splits that fall among them.
 *
 * `nextCursor` is null on the last page; `total` (every page's rows, splits included) comes on the
 * first page only. An API older than paging sends neither, and its one page is then all there is.
 */
export interface PortfolioTransactionsPage {
  assets?: PortfolioTransactionAsset[];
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
  assetIds?: number[];
  types?: string[];
  portfolioIds?: number[];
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
    ...(params.assetIds?.length && { assetId: params.assetIds.join(",") }),
    ...(params.types?.length && { type: params.types.join(",") }),
    ...(params.portfolioIds?.length && {
      portfolio: params.portfolioIds.join(","),
    }),
    ...(params.limit && { limit: params.limit }),
    ...(params.cursor && { cursor: params.cursor }),
    ...(params.tickers?.length && { ticker: params.tickers.join(",") }),
    ...dateRangeParams(params),
  };
}

/** Every page loaded so far, as one list. */
export interface LoadedPortfolioTransactions {
  assets?: PortfolioTransactionAsset[];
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
        assets: pages[0]?.assets,
        transactions: pages.flatMap((page) => page.transactions),
        total: pages[0]?.total ?? undefined,
        hasMore: query.hasNextPage,
      }
    : undefined;
  return { ...query, data };
}
