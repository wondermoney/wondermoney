import { skipToken, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createLoanRepaymentCandidatesEndpoint, isValidLoanId } from './loans-contract'
import { loanRepaymentCandidatesKey } from './query-keys'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { deviceCalendarKey, onDeviceCalendar } from '@/lib/dates/transaction-date'

export function useLoanRepaymentCandidates(loanId: number | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLoanRepaymentCandidates requires an authenticated runtime')
  const valid = loanId !== null && isValidLoanId(loanId)
  return {
    ...useGuardedQuery(useQuery({
      queryKey: deviceCalendarKey(loanRepaymentCandidatesKey(runtime.epochId, loanId ?? 0)),
      queryFn: valid ? () => runtime.apiClient.read(onDeviceCalendar(createLoanRepaymentCandidatesEndpoint(loanId))) : skipToken,
      retry: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    })),
    isInvalidId: !valid,
  }
}
