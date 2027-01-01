import { useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'

import { mapGoals } from '@/features/goals/goals-view-model'
import { useGoals } from '@/features/goals/use-goals'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { BudgetEditsProvider, useBudgetEdits } from './budget-edits'
import { BudgetMonthScreen, type BudgetMonthViewState } from './budget-month-screen'
import { BudgetMoveProvider } from './budget-move'
import { BudgetOverrunReview } from './budget-overrun-review'
import { type BudgetCategoryWrite, parseBudgetId, parseBudgetPeriodPart } from './budgets-contract'
import { adjacentBudgetPeriod, mapBudget, mapBudgetYear } from './budgets-view-model'
import { FirstBudgetPushOffer } from './first-budget-push-offer'
import { FirstBudgetReview } from './first-budget-review'
import { useBudgetCategoryDeleteMutation } from './use-budget-category-delete-mutation'
import { useBudgetCategoryMutation } from './use-budget-category-mutation'
import { useBudgetMonth } from './use-budget-month'
import { useBudgetSuggestions } from './use-budget-suggestions'
import { useBudgetYear } from './use-budget-year'

export function BudgetMonthRoute() {
  const params = useLocalSearchParams<{ budgetId?: string | string[]; year?: string | string[]; month?: string | string[] }>()
  const budgetId = parseBudgetId(params.budgetId)
  const year = parseBudgetPeriodPart(params.year)
  const month = parseBudgetPeriodPart(params.month)
  const query = useBudgetMonth(budgetId, year, month)
  // Web's month page sets the whole year under the month; the year is the same
  // read the year route makes (shared query key), so switching views reuses it.
  const yearQuery = useBudgetYear(budgetId, year)
  const goals = useGoals()
  const { roleKnown, readOnly, refetch: refetchRole } = useHouseholdMembers()
  const canWrite = roleKnown && !readOnly
  const suggestionsQuery = useBudgetSuggestions(budgetId, year, month)
  const categoryMutation = useBudgetCategoryMutation()
  const categoryDeleteMutation = useBudgetCategoryDeleteMutation()
  const router = useRouter()
  const { t } = useTranslation()
  const anyCategoryMutationPending = categoryMutation.isPending || categoryDeleteMutation.isPending
  const guard = useDiscardGuard({ busy: anyCategoryMutationPending })
  const reportEdit = useBudgetEdits(guard.setDirty)
  let state: BudgetMonthViewState
  if (query.isInvalidRoute) state = { status: 'invalid-route' }
  else if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data && year !== null && month !== null) {
    state = {
      status: query.isRefreshFailure ? 'refresh-error' : 'loaded',
      budget: mapBudget({ ...query.data.budget, rolloverComplete: query.data.rolloverComplete }, t, { year, month }),
      hasPrevious: query.data.hasPreviousMonth,
      hasNext: query.data.hasNextMonth,
      refreshing: query.isRefreshing,
    }
  } else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const navigate = (direction: -1 | 1) => {
    if (budgetId === null || year === null || month === null) return
    const next = adjacentBudgetPeriod(year, month, direction)
    router.replace({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: String(budgetId), year: String(next.year), month: String(next.month) } })
  }
  const yearBudget = yearQuery.data && year !== null ? mapBudgetYear({ ...yearQuery.data.budget, rolloverComplete: yearQuery.data.rolloverComplete }, t, year) : null
  const matchesMonth = suggestionsQuery.data?.targetMonth.year === year
    && suggestionsQuery.data?.targetMonth.month === month
    && suggestionsQuery.data?.currencyCode === query.data?.budget.currencyCode
  const suggestions = matchesMonth && suggestionsQuery.data
    ? new Map(suggestionsQuery.data.categories.map((suggestion) => [suggestion.categoryKey, suggestion]))
    : undefined
  const saveCategory = async (categoryId: number, value: BudgetCategoryWrite) => {
    if (budgetId === null || year === null || month === null) return
    await categoryMutation.mutateAsync({ budgetId, year, month, categoryId, value })
  }
  const completeBudget = (state.status === 'loaded' || state.status === 'refresh-error') && query.data?.completeness?.isComplete === true &&
    query.data.completeness.currencyCode === state.budget.currencyCode && query.data.budget.budgetKey === budgetId &&
    query.data.budget.year === year && query.data.budget.month === month ? state.budget : null
  const reviewBudget = state.status === 'loaded' ? completeBudget : null
  const screen = <BudgetMonthScreen
    state={state}
    pushOffer={(
      <FirstBudgetPushOffer budgetId={budgetId ?? undefined}>
        {canWrite && budgetId !== null && year !== null && month !== null && (state.status === 'loaded' || state.status === 'refresh-error') ? (
          <FirstBudgetReview
            budget={state.budget}
            suggestions={suggestions}
            onSave={async review => {
              await categoryMutation.mutateAsync({ budgetId, year, month, ...review })
            }}
            onRefresh={async () => {
              const result = await query.refetch()
              return result.data && !result.isError ? mapBudget(result.data.budget, t, { year, month }) : null
            }}
            onRetry={suggestionsQuery.isError || state.status === 'refresh-error' ? () => {
              void query.refetch()
              void suggestionsQuery.refetch()
            } : undefined}
          />
        ) : null}
      </FirstBudgetPushOffer>
    )}
    yearTotals={yearBudget?.totals ?? null}
    yearRolloverIncomplete={yearBudget?.rolloverIncomplete}
    completeness={query.data?.completeness}
    yearCompleteness={yearQuery.data?.completeness}
    goals={goals.data ? mapGoals(goals.data) : undefined}
    onOpenGoal={(goalId) => router.push({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })}
    onOpenGoals={() => router.push('/goals')}
    suggestions={suggestions}
    categoryPending={anyCategoryMutationPending}
    onSaveCategory={canWrite ? saveCategory : undefined}
    overrunReview={reviewBudget && !query.isRefreshing ? (
        <BudgetOverrunReview budget={reviewBudget} pending={anyCategoryMutationPending} suggestions={suggestions} onSave={saveCategory} />
      ) : null}
    onRemoveCategory={!canWrite ? undefined : async (categoryId, scope) => { if (budgetId === null || year === null || month === null) return; await categoryDeleteMutation.mutateAsync({ budgetId, categoryId, scope, year, month }) }}
    onBack={() => void guard.leave(() => { if (router.canGoBack()) router.back(); else router.replace('/budgets') })}
    onRetry={async () => { await Promise.all([query.refetch(), yearQuery.refetch(), goals.refetch(), refetchRole()]) }}
    onPrevious={() => void guard.leave(() => navigate(-1))}
    onNext={() => void guard.leave(() => navigate(1))}
    onAddCategory={!canWrite ? undefined : () => {
      if (budgetId === null || year === null || month === null) return
      router.push({ pathname: '/budgets/[budgetId]/categories/add', params: { budgetId: String(budgetId), year: String(year), month: String(month) } })
    }}
    onEdit={!canWrite ? undefined : () => { if (budgetId !== null) router.push({ pathname: '/budgets/[budgetId]/edit', params: { budgetId: String(budgetId) } }) }}
    onOpenIncome={!canWrite ? undefined : (incomeId) => {
      if (budgetId === null || year === null || month === null) return
      router.push({ pathname: '/budgets/[budgetId]/income', params: { budgetId: String(budgetId), year: String(year), month: String(month), ...(incomeId === null ? {} : { incomeId: String(incomeId) }) } })
    }}
    accountsReadOnly={!canWrite}
    onManageAccounts={() => { if (budgetId !== null) router.push({ pathname: '/budgets/[budgetId]/accounts', params: { budgetId: String(budgetId) } }) }}
    onViewYear={() => void guard.leave(() => { if (budgetId !== null && year !== null) router.replace({ pathname: '/budgets/[budgetId]/[year]', params: { budgetId: String(budgetId), year: String(year) } }) })}
  />
  // Always around the screen: a wrapper that comes and goes would remount it, and lose an open editor's amount.
  return (
    <BudgetMoveProvider
      key={`${budgetId}.${year}.${month}`}
      budget={completeBudget}
      offered={canWrite && reviewBudget !== null}
      pending={anyCategoryMutationPending || query.isRefreshing}
      onReadAgain={async () => {
        const { data, isError } = await query.refetch()
        return data && !isError ? mapBudget(data.budget, t, { year: data.budget.year, month: data.budget.month }) : null
      }}
      onMove={async move => {
        if (budgetId === null || year === null || month === null) return
        await categoryMutation.mutateAsync({ budgetId, year, month, move })
      }}
    >
      <BudgetEditsProvider value={reportEdit}>{screen}</BudgetEditsProvider>
    </BudgetMoveProvider>
  )
}
