import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { ApiError } from '@/lib/api/errors'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useRef, useState } from 'react'

import { GoalContribution } from './goal-contribution'
import { GoalsScreen, type GoalsViewState } from './goals-screen'
import { mapGoals } from './goals-view-model'
import { useGoalMutations } from './use-goal-mutations'
import { useGoals } from './use-goals'
import { useLostGoal } from './use-create-goal'

export function GoalsRoute() {
  // Archived ones too: the page's filters show them without another request.
  const { roleKnown, readOnly, refetch: refetchRole } = useHouseholdMembers()
  const canWrite = roleKnown && !readOnly
  const query = useGoals(true)
  const goalMutation = useGoalMutations()
  const lost = useLostGoal()
  const { needsReview } = lost
  const router = useRouter()
  const { signOut } = useProductRuntime()
  // Said until the next refresh or goal: the list was read, and may or may not show the one without an answer.
  const [checkFor, setCheckFor] = useState(false)
  const isShown = useRef(false)
  // Reading the list ends what waits for it: the lock on "Create goal" after one without an answer, which the
  // form then shows again, and the lock on a goal whose money was moved without one, as the list shows what
  // each goal holds.
  const refresh = async () => {
    void refetchRole()
    const open = (query.data?.goals ?? []).map((goal) => goal.goalKey).filter((goalId) => goalMutation.isGoalUnknown(goalId))
    setCheckFor(needsReview)
    if (!needsReview && open.length === 0) { await query.refetch(); return }
    try {
      const { goals } = await (needsReview ? lost.reviewList(() => isShown.current) : query.readAnew())
      for (const goalId of open) if (goals.some((goal) => goal.goalKey === goalId)) goalMutation.clearGoalUnknown(goalId)
    } catch {
      // Not read: the page shows the failed refresh, and nothing is unlocked.
    }
  }
  useFocusEffect(useCallback(() => {
    isShown.current = true
    if (needsReview) void refresh()
    return () => { isShown.current = false }
    // Again whenever the list was read some other way: that read can have been asked for before the goal was sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsReview, query.dataUpdatedAt]))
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
      onCreateGoal={canWrite ? () => { if (needsReview) return; setCheckFor(false); router.push('/goals/create') } : undefined}
      onViewDebtStrategy={() => router.push('/goals/debt-strategy')}
      createBlocked={needsReview}
      checkForLost={checkFor}
      onRestoreGoal={canWrite ? (goalId) => { void goalMutation.mutateAsync({ kind: 'restore', goalId }) } : undefined}
      restorePending={goalMutation.isGoalPending}
    />
  )
}
