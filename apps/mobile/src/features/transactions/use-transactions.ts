import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { accountTransactionsKey, transactionsKey } from './query-keys'
import {
  createAccountTransactionsEndpoint,
  createAggregateTransactionsEndpoint,
  type TransactionFilters,
} from './transactions-contract'

export function useTransactions(filters: TransactionFilters, accountId: number | null = null) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTransactions requires an authenticated runtime')
  const isAccountQuery = accountId !== null
  const validAccount = !isAccountQuery || (Number.isSafeInteger(accountId) && accountId > 0)
  const handledError = useRef<unknown>(null)
  // A page at a time (the API answers `limit` rows, 100 by default); `fetchNextPage` loads the
  // next one, until the server's `nextCursor` runs out, so every row can be reached.
  const query = useInfiniteQuery({
    // Its own entry under the list's key: the review lead reads the same filters as one page
    // (`useQuery`), and a paged entry and a single page can't share a cache entry.
    queryKey: [...(isAccountQuery
      ? accountTransactionsKey(runtime.epochId, validAccount ? accountId : 0, filters)
      : transactionsKey(runtime.epochId, filters)), 'pages'],
    queryFn: ({ pageParam }: { pageParam?: string }) => runtime.apiClient.read(isAccountQuery
      ? createAccountTransactionsEndpoint(accountId!, filters, undefined, pageParam)
      : createAggregateTransactionsEndpoint(filters, undefined, pageParam)),
    initialPageParam: undefined as string | undefined,
    // A nullish cursor (or an older server without one) means there is no next page.
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: validAccount,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (query.error === handledError.current) return
    handledError.current = query.error
    if (!(query.error instanceof ApiError)) return
    if (query.error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess, query.error])

  const error = query.error instanceof ApiError ? query.error : null
  const isNotFound = error?.code === 'http' && error.status === 404
  const isAccessTransition = error?.code === 'mfa-required'
  const suppressData = error?.code === 'invalid-response' || isNotFound || isAccessTransition
  const pages = query.data?.pages
  // The pages as one list. `total` and the sum are the first page's: the API counts only there.
  const data = pages && pages.length > 0
    ? { transactions: pages.flatMap((page) => page.transactions), total: pages[0]?.total ?? null, totalAmount: pages[0]?.totalAmount ?? null, completeness: pages[0]?.completeness ?? null, hasMore: query.hasNextPage }
    : undefined
  return {
    ...query,
    data: suppressData ? undefined : data,
    isInvalidAccountId: !validAccount,
    isNotFound,
    isAccessTransition,
    isInitialFailure: validAccount && query.isError && (query.data === undefined || suppressData),
    isRefreshFailure: query.isError && query.data !== undefined && !suppressData,
    // Loading the next page is not a refresh of the ones shown.
    isRefreshing: query.isFetching && !query.isFetchingNextPage && query.data !== undefined,
  }
}
