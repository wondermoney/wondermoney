import { skipToken, useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { createEarningsEndpoint, isValidSymbol } from './markets-contract'
import { earningsKey } from './query-keys'

// Recheck on a later visit so a background refresh can reach this panel.
const EARNINGS_STALE_TIME_MS = 5 * 60 * 1000

export function useTickerEarnings(symbol: string | null) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTickerEarnings requires an authenticated runtime')
  const validSymbol = symbol !== null && isValidSymbol(symbol)
  const handledError = useRef<unknown>(null)
  const query = useQuery({
    queryKey: earningsKey(runtime.epochId, validSymbol ? symbol : ''),
    queryFn: validSymbol ? () => runtime.apiClient.read(createEarningsEndpoint(symbol)) : skipToken,
    staleTime: EARNINGS_STALE_TIME_MS,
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
  const isAccessTransition = error?.code === 'mfa-required'
  const suppressData = error?.code === 'invalid-response' || isAccessTransition
  return {
    ...query,
    data: suppressData ? undefined : query.data,
    isAccessTransition,
  }
}
