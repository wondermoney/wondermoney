import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import api from "../api";
import { transactionDateRangeParams } from "../date-range";
import type { Transaction } from "./useTransactions";

export interface GetAccountTransactionsResponse {
  transactions: Transaction[];
  /**
   * Rows matching the filters, before `limit`. Optional because a client can be newer
   * than the API it is talking to; readers fall back to counting loaded rows.
   */
  total?: number;
  limit?: number;
  hasMore?: boolean;
  /** Pass back as `cursor` for the next page; absent or null on the last one. */
  nextCursor?: null | string;
}

export interface GetAccountTransactionsRequest {
  unreviewedOnly?: boolean;
  fromDate?: Date;
  toDate?: Date;
  accountId?: number | string;
  limit?: number;
  /** The `nextCursor` of the page before; absent for the first page. */
  cursor?: string;
  /**
   * Filtered server-side, not in the browser over the loaded page (which would filter only
   * whichever 100 rows came back). No `accountKeys`: this endpoint is already scoped to one
   * account and the page hides that filter.
   */
  transactionTypes?: string[];
  categoryKeys?: string[];
  /** Tag keys; a row matches when it carries any of them. */
  tagKeys?: string[];
  /** Part of a merchant's name, whatever its case and accents. */
  merchantSearch?: string;
}

export async function getAccountTransactions(
  params: GetAccountTransactionsRequest = {},
  apiClient: AxiosInstance = api,
): Promise<GetAccountTransactionsResponse> {
  // The path accountId is authoritative; the api tolerates but does not need
  // a redundant ?accountId= query. Strip it from the request envelope so
  // the web doesn't send a value the server ignores.
  const { accountId: _ignored, fromDate, toDate, ...rest } = params;
  // An empty array means "no filter", not "match nothing", so it is dropped.
  const list = (values?: string[]) =>
    values && values.length > 0 ? values.join(",") : undefined;
  const _params = {
    ...rest,
    // Without a date range too: an entry waits for the bank by the viewer's days.
    ...viewerTimeZoneParams(),
    ...transactionDateRangeParams({ fromDate, toDate }),
    categoryKeys: list(params.categoryKeys),
    tagKeys: list(params.tagKeys),
    transactionTypes: list(params.transactionTypes),
  };
  const { data } = await apiClient.get<GetAccountTransactionsResponse>(
    `/v1/account/${params.accountId}/transaction`,
    {
      params: _params,
    },
  );
  return data;
}

export default function useAccountTransactions<
  R = GetAccountTransactionsResponse,
>(
  params?: GetAccountTransactionsRequest,
  options?: Omit<
    UseQueryOptions<GetAccountTransactionsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["account-transactions", params],
    queryFn: () => getAccountTransactions(params),
    ...options,
  });
}

/**
 * Every page of one account's transactions, the next one loaded on request. The endpoint
 * answers 100 rows at a time; without this the account's list stopped at the first 100.
 * Same shape as `useInfiniteTransactions`: the pages flattened into `transactions`, and
 * `total` from the first page (the API counts only there). Keyed under
 * `account-transactions`, so every invalidation of that key refreshes it.
 */
export function useInfiniteAccountTransactions(
  params: GetAccountTransactionsRequest,
  options?: {
    enabled?: boolean;
    initialData?: GetAccountTransactionsResponse;
    initialDataUpdatedAt?: () => number;
  },
) {
  const query = useInfiniteQuery({
    queryKey: ["account-transactions", "infinite", params],
    queryFn: ({ pageParam }: { pageParam?: string }) =>
      getAccountTransactions({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    // A nullish cursor (or an older API without one) means there is no next page.
    getNextPageParam: (lastPage: GetAccountTransactionsResponse) =>
      lastPage.nextCursor ?? undefined,
    enabled: options?.enabled,
    placeholderData: keepPreviousData,
    initialData: options?.initialData
      ? { pageParams: [undefined], pages: [options.initialData] }
      : undefined,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
  });

  const pages = query.data?.pages;
  return {
    ...query,
    data: pages
      ? {
          hasMore: query.hasNextPage,
          total: pages[0]?.total ?? undefined,
          transactions: pages.flatMap((page) => page.transactions),
        }
      : undefined,
  };
}
