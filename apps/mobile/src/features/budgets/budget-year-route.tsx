import { useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'

import { useHouseholdMembers } from '@/features/household/use-household-members'

import { BudgetYearScreen, type BudgetYearViewState } from './budget-year-screen'
import { parseBudgetId, parseBudgetPeriodPart } from './budgets-contract'
import { budgetYearToDateMonth, budgetYearViewMonth, mapBudgetYear } from './budgets-view-model'
import { useBudgetDetail } from './use-budget-detail'
import { useBudgetYear, useBudgetYearToDate } from './use-budget-year'

export function BudgetYearRoute() {
  const params = useLocalSearchParams<{ budgetId?: string | string[]; year?: string | string[] }>()
  const budgetId = parseBudgetId(params.budgetId)
  const year = parseBudgetPeriodPart(params.year)
  // Past years compare through December, this year through the current budget month (the
  // budget's start day decides which, as on web); a year that has not started has no year to
  // date. The year response has no start day, so the budget's settings are read first: until
  // they arrive, and for a year that has not started, the month is null and its query idle.
  const detail = useBudgetDetail(budgetId)
  const full = useBudgetYear(budgetId, year)
  const { roleConfirmed, readOnly } = useHouseholdMembers()
  const canOpenAccounts = (roleConfirmed && !readOnly) || !!full.data?.budget.accounts.length
  const toDateMonth = year === null || !detail.data ? null : budgetYearToDateMonth(year, detail.data.budget.periodStartDay)
  const toDate = useBudgetYearToDate(budgetId, year, toDateMonth)
  const hasToDate = toDateMonth !== null
  const router = useRouter()
  const { t } = useTranslation()

  let state: BudgetYearViewState
  if (full.isInvalidRoute || detail.isInvalidRoute) state = { status: 'invalid-route' }
  else if (full.isAccessTransition || detail.isAccessTransition || (hasToDate && toDate.isAccessTransition)) state = { status: 'access-transition' }
  else if (full.isLoading || detail.isLoading) state = { status: 'loading' }
  else if (full.data && detail.data && year !== null) {
    state = {
      status: full.isRefreshFailure || detail.isRefreshFailure || (hasToDate && toDate.isRefreshFailure) ? 'refresh-error' : 'loaded',
      year: mapBudgetYear(full.data.budget, t, year),
      toDate: hasToDate && toDate.data ? mapBudgetYear(toDate.data.budget, t, year) : null,
      toDateStatus: hasToDate && !toDate.data ? (toDate.isLoading ? 'loading' : 'error') : undefined,
      refreshing: full.isRefreshing || detail.isRefreshing || (hasToDate && toDate.isRefreshing),
    }
  } else if (full.isNotFound || detail.isNotFound) state = { status: 'not-found' }
  else state = { status: 'error' }

  return <BudgetYearScreen
    state={state}
    startsWithTheYear={(detail.data?.budget.periodStartDay ?? 1) === 1}
    onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/budgets') }}
    onRetry={async () => { await Promise.all([full.refetch(), detail.refetch(), hasToDate ? toDate.refetch() : undefined]) }}
    onRetryToDate={async () => { if (hasToDate) await toDate.refetch() }}
    onManageAccounts={!canOpenAccounts ? undefined : () => { if (budgetId !== null) router.push({ pathname: '/budgets/[budgetId]/accounts', params: { budgetId: String(budgetId) } }) }}
    // Web's layout keeps the selected month (the current one) when switching back to Month. The
    // current one is the budget month, which the start day decides; the switch shows only once
    // the budget's settings have loaded.
    onViewMonth={() => {
      if (budgetId === null || year === null) return
      const month = budgetYearViewMonth(year, detail.data?.budget.periodStartDay)
      router.replace({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: String(budgetId), year: String(year), month: String(month) } })
    }}
  />
}
