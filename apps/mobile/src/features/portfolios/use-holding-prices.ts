import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import {
  createHoldingPriceHistoryEndpoint,
  createHoldingPriceOnDayEndpoint,
  createRemoveHoldingPriceEndpoint,
  createSaveHoldingPriceEndpoint,
  holdingPriceWriteSchema,
  type HoldingPriceWrite,
} from './portfolios-contract'
import { holdingPriceHistoryKey, holdingPriceOnDayKey, isPortfolioTradeAffectedQuery } from './query-keys'
import { conservativePortfolioQueryOptions, isAccessError, isInvalidResponse, usePortfolioAccessErrors } from './query-state'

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

/** A manual price changes the holding's value and its history, as a trade does. */
const refreshAfterPriceChange = (queryClient: QueryClient, epochId: number) => {
  void queryClient.invalidateQueries({ predicate: (query) => isPortfolioTradeAffectedQuery(query.queryKey, epochId) })
}

/** Sets, changes and removes the household's price for a day. Both are safe to send again. */
export function useHoldingPriceWrites(financialAssetKey: number) {
  const { runtime, blockAccess } = useAuthenticatedRuntime()
  const queryClient = useQueryClient()
  const shared = {
    retry: false,
    networkMode: 'always' as const,
    onError: (error: Error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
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
    mutationFn: (date: string) => runtime.apiClient.write(createRemoveHoldingPriceEndpoint(financialAssetKey, date), {
      commit: () => refreshAfterPriceChange(queryClient, runtime.epochId),
    }),
  })
  return { save, remove }
}
