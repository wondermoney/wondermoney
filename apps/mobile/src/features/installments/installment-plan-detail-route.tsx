import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { canWriteAccount } from '@/features/accounts/account-access'
import { parseAccountId } from '@/features/accounts/accounts-contract'
import { useAccounts } from '@/features/accounts/use-accounts'

import { InstallmentPlanDetailScreen, type InstallmentPlanDetailViewState } from './installment-plan-detail-screen'
import { InstallmentPlanEditor } from './installment-plan-editor'
import { parseInstallmentPlanId, type InstallmentPlanDetailDto } from './installments-contract'
import { useInstallmentLinking } from './use-installment-linking'
import { classifyInstallmentWriteFailure, useDeleteInstallmentPlan, type InstallmentWriteFailure } from './use-installment-plan-mutations'
import { useInstallmentPlan } from './use-installment-plans'

export function InstallmentPlanDetailRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[]; planId?: string | string[] }>()
  const routeAccountId = parseAccountId(params.accountId)
  const planId = parseInstallmentPlanId(params.planId)
  const query = useInstallmentPlan(planId)
  const [editing, setEditing] = useState<InstallmentPlanDetailDto | null>(null)
  const remove = useDeleteInstallmentPlan()
  const [deleteFailure, setDeleteFailure] = useState<InstallmentWriteFailure | null>(null)
  const router = useRouter()
  const { signOut } = useProductRuntime()
  // The plan knows its card; the route's account only stands in until it has loaded.
  const accountId = query.data?.installmentPlan.accountKey ?? routeAccountId
  const accountHref = accountId === null ? '/accounts' as const : `/accounts/${accountId}` as const
  const accounts = useAccounts()
  const account = accounts.data?.accounts.find((row) => row.accountKey === accountId)
  const writablePlan = account && canWriteAccount(account) ? query.data?.installmentPlan : undefined
  const linking = useInstallmentLinking(writablePlan ?? null)

  let state: InstallmentPlanDetailViewState
  if (query.isInvalidId) state = { status: 'invalid-id' }
  else if (query.isAccessTransition || accounts.isAccessTransition) state = { status: 'access-transition' }
  else if (query.data) state = { status: 'loaded', plan: query.data.installmentPlan, stale: query.isRefreshFailure, refreshing: query.isRefreshing }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const leave = () => { if (router.canGoBack()) router.back(); else router.replace(accountHref) }

  return (
    <>
      <InstallmentPlanDetailScreen
        onEdit={writablePlan && state.status === 'loaded' && !state.stale ? () => setEditing(writablePlan) : undefined}
        backHref={accountHref}
        deleteFailure={deleteFailure}
        deleting={remove.isPending}
        linking={writablePlan ? linking : undefined}
        onBack={leave}
        onDelete={!writablePlan || planId === null || accountId === null ? undefined : async () => {
          setDeleteFailure(null)
          try {
            await remove.mutateAsync({ planId, accountId })
            leave()
          } catch (error) {
            setDeleteFailure(classifyInstallmentWriteFailure(error))
          }
        }}
        onRetryAccess={accounts.isInitialFailure ? async () => { await accounts.refetch() } : undefined}
        onLogout={signOut}
        onRetry={async () => { await query.refetch() }}
        state={state}
      />
      {/* Open, it stays when the card becomes view only: the refused save says why. */}
      {editing && state.status === 'loaded' && state.plan.installmentPlanKey === editing.installmentPlanKey ? (
        <InstallmentPlanEditor key={editing.installmentPlanKey} plan={editing} onClose={() => setEditing(null)} />
      ) : null}
    </>
  )
}
