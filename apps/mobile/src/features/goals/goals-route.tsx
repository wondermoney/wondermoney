import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { ApiError } from '@/lib/api/errors'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'

import { GoalContribution } from './goal-contribution'
import { GoalsScreen, type GoalsViewState } from './goals-screen'
import { mapGoals } from './goals-view-model'
import { useGoalMutations } from './use-goal-mutations'
import { useGoals } from './use-goals'
import { useLostGoal } from './use-create-goal'

export function GoalsRoute() {
  // Archived ones too: the page's filters show them without another request.
  const { roleConfirmed, readOnly } = useHouseholdMembers()
  const canWrite = roleConfirmed && !readOnly
  const query = useGoals(true)
  const goalMutation = useGoalMutations()
  const lost = useLostGoal()
  const { blocked } = lost
  const router = useRouter()
  const { signOut } = useProductRuntime()
  // Said until the next refresh or goal: the list was read, and may or may not show the one without an answer.
  const [checkFor, setCheckFor] = useState<typeof blocked>(null)
  const checkGoals = async () => {
    setCheckFor(blocked)
    // A list that can't be read keeps the block, and the page says that it could not be refreshed.
    await lost.checkList().catch(() => query.refetch())
  }
  useEffect(() => {
    if (blocked) void checkGoals()
    // Again whenever the list was read some other way: that read can have been asked for before the goal was sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, query.dataUpdatedAt])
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
      onRefresh={async () => { if (blocked) await checkGoals(); else { setCheckFor(null); await query.refetch() } }}
      onLogout={signOut}
      onViewGoal={(goalId) => router.push({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })}
      onCreateGoal={canWrite ? () => { if (blocked) return; setCheckFor(null); router.push('/goals/create') } : undefined}
      onViewDebtStrategy={() => router.push('/goals/debt-strategy')}
      createBlocked={blocked !== null}
      checkForLost={checkFor !== null}
      onRestoreGoal={canWrite ? (goalId) => { void goalMutation.mutateAsync({ kind: 'restore', goalId }) } : undefined}
      restorePending={goalMutation.isGoalPending}
    />
  )
}
