import { skipToken, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createRedemptionEstimateEndpoint, type RedemptionEstimateRequest } from './portfolios-contract'
import { redemptionEstimateKey } from './query-keys'
import { isNotFound, usePortfolioAccessErrors } from './query-state'

/** How long the form waits for an estimate before going on without one. */
export const ESTIMATE_TIMEOUT_MS = 4_000

/** Rejects when the estimate takes too long, whatever the request is waiting on. */
function inTime<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The redemption estimate took too long')), ESTIMATE_TIMEOUT_MS)
  })
  return Promise.race([request, tooLate]).finally(() => clearTimeout(timer))
}

/**
 * What the API reckons a redemption pays; null when it can't tell, or didn't answer. Asks nothing
 * while `request` is null, and never again on its own: the form waits for it, and works without.
 */
export function useRedemptionEstimate(request: RedemptionEstimateRequest | null) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useRedemptionEstimate requires an authenticated runtime')
  const query = useQuery({
    queryKey: redemptionEstimateKey(runtime.epochId, request),
    queryFn: request !== null ? () => inTime(runtime.apiClient.read(createRedemptionEstimateEndpoint(request))) : skipToken,
    networkMode: 'always',
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const errors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(errors, blockAccess)
  return {
    estimate: query.isError ? null : query.data?.estimatedAmount ?? null,
    isFetching: query.isFetching,
    /** An API older than the estimate, which drops the amount received without a word. */
    isUnsupported: isNotFound(query.error),
  }
}
