import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useDebouncedValue } from '@/features/markets/use-debounced-value'

import { transactionMerchantsEndpoint } from './report-merchants-contract'

const reportMerchantsKey = (epochId: number, search: string) => ['reports', epochId, 'merchants', search] as const

export function useReportMerchants(search = '') {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useReportMerchants requires an authenticated runtime')
  const term = search.trim()
  const debouncedTerm = useDebouncedValue(term, 300)
  const query = useQuery({
    queryKey: reportMerchantsKey(runtime.epochId, debouncedTerm),
    queryFn: () => runtime.apiClient.read(transactionMerchantsEndpoint(debouncedTerm)),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  return { ...query, isSearching: term !== debouncedTerm || query.isPending || query.isFetching }
}
