import { useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { effectiveMemberFilter, memberKeysParam, type MemberFilter } from '@/features/household/member-attribution'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { mapGoals } from '@/features/goals/goals-view-model'
import { useGoals } from '@/features/goals/use-goals'
import { ApiError } from '@/lib/api/errors'

import { BudgetsScreen, type BudgetsViewState } from './budgets-screen'
import { mapBudgets } from './budgets-view-model'
import { FirstBudgetPushOffer } from './first-budget-push-offer'
import { RecurringReviewLink } from './recurring-review-link'
import { useBudgets } from './use-budgets'

export function BudgetsRoute() {
  // The member filter (households of more than one) narrows what each budget counts, never which
  // budgets are listed: the API keeps a personal budget its owner's whoever they filter by (#89).
  const members = useHouseholdMembers()
  const { access } = useHouseholdWriteAccess()
  const [memberChoice, setMemberChoice] = useState<MemberFilter>(null)
  const memberFilter = effectiveMemberFilter(memberChoice, members)
  const query = useBudgets(memberKeysParam(memberFilter))
  const goals = useGoals()
  const router = useRouter()
  const { t } = useTranslation()
  let state: BudgetsViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    state = {
      status: query.isRefreshFailure ? 'refresh-error' : 'loaded',
      budgets: mapBudgets(query.data, t),
      refreshing: query.isRefreshing,
    }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const canWrite = access === 'allowed'
  return <BudgetsScreen state={state} reviewLink={state.status === 'loaded' && memberFilter === null && !query.isPlaceholderData ? <RecurringReviewLink /> : null} pushOffer={<FirstBudgetPushOffer />} memberFilter={members.multiMember ? { model: members, value: memberFilter, onChange: setMemberChoice } : undefined} onBack={() => router.replace('/more')} onCreateBudget={canWrite ? () => router.push('/budgets/create') : undefined} onRefresh={async () => { await Promise.all([query.refetch(), goals.refetch(), members.refetch()]) }} goals={goals.data ? mapGoals(goals.data) : undefined} onOpenGoal={(goalId) => router.push({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })} onOpenGoals={() => router.push('/goals')} onEditBudget={canWrite ? (budgetId) => router.push({ pathname: '/budgets/[budgetId]/edit', params: { budgetId: String(budgetId) } }) : undefined} onOpenBudget={(budgetId, year, month) => router.push({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: String(budgetId), year: String(year), month: String(month) } })} />
}
