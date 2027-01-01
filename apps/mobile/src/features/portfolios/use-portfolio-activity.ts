import { skipToken, useInfiniteQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createPortfolioActivityEndpoint, type PortfolioActivityDto, type PortfolioActivityFilters, isValidPortfolioId } from './portfolios-contract'
import { portfolioActivityKey } from './query-keys'
import { conservativePortfolioQueryOptions, isAccessError, isInvalidResponse, isNotFound, isRateLimited, usePortfolioAccessErrors } from './query-state'

/** Every loaded page of activity as one list, with the API's count across all of them (null from an API that does not page). */
export type PortfolioActivityData = Readonly<{ transactions: PortfolioActivityDto['transactions']; total: number | null; assets?: PortfolioActivityDto['assets'] }>

/**
 * A portfolio's activity (or every portfolio's), a page at a time: `loadMore` reads the next page
 * with the API's cursor while `hasMore`. Asset, type and portfolio filters reach every row,
 * and each selection has its own paging state. `enabled: false` holds the read until ready.
 */
export function usePortfolioActivity(
  portfolioId: number | null | 'aggregate',
  filters: PortfolioActivityFilters | null,
  options: { ticker?: string | null; assetId?: number; type?: string | null; portfolio?: number; enabled?: boolean } = {},
) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('usePortfolioActivity requires an authenticated runtime')
  const ticker = options.ticker ?? undefined
  const { assetId, type, portfolio } = options
  const validRequest = (portfolioId === 'aggregate' || (portfolioId !== null && isValidPortfolioId(portfolioId))) && filters !== null
  const enabled = validRequest && options.enabled !== false
  const query = useInfiniteQuery({
    queryKey: portfolioActivityKey(runtime.epochId, portfolioId ?? 0, filters?.fromDate, filters?.toDate, ticker, assetId, type, portfolio),
    queryFn: validRequest
      ? ({ pageParam }: { pageParam?: string }) => runtime.apiClient.read(createPortfolioActivityEndpoint(portfolioId === 'aggregate' ? null : portfolioId, filters, { cursor: pageParam, ticker, assetId, type, portfolio }))
      : skipToken,
    initialPageParam: undefined,
    // A nullish cursor ends the list: the last page, or an API that does not page.
    getNextPageParam: (lastPage: PortfolioActivityDto) => lastPage.nextCursor ?? undefined,
    enabled,
    ...conservativePortfolioQueryOptions,
  })
  const accessErrors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(accessErrors, blockAccess)
  const pages = query.data?.pages
  const data = useMemo<PortfolioActivityData | undefined>(() => pages
    ? { transactions: pages.flatMap((page) => page.transactions), total: pages[0]?.total ?? null, assets: pages[0]?.assets }
    : undefined, [pages])
  const hasData = data !== undefined
  const loadMoreFailed = query.isFetchNextPageError && !isRateLimited(query.error)
  const invalidList = isInvalidResponse(query.error) && !loadMoreFailed
  const suppressData = isAccessError(query.error) || invalidList || isNotFound(query.error)
  return {
    data: hasData && !suppressData ? data : undefined,
    hasMore: query.hasNextPage,
    isAccessTransition: isAccessError(query.error),
    isInitialLoading: enabled && !hasData && query.error === null,
    isInvalidRequest: !validRequest,
    isInvalidResponse: invalidList,
    isLoadingMore: query.isFetchingNextPage,
    // A failed "Load more" keeps every loaded row; it is not a failed refresh.
    isLoadMoreError: hasData && loadMoreFailed,
    isNotFound: isNotFound(query.error),
    isRateLimited: isRateLimited(query.error),
    isRefreshFailure: hasData && query.error !== null && !suppressData && !loadMoreFailed,
    isRefreshing: hasData && query.isFetching && !query.isFetchingNextPage,
    loadMore: query.fetchNextPage,
    refetch: query.refetch,
  }
}
