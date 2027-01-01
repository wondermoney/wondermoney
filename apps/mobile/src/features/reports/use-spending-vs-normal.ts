import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { monthKeyOf } from './month-comparison-months'
import { spendingVsNormalReportKey } from './query-keys'
import { conservativeReportQueryOptions, isAccessError, isInvalidResponse, useReportAccessErrors } from './query-state'
import { createSpendingVsNormalEndpoint, type ReportFilters } from './reports-contract'

export function useSpendingVsNormal(filters: ReportFilters) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useSpendingVsNormal requires an authenticated runtime')
  const [month, setMonth] = useState(() => monthKeyOf(new Date()))
  const endpoint = createSpendingVsNormalEndpoint(filters, month)
  const query = useQuery({
    queryKey: spendingVsNormalReportKey(runtime.epochId, filters, month),
    queryFn: () => runtime.apiClient.read(endpoint),
    ...conservativeReportQueryOptions,
  })
  const errors = useMemo(() => [query.error], [query.error])
  useReportAccessErrors(errors, blockAccess)
  return {
    month, setMonth,
    isFetching: query.isFetching,
    isLoading: query.isLoading,
    isAccessTransition: isAccessError(query.error),
    invalid: isInvalidResponse(query.error),
    data: query.isSuccess && query.data.data.month === month ? query.data : undefined,
    refetch: async () => { await query.refetch() },
  }
}
