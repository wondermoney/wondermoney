import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useAccounts } from '@/features/accounts/use-accounts'
import { useFormWriteAccess } from '@/features/household/use-form-write-access'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { keepsLastRead } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { BudgetAccountsScreen } from './budget-accounts-screen'
import { parseBudgetId } from './budgets-contract'
import { linkableBudgetAccounts } from './budgets-view-model'
import { classifyBudgetAccountsWriteFailure, useBudgetAccountsMutation, type BudgetAccountsWriteFailure } from './use-budget-accounts-mutation'
import { useBudgetAccounts } from './use-budget-accounts'
import { useBudgetDetail } from './use-budget-detail'

export function BudgetAccountsRoute() {
  const params = useLocalSearchParams<{ budgetId?: string | string[] }>()
  const budgetId = parseBudgetId(params.budgetId)
  const linked = useBudgetAccounts(budgetId)
  const detail = useBudgetDetail(budgetId)
  const accounts = useAccounts()
  const { refetch: refetchRole } = useHouseholdWriteAccess()
  const access = useFormWriteAccess()
  const mutation = useBudgetAccountsMutation()
  const [failure, setFailure] = useState<BudgetAccountsWriteFailure | null>(null)
  const router = useRouter()
  const guard = useDiscardGuard({ busy: mutation.isPending })

  if (linked.isAccessTransition || detail.isAccessTransition || accounts.isAccessTransition) return null
  const missing = budgetId === null || linked.isInvalidRoute || linked.isNotFound || detail.isNotFound
  const status = missing ? 'not-found'
    : linked.isLoading || detail.isLoading || accounts.isLoading ? 'loading'
    // A server that can't be reached leaves what was read, so that it doesn't take the form away.
    : !linked.data || !detail.data || !accounts.data || ![linked, detail, accounts].every((query) => keepsLastRead(query.error)) ? 'error'
    : 'ready'

  // A household budget can't link a private account (the API refuses it); a personal one can.
  const visible = accounts.data?.accounts ?? []
  const offered = linkableBudgetAccounts(visible, detail.data?.budget.visibility ?? 'household')
  const offeredIds = new Set(offered.map((account) => account.accountKey))
  const leftOut = new Set(visible.filter((account) => !offeredIds.has(account.accountKey)).map((account) => account.accountKey))

  const submit = async (accountKeys: readonly number[]) => {
    if (budgetId === null || status !== 'ready') return
    setFailure(null)
    try {
      await mutation.mutateAsync({ budgetId, value: { accountKeys: [...accountKeys] } })
      guard.release()
      router.replace('/budgets')
    } catch (error) {
      setFailure(classifyBudgetAccountsWriteFailure(error))
    }
  }

  return <BudgetAccountsScreen
    status={status}
    accounts={offered.map((account) => ({ id: account.accountKey, name: account.accountName }))}
    // A private account an older household budget still links is not resubmitted: saving would fail.
    linkedIds={linked.data?.accounts.map((account) => account.accountKey).filter((id) => !leftOut.has(id)) ?? []}
    privateAccountsHidden={leftOut.size > 0}
    // The whole set is saved, so an older one would drop an account somebody else linked since.
    refreshFailed={linked.isError || detail.isError || accounts.isError}
    refreshing={linked.isFetching}
    pending={mutation.isPending}
    failure={failure}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/budgets'))}
    onRefresh={async () => { await Promise.all([linked.refetch(), detail.refetch(), accounts.refetch(), refetchRole()]) }}
    onSubmit={access === 'allowed' ? submit : undefined}
  />
}
