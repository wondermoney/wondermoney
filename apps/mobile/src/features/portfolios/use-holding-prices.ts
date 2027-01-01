import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'

import {
  createHoldingPriceHistoryEndpoint,
  createHoldingPriceOnDayEndpoint,
  createRemoveHoldingPriceEndpoint,
  createSaveHoldingPriceEndpoint,
  holdingPriceWriteSchema,
  type HoldingPriceWrite,
} from './portfolios-contract'
import { holdingPriceHistoryKey, holdingPriceOnDayKey, isPortfolioHistoryQuery, isPortfolioTradeAffectedQuery } from './query-keys'
import { conservativePortfolioQueryOptions, isAccessError, isInvalidResponse, isNotFound, usePortfolioAccessErrors } from './query-state'

function useAuthenticatedRuntime() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('Holding prices require an authenticated runtime')
  return { runtime, blockAccess }
}

/** A security's daily prices, with the household's manual ones among them. */
export function useHoldingPriceHistory(financialAssetKey: number, { enabled = true }: { enabled?: boolean } = {}) {
  const { runtime, blockAccess } = useAuthenticatedRuntime()
  const query = useQuery({
    queryKey: holdingPriceHistoryKey(runtime.epochId, financialAssetKey),
    queryFn: () => runtime.apiClient.read(createHoldingPriceHistoryEndpoint(financialAssetKey)),
    enabled,
    ...conservativePortfolioQueryOptions,
  })
  const errors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(errors, blockAccess)
  return { ...query, data: isAccessError(query.error) || isInvalidResponse(query.error) ? undefined : query.data }
}

/** What a day holds now, for the form: read each time, as someone else may have set a price. */
export function useHoldingPriceOnDay(financialAssetKey: number, date: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { runtime, blockAccess } = useAuthenticatedRuntime()
  const query = useQuery({
    queryKey: holdingPriceOnDayKey(runtime.epochId, financialAssetKey, date),
    queryFn: () => runtime.apiClient.read(createHoldingPriceOnDayEndpoint(financialAssetKey, date)),
    enabled,
    ...conservativePortfolioQueryOptions,
    refetchOnMount: 'always',
    staleTime: 0,
  })
  const errors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(errors, blockAccess)
  return query
}

/** What the worker usually needs to rebuild the history of a few portfolios. */
export const HISTORY_REBUILD_MS = 5000

/**
 * A manual price counts in the holding's value at once, so everything a trade changes is read again.
 * Unlike after a trade, the stored history isn't rebuilt yet: that waits on the worker, and nothing
 * says when it is done. So what is read from it is read a second time a little later, and stays out
 * of date after that, for the next visit to read once more.
 */
function refreshAfterPriceChange(queryClient: QueryClient, epochId: number) {
  void queryClient.invalidateQueries({ predicate: (query) => isPortfolioTradeAffectedQuery(query.queryKey, epochId) })
  const history = { predicate: (query: { queryKey: readonly unknown[] }) => isPortfolioHistoryQuery(query.queryKey, epochId) }
  setTimeout(() => {
    void queryClient.invalidateQueries(history).finally(() => queryClient.invalidateQueries({ ...history, refetchType: 'none' }))
  }, HISTORY_REBUILD_MS)
}

/**
 * Sets, changes and removes the household's price for a day. Setting one again changes nothing. One
 * that is gone when it is removed, by someone else or by a removal whose answer was lost, is done.
 */
export function useHoldingPriceWrites(financialAssetKey: number) {
  const { runtime, blockAccess } = useAuthenticatedRuntime()
  const queryClient = useQueryClient()
  const shared = {
    retry: false,
    networkMode: 'always' as const,
    onError: (error: Error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // It may be saved all the same, or what the form shows is no longer there.
      if (mayHaveBeenSaved(error) || isNotFound(error)) refreshAfterPriceChange(queryClient, runtime.epochId)
    },
  }
  const save = useMutation({
    ...shared,
    mutationFn: ({ date, value }: { date: string; value: HoldingPriceWrite }) => {
      const body = holdingPriceWriteSchema.parse(value)
      return runtime.apiClient.write(createSaveHoldingPriceEndpoint(financialAssetKey, date), {
        body, commit: () => refreshAfterPriceChange(queryClient, runtime.epochId),
      })
    },
  })
  const remove = useMutation({
    ...shared,
    mutationFn: async (date: string) => {
      try {
        await runtime.apiClient.write(createRemoveHoldingPriceEndpoint(financialAssetKey, date), {
          commit: () => refreshAfterPriceChange(queryClient, runtime.epochId),
        })
      } catch (error) {
        if (!isNotFound(error)) throw error
        refreshAfterPriceChange(queryClient, runtime.epochId)
      }
    },
  })
  return { save, remove }
}
