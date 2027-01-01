import { skipToken, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createHoldingTotalsEndpoint, isValidPortfolioId } from './portfolios-contract'
import { holdingTotalsKey } from './query-keys'
import { conservativePortfolioQueryOptions, isAccessError, isInvalidResponse, isNotFound, usePortfolioAccessErrors } from './query-state'

/**
 * A holding's totals (bought, sold, dividends, net invested), summed by the API over every trade in
 * the viewer's currency. Its own query, like dividend income: the totals are supplementary, so a
 * slow or failed read never holds up the rest of the holding.
 */
export function useHoldingTotals(portfolioId: number | null, financialAssetKey: number | null, options: { enabled?: boolean } = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useHoldingTotals requires an authenticated runtime')
  const valid = portfolioId !== null && isValidPortfolioId(portfolioId) && financialAssetKey !== null && isValidPortfolioId(financialAssetKey)
  const query = useQuery({
    queryKey: holdingTotalsKey(runtime.epochId, valid ? portfolioId : 0, valid ? financialAssetKey : 0),
    queryFn: valid ? () => runtime.apiClient.read(createHoldingTotalsEndpoint(portfolioId, financialAssetKey)) : skipToken,
    enabled: options.enabled,
    ...conservativePortfolioQueryOptions,
  })
  const errors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(errors, blockAccess)
  const suppress = isAccessError(query.error) || isInvalidResponse(query.error) || isNotFound(query.error)
  return { ...query, data: suppress ? undefined : query.data }
}
