import { skipToken, useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { transactionsRootKey } from '@/features/transactions/query-keys'
import { createAccountTransactionsEndpoint } from '@/features/transactions/transactions-contract'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'

import { linkCandidates, linkSearchFilters, type LinkCandidate } from './installment-link-candidates'
import type { InstallmentPlanDetailDto } from './installments-contract'
import {
  classifyInstallmentLinkFailure,
  installmentLinkFailureMessage,
  useLinkInstallment,
  useUnlinkInstallment,
} from './use-installment-plan-mutations'

export type InstallmentLinkCandidates =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; rows: readonly LinkCandidate[] }

/** What the plan screen needs to link and unlink installments by hand. */
export type InstallmentLinking = Readonly<{
  /** The installment whose picker is open, or null. */
  target: number | null
  candidates: InstallmentLinkCandidates
  showAllAmounts: boolean
  includePositivePayments: boolean
  pending: boolean
  /** The message key of the last refusal, or null. */
  failure: string | null
  open: (installmentNumber: number) => void
  close: () => void
  retryCandidates: () => void
  toggleShowAllAmounts: () => void
  toggleIncludePositivePayments: () => void
  /** Link the open installment to this transaction; the picker closes once it is linked. */
  link: (transactionKey: number) => Promise<void>
  unlink: (installmentNumber: number) => Promise<void>
}>

/**
 * Manual installment links for the plan screen: the card's posted charges and optional positive
 * payments near the installment's day, from the account transaction list; link and unlink writes; and
 * the reason a write was refused. Candidates live under the transactions root, so a link change
 * refreshes them with the lists.
 */
export function useInstallmentLinking(plan: InstallmentPlanDetailDto | null): InstallmentLinking {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useInstallmentLinking requires an authenticated runtime')
  const [selection, setSelection] = useState<{ epochId: number; planId: number; installmentNumber: number } | null>(null)
  const [showAllAmounts, setShowAllAmounts] = useState(false)
  const [includePositivePayments, setIncludePositivePayments] = useState(false)
  const [writeFailure, setFailure] = useState<{ epochId: number; planId: number; message: string } | null>(null)
  const linkWrite = useLinkInstallment()
  const unlinkWrite = useUnlinkInstallment()

  const target = selection && selection.planId === plan?.installmentPlanKey && selection.epochId === runtime.epochId
    ? selection.installmentNumber
    : null
  const installment = plan?.installments.find((row) => row.installmentNumber === target) ?? null
  const accountId = plan?.accountKey ?? 0
  const filters = installment ? linkSearchFilters(installment.scheduledDate, { includePositivePayments }) : null
  const search = useGuardedQuery(useQuery({
    queryKey: [...transactionsRootKey(runtime.epochId), 'installment-candidates', accountId, installment?.scheduledDate ?? null, includePositivePayments],
    queryFn: filters !== null && accountId > 0
      ? () => runtime.apiClient.read(createAccountTransactionsEndpoint(accountId, filters))
      : skipToken,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))

  let candidates: InstallmentLinkCandidates = { status: 'loading' }
  if (search.data && plan && installment) candidates = { status: 'loaded', rows: linkCandidates(search.data.transactions, installment, { currency: plan.currency, showAllAmounts, includePositivePayments }) }
  else if (search.isError && !search.isFetching) candidates = { status: 'error' }

  return {
    target: installment ? target : null,
    candidates,
    showAllAmounts,
    includePositivePayments,
    pending: linkWrite.isPending || unlinkWrite.isPending,
    failure: writeFailure && writeFailure.planId === plan?.installmentPlanKey && writeFailure.epochId === runtime.epochId ? writeFailure.message : null,
    open: (installmentNumber) => {
      if (!plan) return
      setFailure(null)
      setShowAllAmounts(false)
      setIncludePositivePayments(false)
      setSelection({ epochId: runtime.epochId, planId: plan.installmentPlanKey, installmentNumber })
    },
    close: () => {
      setFailure(null)
      setSelection(null)
    },
    retryCandidates: () => { if (installment) void search.refetch() },
    toggleShowAllAmounts: () => setShowAllAmounts((value) => !value),
    toggleIncludePositivePayments: () => setIncludePositivePayments((value) => !value),
    link: async (transactionKey) => {
      if (!plan || !installment || search.isAccessTransition || (search.isError && !search.data)) return
      setFailure(null)
      try {
        await linkWrite.mutateAsync({ planId: plan.installmentPlanKey, accountId: plan.accountKey, installmentNumber: installment.installmentNumber, transactionKey })
        setSelection((current) => current === selection ? null : current)
      } catch (error) {
        setFailure({ epochId: runtime.epochId, planId: plan.installmentPlanKey, message: installmentLinkFailureMessage(classifyInstallmentLinkFailure(error), 'link') })
      }
    },
    unlink: async (installmentNumber) => {
      if (!plan) return
      setFailure(null)
      try {
        await unlinkWrite.mutateAsync({ planId: plan.installmentPlanKey, accountId: plan.accountKey, installmentNumber })
      } catch (error) {
        setFailure({ epochId: runtime.epochId, planId: plan.installmentPlanKey, message: installmentLinkFailureMessage(classifyInstallmentLinkFailure(error), 'unlink') })
      }
    },
  }
}
