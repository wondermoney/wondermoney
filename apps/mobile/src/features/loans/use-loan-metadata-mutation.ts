import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isManualAssetQueryOfEpoch } from '@/features/manual-assets/query-keys'
import { netWorthKey } from '@/features/net-worth/query-keys'
import { netWorthHistoryReportRootKey } from '@/features/reports/query-keys'
import { ApiError } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { onDeviceCalendar } from '@/lib/dates/transaction-date'

import { loanAdjustmentWriteSchema, loanHistoryEndpoints, loanRateWriteSchema, type LoanAdjustmentWrite, type LoanRateWrite } from './loan-history-contract'
import { createLoanWriteEndpoint, loanWriteSchema, type LoanWrite } from './loans-contract'
import { loanHistoryKey, loanKey, loanProjectionKey, loanOverviewKey, loanRepaymentCandidatesKey, loansKey } from './query-keys'

export type LoanWriteFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'not-found' | 'network-ambiguous' | 'invalid' | 'invalid-response' | 'below-zero' | 'general'

export function classifyLoanWriteFailure(error: unknown): LoanWriteFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'cancelled') return 'cancelled'
  if (error.code === 'network') return 'network-ambiguous'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'invalid-response') return 'invalid-response'
  if (error.code === 'http' && error.serverCode === 'loan_balance_below_zero') return 'below-zero'
  return 'general'
}

export type HistoryWrite =
  | { kind: 'adjustment'; value: LoanAdjustmentWrite }
  | { kind: 'rate'; value: LoanRateWrite }

/** Why an adjustment or a rate change was refused: a write failure, or one of the reasons only these have. */
export type HistoryWriteFailure = LoanWriteFailure | 'closed' | 'rate-exists'

export function classifyHistoryWriteFailure(kind: HistoryWrite['kind'], error: unknown): HistoryWriteFailure {
  if (error instanceof ApiError && error.code === 'http') {
    if (error.serverCode === 'loan_closed') return 'closed'
    if (error.serverCode === 'loan_rate_date_taken') return 'rate-exists'
    // An older server sends only the code of the status, and the app has already checked the
    // values, so each status has one reason left. A refusal with another code is not that reason.
    if (error.status === 409 && kind === 'rate' && (error.serverCode ?? 'conflict') === 'conflict') return 'rate-exists'
    if (error.status === 400 && kind === 'adjustment' && (error.serverCode ?? 'bad_request') === 'bad_request') return 'below-zero'
  }
  return classifyLoanWriteFailure(error)
}

type Mutation = { loanId: number } & (HistoryWrite | { kind?: 'metadata'; value: LoanWrite })

export function useLoanMetadataMutation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useLoanMetadataMutation requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const loanLocks = useRef(new Map<number, symbol>())
  const refreshRequired = useRef(new Set<number>())
  const [, setGuardVersion] = useState(0)
  const isLoanPending = useCallback((loanId: number) => loanLocks.current.has(loanId), [])
  const requiresAuthoritativeRefresh = useCallback((loanId: number) => refreshRequired.current.has(loanId), [])
  const markAuthoritativeRefresh = useCallback((loanId: number) => {
    if (refreshRequired.current.delete(loanId)) setGuardVersion((version) => version + 1)
  }, [])

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ loanId, value, kind }: Mutation) => {
      if (loanLocks.current.has(loanId)) throw new Error('A change for this loan is already pending.')
      if (refreshRequired.current.has(loanId)) throw new ApiError('network')
      const lock = Symbol(`loan-${loanId}`)
      loanLocks.current.set(loanId, lock)
      setGuardVersion((version) => version + 1)
      try {
        const commit = () => {
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: loansKey(runtime.epochId) }),
            queryClient.invalidateQueries({ queryKey: loanOverviewKey(runtime.epochId) }),
            queryClient.invalidateQueries({ queryKey: loanKey(runtime.epochId, loanId) }),
            queryClient.invalidateQueries({ queryKey: loanRepaymentCandidatesKey(runtime.epochId, loanId) }),
            queryClient.invalidateQueries({ queryKey: loanProjectionKey(runtime.epochId, loanId) }),
            queryClient.invalidateQueries({ queryKey: netWorthKey(runtime.epochId) }),
            queryClient.invalidateQueries({ queryKey: netWorthHistoryReportRootKey(runtime.epochId) }),
            // Linked debt and equity on the assets the loan secures.
            queryClient.invalidateQueries({ predicate: isManualAssetQueryOfEpoch(runtime.epochId) }),
          ])
        }
        if (kind === 'adjustment') {
          return await keyedWrite(runtime.apiClient, onDeviceCalendar(loanHistoryEndpoints(loanId).addAdjustment), { body: loanAdjustmentWriteSchema.parse(value), commit, lists: [loanHistoryKey(runtime.epochId, loanId)], staysOpen: true })
        }
        if (kind === 'rate') {
          return await keyedWrite(runtime.apiClient, onDeviceCalendar(loanHistoryEndpoints(loanId).addRate), { body: loanRateWriteSchema.parse(value), commit, lists: [loanHistoryKey(runtime.epochId, loanId)], staysOpen: true })
        }
        return await runtime.apiClient.write(onDeviceCalendar(createLoanWriteEndpoint(loanId)), { body: loanWriteSchema.parse(value), commit })
      } catch (error) {
        if (error instanceof ApiError && (error.code === 'network' || error.code === 'invalid-response')) {
          refreshRequired.current.add(loanId)
          setGuardVersion((version) => version + 1)
        }
        throw error
      } finally {
        if (loanLocks.current.get(loanId) === lock) {
          loanLocks.current.delete(loanId)
          setGuardVersion((version) => version + 1)
        }
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })

  return { ...mutation, isLoanPending, requiresAuthoritativeRefresh, markAuthoritativeRefresh }
}
