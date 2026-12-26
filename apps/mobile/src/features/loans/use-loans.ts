import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { loansEndpoint } from './loans-contract'
import { loansKey } from './query-keys'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { deviceCalendarKey, onDeviceCalendar } from '@/lib/dates/transaction-date'

export function useLoans() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLoans requires an authenticated runtime')
  return useGuardedQuery(useQuery({
    queryKey: deviceCalendarKey(loansKey(runtime.epochId)),
    queryFn: () => runtime.apiClient.read(onDeviceCalendar(loansEndpoint)),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}
