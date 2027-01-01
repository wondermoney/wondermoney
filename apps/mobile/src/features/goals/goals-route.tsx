import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { ApiError } from '@/lib/api/errors'
import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'

import { GoalContribution } from './goal-contribution'
import { GoalsScreen, type GoalsViewState } from './goals-screen'
import { mapGoals } from './goals-view-model'
import { useGoalMutations } from './use-goal-mutations'
import { useGoals } from './use-goals'
import { useGoalCreateUnknownGate } from './use-create-goal'

export function GoalsRoute() {
  // Archived ones too: the page's filters show them without another request.
  const { roleKnown, readOnly, refetch: refetchRole } = useHouseholdMembers()
  const canWrite = roleKnown && !readOnly
  const query = useGoals(true)
  const goalMutation = useGoalMutations()
  const unknownGate = useGoalCreateUnknownGate()
  const router = useRouter()
  const { signOut } = useProductRuntime()
  const reviewedUnknown = useRef(false)
  useEffect(() => {
    if (!unknownGate || reviewedUnknown.current) return
    reviewedUnknown.current = true
    void query.refetch()
  }, [query, unknownGate])
  // The list shows what each goal holds, so reading it ends the lock after money was moved without an answer.
  const refresh = async () => {
    void refetchRole()
    const open = (query.data?.goals ?? []).map((goal) => goal.goalKey).filter((goalId) => goalMutation.isGoalUnknown(goalId))
    if (open.length === 0) { await query.refetch(); return }
    try {
      const { goals } = await query.readAnew()
      for (const goalId of open) if (goals.some((goal) => goal.goalKey === goalId)) goalMutation.clearGoalUnknown(goalId)
    } catch {
      // Not read: the page shows the failed refresh, and the goal stays locked.
    }
  }
  let state: GoalsViewState

  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    const data = { goals: mapGoals(query.data) }
    state = query.isRefreshFailure
      ? { status: 'refresh-error', data, refreshing: query.isRefreshing }
      : { status: 'loaded', data, refreshing: query.isRefreshing }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') {
    state = { status: 'invalid-response' }
  } else state = { status: 'error' }

  return (
    <GoalsScreen
      state={state}
      contribution={canWrite && state.status === 'loaded' && query.data?.goals.some(goal => goal.type === 'save_up' && goal.status === 'active')
        ? <GoalContribution goals={query} mutation={goalMutation} /> : null}
      onRefresh={refresh}
      onLogout={signOut}
      onViewGoal={(goalId) => router.push({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })}
      onCreateGoal={canWrite ? () => { if (!unknownGate) router.push('/goals/create') } : undefined}
      onViewDebtStrategy={() => router.push('/goals/debt-strategy')}
      createBlocked={unknownGate !== null}
      onRestoreGoal={canWrite ? (goalId) => { void goalMutation.mutateAsync({ kind: 'restore', goalId }) } : undefined}
      restorePending={goalMutation.isGoalPending}
    />
  )
}
