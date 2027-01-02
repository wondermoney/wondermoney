import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { BudgetIncomeScreen, type BudgetIncomeViewState } from './budget-income-screen'
import { parseBudgetId, parseBudgetPeriodPart } from './budgets-contract'
import { mapBudget } from './budgets-view-model'
import { useBudgetIncomeMutation } from './use-budget-income-mutation'
import { useBudgetMonth } from './use-budget-month'

/** `year` and `month` are the budget month it was opened from; without `incomeId` it adds an income. */
export function BudgetIncomeRoute() {
  const params = useLocalSearchParams<{ budgetId?: string | string[]; year?: string; month?: string; incomeId?: string }>()
  const budgetId = parseBudgetId(params.budgetId)
  const year = parseBudgetPeriodPart(params.year)
  const month = parseBudgetPeriodPart(params.month)
  const adding = params.incomeId === undefined
  const incomeId = parseBudgetId(params.incomeId)
  const query = useBudgetMonth(budgetId, year, month)
  const mutation = useBudgetIncomeMutation()
  const { t } = useTranslation()
  const router = useRouter()
  const guard = useDiscardGuard({ busy: mutation.isPending })
  // `isPending` ends a moment after the write resolves; the form stays locked until it has closed.
  const [saved, setSaved] = useState(false)
  if (query.isAccessTransition) return null

  const budget = query.data ? mapBudget(query.data.budget, t) : null
  const income = budget?.incomes.find(({ id }) => id !== null && id === incomeId) ?? null
  const state: BudgetIncomeViewState = query.isInvalidRoute || query.isNotFound ? { status: 'not-found' }
    : budget && year !== null && month !== null ? (adding || income ? { status: 'ready', income, currency: budget.currencyCode, budgetMonth: year * 100 + month } : { status: 'not-found' })
    : query.isLoading ? { status: 'loading' }
    : { status: 'error' }
  const back = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/budgets')
  }

  const leaveSaved = () => {
    setSaved(true)
    guard.release()
    back()
  }

  return (
    <BudgetIncomeScreen
      state={state}
      pending={mutation.isPending || saved}
      onDirtyChange={guard.setDirty}
      onBack={() => void guard.leave(back)}
      onRetry={async () => { await query.refetch() }}
      isSaved={async ({ name }) => {
        const { data, error } = await query.refetch()
        if (error || !data) throw error ?? new Error('The budget could not be read.')
        return data.budget.incomes.some((saved) => saved.name.trim() === name.trim())
      }}
      onSave={async (value, changes = value) => {
        if (budgetId === null) return
        if (incomeId === null) await mutation.mutateAsync({ budgetId, incomeId, income: value })
        else if (Object.keys(changes).length > 0) await mutation.mutateAsync({ budgetId, incomeId, income: value, changes })
        leaveSaved()
      }}
      onDelete={async () => {
        if (budgetId === null || incomeId === null) return
        await mutation.mutateAsync({ budgetId, incomeId, income: null })
        leaveSaved()
      }}
    />
  )
}
