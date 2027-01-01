import { skipToken, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createLoanProjectionEndpoint, isValidLoanId } from './loans-contract'
import { loanProjectionKey } from './query-keys'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { deviceCalendarKey, onDeviceCalendar } from '@/lib/dates/transaction-date'

export function useLoanProjection(loanId: number | null, extra = 0) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLoanProjection requires an authenticated runtime')
  const valid = loanId !== null && isValidLoanId(loanId)
  return { ...useGuardedQuery(useQuery({
    queryKey: deviceCalendarKey([...loanProjectionKey(runtime.epochId, loanId ?? 0), extra]),
    queryFn: valid ? () => runtime.apiClient.read(onDeviceCalendar(createLoanProjectionEndpoint(loanId, extra))) : skipToken,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })), isInvalidId: !valid }
}
