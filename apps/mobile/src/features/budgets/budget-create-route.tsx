import { useRoute, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useColorScheme } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useAccounts } from '@/features/accounts/use-accounts'
import { viewerCurrencyCode } from '@/features/accounts/viewer-currency'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useIsDemoAccount } from '@/features/navigation/demo-banner'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { DROP_WHEN_REFUSED } from '@/lib/query/query-client'
import { themeTokens } from '@/theme/tokens'

import { BudgetCreateScreen } from './budget-create-screen'
import { BudgetFailure, BudgetLoading } from './budgets-screen'
import { newBudgetCandidates } from './budget-create-model'
import { budgetInventoryEndpoint, budgetsEndpoint, createBudgetDetailEndpoint, createBudgetMonthEndpoint, type BudgetCreateWrite } from './budgets-contract'
import { budgetDetailKey, budgetInventoryKey, budgetMonthKey, budgetsKey, firstBudgetVisitKey } from './query-keys'
import { classifyCreateBudgetFailure, useCreateBudget, type CreateBudgetFailure } from './use-create-budget'
import { useBudgetInventory } from './use-budget-inventory'

export function BudgetCreateRoute() {
  const mutation = useCreateBudget()
  const inventory = useBudgetInventory()
  const { readOnly } = useHouseholdMembers()
  const demo = useIsDemoAccount()
  // The API gives a new budget its creator's own currency, which the accounts answer names.
  const currency = viewerCurrencyCode(useAccounts().data)
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('BudgetCreateRoute requires an authenticated runtime')
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const router = useRouter()
  const visit = useRoute().key
  const [failure, setFailure] = useState<CreateBudgetFailure | null>(null)
  const submissionGate = useRef(false)
  const [generation, setGeneration] = useState(0)
  const [candidates, setCandidates] = useState<readonly { id: number; name: string }[] | null>(null)
  const [reconciliationFailed, setReconciliationFailed] = useState(false)
  const guard = useDiscardGuard({ busy: mutation.isPending })

  const submit = async (payload: BudgetCreateWrite) => {
    if (submissionGate.current || mutation.isPending || failure === 'unknown' || candidates !== null || reconciliationFailed) return
    submissionGate.current = true
    setFailure(null)
    const before = new Set((inventory.data?.budgets ?? []).map((budget) => budget.budgetKey))
    try {
      const response = await mutation.mutateAsync(payload)
      guard.release()
      // A partner may have shared a budget before this member made their own. Keep the push
      // offer restricted to an empty inventory, also the fallback for older servers.
      const offer = inventory.data?.budgets.length === 0 && !inventory.isError && !inventory.isFetching
      const firstBudget = response.firstBudget ?? offer
      if (firstBudget) queryClient.setQueryData(firstBudgetVisitKey(runtime.epochId), { visit, offer, budgetId: response.budgetKey })
      const list = firstBudget ? { pathname: '/budgets' as const, params: { firstBudget: visit } } : '/budgets'
      const [fullResult] = await Promise.allSettled([
        queryClient.fetchQuery({ queryKey: budgetsKey(runtime.epochId), queryFn: () => runtime.apiClient.read(budgetsEndpoint), staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: budgetDetailKey(runtime.epochId, response.budgetKey), queryFn: () => runtime.apiClient.read(createBudgetDetailEndpoint(response.budgetKey)), meta: DROP_WHEN_REFUSED, staleTime: 0 }),
      ])
      const period = fullResult.status === 'fulfilled' ? fullResult.value.budgets.find((budget) => budget.budgetKey === response.budgetKey) : undefined
      if (!period) { router.replace(list); return }
      const monthResult = await Promise.allSettled([
        queryClient.fetchQuery({ queryKey: budgetMonthKey(runtime.epochId, response.budgetKey, period.year, period.month), queryFn: () => runtime.apiClient.read(createBudgetMonthEndpoint(response.budgetKey, period.year, period.month)), meta: DROP_WHEN_REFUSED, staleTime: 0 }),
      ])
      if (monthResult[0].status === 'fulfilled') router.replace({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: String(response.budgetKey), year: String(period.year), month: String(period.month), ...(firstBudget ? { firstBudget: visit } : {}) } })
      else router.replace(list)
    } catch (error) {
      const kind = classifyCreateBudgetFailure(error)
      setFailure(kind)
      if (kind !== 'unknown') { submissionGate.current = false; return }
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: budgetInventoryKey(runtime.epochId) }),
        queryClient.invalidateQueries({ queryKey: budgetsKey(runtime.epochId) }),
      ])
      const [inventoryResult, fullResult] = await Promise.allSettled([
        queryClient.fetchQuery({ queryKey: budgetInventoryKey(runtime.epochId), queryFn: () => runtime.apiClient.read(budgetInventoryEndpoint), staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: budgetsKey(runtime.epochId), queryFn: () => runtime.apiClient.read(budgetsEndpoint), staleTime: 0 }),
      ])
      if (inventoryResult.status === 'rejected' || fullResult.status === 'rejected') setReconciliationFailed(true)
      else setCandidates(newBudgetCandidates(inventoryResult.value, before))
    }
  }
  if (readOnly || demo) return <BudgetFailure title={t('budgetCreate.title')} message={t(demo ? 'budgetCreate.failures.demo' : 'budgetCreate.failures.read-only')} onBack={() => router.replace('/budgets')} palette={palette} />
  if (inventory.isLoading) return <BudgetLoading label={t('budgetCreate.inventoryLoading')} palette={palette} />
  if (!inventory.data && inventory.isError) return <BudgetFailure title={t('budgetCreate.inventoryErrorTitle')} message={t('budgetCreate.inventoryErrorMessage')} onRetry={async () => { await inventory.refetch() }} onBack={() => router.replace('/budgets')} palette={palette} />
  return <BudgetCreateScreen key={generation} currency={currency} pending={mutation.isPending} failure={failure} candidates={candidates} reconciliationFailed={reconciliationFailed} onDirtyChange={guard.setDirty} onBack={() => void guard.leave(() => router.replace('/budgets'))} onSubmit={submit} onCreateAnother={() => { submissionGate.current = false; setFailure(null); setCandidates(null); setReconciliationFailed(false); setGeneration((value) => value + 1) }} />
}
