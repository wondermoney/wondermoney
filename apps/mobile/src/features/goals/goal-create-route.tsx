import { useQueryClient } from '@tanstack/react-query'
import { usePreventRemove, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useAccounts } from '@/features/accounts/use-accounts'

import { GoalCreateScreen } from './goal-create-screen'
import { createGoalDetailEndpoint, goalCreateFitsCurrency, goalsEndpoint, type GoalCreateWrite } from './goals-contract'
import { goalDetailKey, goalsKey } from './query-keys'
import { classifyGoalCreateFailure, useCreateGoal, type GoalCreateFailure } from './use-create-goal'

export function GoalCreateRoute() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('GoalCreateRoute requires an authenticated runtime')
  const mutation = useCreateGoal()
  const accounts = useAccounts()
  const queryClient = useQueryClient()
  const router = useRouter()
  const submissionGate = useRef(false)
  const [navigationLocked, setNavigationLocked] = useState(false)
  const [navigationUnlocked, setNavigationUnlocked] = useState(false)
  const detailFlight = useRef(false)
  const didNavigate = useRef(false)
  const unknownRefreshAttempted = useRef(false)
  const [failure, setFailure] = useState<GoalCreateFailure | null>(null)
  const [refreshingGoals, setRefreshingGoals] = useState(false)
  const [goalsRefreshFailed, setGoalsRefreshFailed] = useState(false)
  const [confirmedGoalId, setConfirmedGoalId] = useState<number | null>(null)
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'unavailable'>('idle')

  const disablePrevention = usePreventRemove((navigationLocked || mutation.isPending) && !navigationUnlocked)
  const unlockNavigation = () => { setNavigationUnlocked(true); disablePrevention() }

  const refreshGoals = async () => {
    if (refreshingGoals) return
    setRefreshingGoals(true)
    setGoalsRefreshFailed(false)
    try {
      await queryClient.invalidateQueries({ queryKey: goalsKey(runtime.epochId), exact: true, refetchType: 'all' })
      await queryClient.fetchQuery({
        queryKey: goalsKey(runtime.epochId),
        queryFn: () => runtime.apiClient.read(goalsEndpoint),
        staleTime: 0,
      })
    } catch {
      setGoalsRefreshFailed(true)
    } finally {
      setRefreshingGoals(false)
    }
  }

  useEffect(() => {
    if (!mutation.unknownGate || unknownRefreshAttempted.current) return
    unknownRefreshAttempted.current = true
    void refreshGoals()
  })

  const loadCreatedDetail = async (goalId: number) => {
    if (detailFlight.current || didNavigate.current) return
    detailFlight.current = true
    setNavigationLocked(true)
    setDetailState('loading')
    try {
      await queryClient.fetchQuery({
        queryKey: goalDetailKey(runtime.epochId, goalId),
        queryFn: () => runtime.apiClient.read(createGoalDetailEndpoint(goalId)),
        staleTime: 0,
      })
      if (didNavigate.current) return
      didNavigate.current = true
      unlockNavigation()
      router.replace({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })
    } catch {
      setNavigationLocked(false)
      setDetailState('unavailable')
    } finally {
      detailFlight.current = false
    }
  }

  const submit = async (payload: GoalCreateWrite) => {
    if (submissionGate.current || mutation.isPending || mutation.unknownGate) return
    submissionGate.current = true
    setNavigationLocked(true)
    setFailure(null)
    // Its decimals have to be right before anything is sent, so it is asked for again if it never arrived.
    const currency = accounts.data?.currencyCode ?? (await accounts.refetch()).data?.currencyCode
    if (currency === undefined || !goalCreateFitsCurrency(payload, currency)) {
      setNavigationLocked(false)
      submissionGate.current = false
      setFailure(currency === undefined ? 'general' : null)
      return
    }
    try {
      const created = await mutation.mutateAsync(payload)
      setConfirmedGoalId(created.goalId)
      await loadCreatedDetail(created.goalId)
    } catch (error) {
      setNavigationLocked(false)
      const kind = classifyGoalCreateFailure(error)
      setFailure(kind)
      if (kind !== 'unknown') submissionGate.current = false
      else await refreshGoals()
    }
  }

  const returnToGoals = () => {
    unlockNavigation()
    router.replace('/goals')
  }

  return <GoalCreateScreen
    currencyCode={accounts.data?.currencyCode}
    pending={mutation.isPending || navigationLocked || detailState === 'loading'}
    failure={failure}
    unknownPayload={mutation.unknownGate?.payload ?? null}
    refreshingGoals={refreshingGoals}
    goalsRefreshFailed={goalsRefreshFailed}
    confirmedGoalId={confirmedGoalId}
    detailState={detailState}
    onBack={returnToGoals}
    onSubmit={submit}
    onRefreshGoals={refreshGoals}
    onRetryDetails={async () => { if (confirmedGoalId !== null) await loadCreatedDetail(confirmedGoalId) }}
  />
}
