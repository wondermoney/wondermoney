import { useQueryClient } from '@tanstack/react-query'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard, useReportDirty } from '@/lib/navigation/discard-guard'

import { LoanDetailScreen, type LoanDetailViewState, type ProjectionState } from './loan-detail-screen'
import { LoanHistory } from './loan-history'
import { parseLoanId } from './loans-contract'
import { mapLoan, mapLoanProjection, mapRepayments } from './loans-view-model'
import { loanHistoryKey } from './query-keys'
import { useLoan } from './use-loan'
import { useLoanProjection } from './use-loan-projection'
import { useLoanRepayments } from './use-loan-repayments'
import { useLoanRepaymentCandidates } from './use-loan-repayment-candidates'
import { useLoanMetadataMutation } from './use-loan-metadata-mutation'
import { classifyRepaymentWriteFailure, useLoanRepaymentMutation } from './use-loan-repayment-mutation'

export function LoanDetailRoute() {
  const params = useLocalSearchParams<{ loanId?: string | string[] }>()
  const loanId = parseLoanId(params.loanId)
  const { runtime } = useProductRuntime()
  const scope = `${runtime?.epochId}:${loanId}`
  return <ScopedLoanDetail key={scope} loanId={loanId} />
}

function ScopedLoanDetail({ loanId }: { loanId: number | null }) {
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  const { runtime } = useProductRuntime()
  const queryClient = useQueryClient()
  const loanQuery = useLoan(loanId)
  const repaymentsQuery = useLoanRepayments(loanId)
  const [extra, setExtra] = useState(0)
  // The contract warning describes the regular payment, even during a what-if preview.
  const baseline = useLoanProjection(loanId)
  const withExtra = useLoanProjection(extra > 0 ? loanId : null, extra)
  const projectionQuery = extra > 0 ? withExtra : baseline
  const candidatesQuery = useLoanRepaymentCandidates(loanId)
  const repaymentMutation = useLoanRepaymentMutation()
  const loanMutation = useLoanMetadataMutation()
  const router = useRouter()
  const repaymentPending = loanId !== null && repaymentMutation.isLoanPending(loanId)
  const loanPending = loanId !== null && loanMutation.isLoanPending(loanId)
  const guard = useDiscardGuard({ busy: repaymentPending || loanPending })
  const [repaymentDirty, setRepaymentDirty] = useState(false)
  const [historyDirty, setHistoryDirty] = useState(false)
  useReportDirty(repaymentDirty || historyDirty, guard.setDirty)
  // An edit starts from the amounts shown, so it waits until they are read again after the last one.
  const repaymentsOutOfDate = [repaymentsQuery, candidatesQuery].some((query) => query.data !== undefined && query.fetchStatus !== 'idle')
  let state: LoanDetailViewState
  if (loanQuery.isInvalidId) state = { status: 'invalid-id' }
  else if (loanQuery.isAccessTransition || repaymentsQuery.isAccessTransition || baseline.isAccessTransition || withExtra.isAccessTransition || candidatesQuery.isAccessTransition) state = { status: 'access-transition' }
  else if (loanQuery.isLoading) state = { status: 'loading' }
  else if (loanQuery.data) {
    let history: Extract<LoanDetailViewState, { status: 'loaded' }>['history']
    if (repaymentsQuery.isLoading) history = { status: 'loading' }
    else if (repaymentsQuery.data) history = { status: repaymentsQuery.isRefreshFailure ? 'refresh-error' : 'loaded', repayments: mapRepayments(repaymentsQuery.data) }
    else if (repaymentsQuery.error instanceof ApiError && repaymentsQuery.error.code === 'invalid-response') history = { status: 'invalid-response' }
    else history = { status: 'error' }
    let projection: ProjectionState
    if (projectionQuery.isLoading) projection = { status: 'loading' }
    else if (projectionQuery.data) projection = { status: projectionQuery.isRefreshFailure ? 'refresh-error' : 'loaded', projection: mapLoanProjection(projectionQuery.data.projection) }
    else projection = { status: 'error' }
    state = {
      status: loanQuery.isRefreshFailure ? 'refresh-error' : 'loaded',
      loan: mapLoan(loanQuery.data.loan, baseline.data?.projection ?? (baseline.isFetched ? 'unavailable' : 'loading')),
      history,
      projection,
      refreshing: loanQuery.isRefreshing || repaymentsQuery.isRefreshing || projectionQuery.isRefreshing,
    }
  } else if (loanQuery.isNotFound) state = { status: 'not-found' }
  else if (loanQuery.error instanceof ApiError && loanQuery.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }
  let candidates: import('./loan-repayment-workflow').CandidateState
  if (candidatesQuery.isLoading) candidates = { status: 'loading' }
  else if (candidatesQuery.data) candidates = { status: candidatesQuery.isRefreshFailure ? 'refresh-error' : 'loaded', candidates: candidatesQuery.data.candidates }
  else if (candidatesQuery.error instanceof ApiError && candidatesQuery.error.code === 'invalid-response') candidates = { status: 'invalid-response' }
  else candidates = { status: 'error' }
  const refreshRepaymentAuthority = async () => {
    const [historyResult, candidatesResult] = await Promise.all([repaymentsQuery.refetch(), candidatesQuery.refetch()])
    const authoritative = historyResult.isSuccess && candidatesResult.isSuccess && historyResult.data !== undefined && candidatesResult.data !== undefined
    if (authoritative && loanId !== null) repaymentMutation.markAuthoritativeRefresh(loanId)
    return authoritative
  }
  const refreshLoan = async () => {
    const result = await loanQuery.refetch()
    if (result.isSuccess && loanId !== null) loanMutation.markAuthoritativeRefresh(loanId)
  }
  // The open panel is read again now, a closed one when it opens.
  const refreshHistory = async () => {
    if (runtime && loanId !== null) await queryClient.invalidateQueries({ queryKey: loanHistoryKey(runtime.epochId, loanId) })
  }
  return (
    <LoanDetailScreen
      state={state}
      preview={loanId === null ? undefined : { extra, onPreview: setExtra }}
      tools={loanId !== null && loanQuery.data?.loan.loanKey === loanId ? <LoanHistory
        key={loanQuery.data.loan.currency.code}
        loanId={loanId}
        currency={loanQuery.data.loan.currency.code}
        editable={canWrite && loanQuery.data.loan.status === 'ACTIVE' && !loanQuery.isRefreshFailure}
        pending={loanPending || repaymentPending}
        refreshRequired={loanMutation.requiresAuthoritativeRefresh(loanId)}
        onDirtyChange={setHistoryDirty}
        onRefresh={refreshLoan}
        onWrite={async (change) => { await loanMutation.mutateAsync({ loanId, ...change }) }}
      /> : null}
      onBack={() => void guard.leave(() => router.replace('/loans'))}
      onEdit={canWrite ? () => { if (loanId !== null) router.push({ pathname: '/loans/[loanId]/edit', params: { loanId: String(loanId) } } as Href) } : undefined}
      onRefresh={async () => { await Promise.all([refreshLoan(), repaymentsQuery.refetch(), baseline.refetch(), extra > 0 && withExtra.refetch(), candidatesQuery.refetch(), refreshHistory(), refetchAccess()]) }}
      reopening={loanId !== null && loanMutation.isLoanPending(loanId)}
      onReopen={canWrite ? async () => { if (loanId !== null) await loanMutation.mutateAsync({ loanId, value: { status: 'ACTIVE' } }) } : undefined}
      onRetryProjection={async () => { await projectionQuery.refetch() }}
      // What was typed there stays, whoever may change the loan now: the refused save says why.
      repaymentWorkflow={!canWrite && !repaymentDirty ? undefined : {
        candidates,
        pending: repaymentPending || loanPending,
        refreshing: repaymentsOutOfDate,
        refreshRequired: loanId !== null && repaymentMutation.requiresAuthoritativeRefresh(loanId),
        onDirtyChange: setRepaymentDirty,
        onRefreshCandidates: async () => { await candidatesQuery.refetch() },
        onResolveUnknown: refreshRepaymentAuthority,
        onWrite: async (write) => {
          try {
            await repaymentMutation.mutateAsync(write)
            return 'success'
          } catch (error) {
            const failure = classifyRepaymentWriteFailure(error)
            // Closed since it was read here: read again, the screen offers to reopen it.
            if (failure === 'closed') void refreshLoan()
            return failure
          }
        },
      }}
    />
  )
}
