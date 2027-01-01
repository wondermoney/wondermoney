import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isManualAssetQueryOfEpoch } from '@/features/manual-assets/query-keys'
import { netWorthKey } from '@/features/net-worth/query-keys'
import { netWorthHistoryReportRootKey } from '@/features/reports/query-keys'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { onDeviceCalendar } from '@/lib/dates/transaction-date'

import { loanCreateEndpoint, loanCreateWriteSchema, loansEndpoint, type LoanCreateWrite } from './loans-contract'
import { loanOverviewKey, loansKey } from './query-keys'

export type LoanCreateFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'invalid' | 'invalid-response' | 'general'

export function classifyLoanCreateFailure(error: unknown): LoanCreateFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'invalid-response') return 'invalid-response'
  if (error.code === 'http' && error.status === 400) return 'invalid'
  return 'general'
}

export function useCreateLoan() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateLoan requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const refresh = () => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: loansKey(runtime.epochId) }),
      queryClient.invalidateQueries({ queryKey: loanOverviewKey(runtime.epochId) }),
      queryClient.invalidateQueries({ queryKey: netWorthKey(runtime.epochId) }),
      queryClient.invalidateQueries({ queryKey: netWorthHistoryReportRootKey(runtime.epochId) }),
      // Linked debt and equity on the assets the loan secures.
      queryClient.invalidateQueries({ predicate: isManualAssetQueryOfEpoch(runtime.epochId) }),
    ])
  }

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (value: LoanCreateWrite) => {
      const body = loanCreateWriteSchema.parse(value)
      return keyedWrite(runtime.apiClient, loanCreateEndpoint, {
        body,
        commit: refresh,
        lists: [loansKey(runtime.epochId)],
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
      if (mayHaveBeenSaved(error)) refresh()
    },
  })
  return {
    ...mutation,
    /** Whether the household has a loan like this one now, read from the server. */
    isSaved: async (value: LoanCreateWrite) => {
      const { loans } = await runtime.apiClient.read(onDeviceCalendar(loansEndpoint))
      const saved = loans.some((loan) => loan.name.trim() === value.name.trim() && loan.type === value.type)
      if (saved) refresh()
      return saved
    },
  }
}
