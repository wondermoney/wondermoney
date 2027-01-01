import { useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCategories } from '@/features/categories/use-categories'
import { mapCategories } from '@/features/categories/categories-view-model'
import { keepsLastRead } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { BudgetAddCategoryScreen, type Reconciliation } from './budget-add-category-screen'
import { availableLeafCategories } from './budget-category-options'
import { isValidBudgetPeriod, parseBudgetId, parseBudgetPeriodPart, type BudgetAddCategoryWrite } from './budgets-contract'
import { classifyAddBudgetCategoryFailure, useAddBudgetCategory, type AddBudgetCategoryFailure } from './use-add-budget-category'
import { useBudgetMonth } from './use-budget-month'
import { useBudgets } from './use-budgets'

export function BudgetAddCategoryRoute() {
  const params = useLocalSearchParams<{ budgetId?: string | string[]; year?: string; month?: string }>()
  const budgetId = parseBudgetId(params.budgetId)
  const roots = useBudgets()
  const serverPeriod = roots.data?.budgets.find((item) => item.budgetKey === budgetId)
  const year = serverPeriod?.year ?? null
  const month = serverPeriod?.month ?? null
  const budget = useBudgetMonth(budgetId, year, month)
  const categories = useCategories()
  const mutation = useAddBudgetCategory()
  const { t, i18n } = useTranslation()
  const router = useRouter()
  const [failure, setFailure] = useState<AddBudgetCategoryFailure | null>(null)
  const [reconciliation, setReconciliation] = useState<Reconciliation>(null)
  const submissionGate = useRef(false)
  const guard = useDiscardGuard({ busy: mutation.isPending })
  if (budget.isAccessTransition || categories.isAccessTransition || roots.isAccessTransition) return null

  const missing = budgetId === null || budget.isNotFound || (roots.data && !serverPeriod && !roots.isError)
  const status = missing ? 'not-found'
    : ![roots, budget, categories].every((query) => keepsLastRead(query.error)) ? 'error'
    // A server that can't be reached leaves what was read, so that it doesn't take the form away.
    : budget.data && categories.data && year !== null && month !== null ? 'ready'
    : roots.isLoading || budget.isLoading || categories.isLoading ? 'loading'
    : 'error'
  const openedYear = parseBudgetPeriodPart(params.year)
  const openedMonth = parseBudgetPeriodPart(params.month)
  const hasOrigin = openedYear !== null && openedMonth !== null && isValidBudgetPeriod(openedYear, openedMonth)
  const returnYear = hasOrigin ? openedYear : year
  const returnMonth = hasOrigin ? openedMonth : month
  const back = () => {
    if (budgetId === null || status === 'not-found' || returnYear === null || returnMonth === null) router.replace('/budgets')
    else router.replace({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: String(budgetId), year: String(returnYear), month: String(returnMonth) } })
  }
  const represented = new Set(budget.data?.budget.categories.map((row) => row.category_key) ?? [])
  const tree = categories.data ? mapCategories(categories.data, t, i18n.resolvedLanguage ?? i18n.language ?? 'en') : []
  const leaves = availableLeafCategories(tree, represented)
  const refreshAndFind = async (categoryKey: number): Promise<boolean | null> => {
    const result = await budget.refetch()
    if (result.isError || !result.data) return null
    return result.data.budget.categories.some((row) => row.category_key === categoryKey)
  }
  const submit = async (value: BudgetAddCategoryWrite) => {
    if (budgetId === null || status !== 'ready' || submissionGate.current || mutation.isPending || failure === 'unknown' || failure === 'duplicate' || reconciliation !== null) return
    submissionGate.current = true
    setFailure(null)
    try {
      await mutation.mutateAsync({ budgetId, value })
      guard.release()
      await budget.refetch()
      back()
    } catch (error) {
      const kind = classifyAddBudgetCategoryFailure(error)
      setFailure(kind)
      if (kind !== 'unknown' && kind !== 'duplicate') { submissionGate.current = false; return }
      const present = await refreshAndFind(value.categoryKey)
      if (kind === 'duplicate') setReconciliation(present === true ? 'committed' : 'duplicate-unknown')
      else setReconciliation(present === null ? 'refresh-failed' : present ? 'committed' : 'absent')
    }
  }
  return <BudgetAddCategoryScreen status={status} categories={leaves} currency={budget.data?.budget.currencyCode ?? 'EUR'} year={year ?? new Date().getFullYear()} pending={mutation.isPending} failure={failure} reconciliation={reconciliation} onDirtyChange={guard.setDirty} onBack={() => void guard.leave(back)} onRefresh={async () => { await Promise.all([roots.refetch(), categories.refetch(), ...(year === null || month === null ? [] : [budget.refetch()])]) }} onSubmit={submit} onNewAttempt={() => { if (reconciliation !== 'absent') return; submissionGate.current = false; setFailure(null); setReconciliation(null) }} />
}
