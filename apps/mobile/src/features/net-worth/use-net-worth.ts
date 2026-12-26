import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { deviceCalendarKey, onDeviceCalendar } from '@/lib/dates/transaction-date'

import { createNetWorthEndpoint } from './net-worth-contract'
import { memberNetWorthKey } from './query-keys'

/** The household's net worth, or one member's (or Shared's) with `member` (a key or `shared`). */
export function useNetWorth(member?: string) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useNetWorth requires an authenticated runtime')

  const handledError = useRef<unknown>(null)
  const query = useQuery({
    queryKey: deviceCalendarKey(memberNetWorthKey(runtime.epochId, member)),
    queryFn: () => runtime.apiClient.read(onDeviceCalendar(createNetWorthEndpoint(member))),
    retry: false,
  })

  useEffect(() => {
    if (query.error === handledError.current) return
    handledError.current = query.error
    if (!(query.error instanceof ApiError)) return
    if (query.error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess, query.error])

  const errorCode = query.error instanceof ApiError ? query.error.code : null
  const isAccessTransition = errorCode === 'mfa-required'
  const suppressFinancialData = errorCode === 'invalid-response' || isAccessTransition
  return {
    ...query,
    data: suppressFinancialData ? undefined : query.data,
    isAccessTransition,
    isInitialFailure: query.isError && (query.data === undefined || isAccessTransition),
    isRefreshFailure: query.isError && query.data !== undefined && !isAccessTransition,
    isRefreshing: query.isFetching && query.data !== undefined,
  }
}
