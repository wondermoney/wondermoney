import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useAccounts } from '@/features/accounts/use-accounts'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { GoalCreateScreen } from './goal-create-screen'
import { createGoalDetailEndpoint, goalCreateFitsCurrency, type GoalCreateWrite } from './goals-contract'
import { goalDetailKey } from './query-keys'
import { classifyGoalCreateFailure, useCreateGoal, type GoalCreateFailure } from './use-create-goal'

export function GoalCreateRoute() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('GoalCreateRoute requires an authenticated runtime')
  const mutation = useCreateGoal()
  const accounts = useAccounts()
  const queryClient = useQueryClient()
  const router = useRouter()
  const submissionGate = useRef(false)
  const [navigationLocked, setNavigationLocked] = useState(false)
  const detailFlight = useRef(false)
  const didNavigate = useRef(false)
  const unknownRefreshAttempted = useRef(false)
  const [failure, setFailure] = useState<GoalCreateFailure | null>(null)
  // What may have been created stays on the page until the person goes on to another.
  const [lost, setLost] = useState(mutation.unknownGate?.payload ?? null)
  const [refreshingGoals, setRefreshingGoals] = useState(false)
  const [goalsRefreshFailed, setGoalsRefreshFailed] = useState(false)
  const [goalsRead, setGoalsRead] = useState(false)
  const [confirmedGoalId, setConfirmedGoalId] = useState<number | null>(null)
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'unavailable'>('idle')

  const guard = useDiscardGuard({ busy: navigationLocked || mutation.isPending })

  const refreshGoals = async () => {
    if (refreshingGoals) return
    setRefreshingGoals(true)
    setGoalsRefreshFailed(false)
    setGoalsRead(false)
    try {
      await mutation.checkGoals()
      setGoalsRead(true)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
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
      guard.release()
      router.replace({ pathname: '/goals/[goalId]', params: { goalId: String(goalId) } })
    } catch {
      setNavigationLocked(false)
      setDetailState('unavailable')
    } finally {
      detailFlight.current = false
    }
  }

  const submit = async (payload: GoalCreateWrite) => {
    if (submissionGate.current || mutation.isPending || lost) return
    if (mutation.unknownGate) {
      // Only known since this form was opened. The form keeps what was typed for this one.
      setLost(mutation.unknownGate.payload)
      await refreshGoals()
      return
    }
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
      else {
        unknownRefreshAttempted.current = true
        setLost(payload)
        await refreshGoals()
      }
    }
  }

  const createAnother = () => {
    mutation.createAnother()
    submissionGate.current = false
    setLost(null)
    setFailure(null)
  }

  return <GoalCreateScreen
    currencyCode={accounts.data?.currencyCode}
    pending={mutation.isPending || navigationLocked || detailState === 'loading'}
    failure={failure}
    unknownPayload={lost}
    refreshingGoals={refreshingGoals}
    goalsRefreshFailed={goalsRefreshFailed}
    confirmedGoalId={confirmedGoalId}
    detailState={detailState}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/goals'))}
    onSubmit={submit}
    onRefreshGoals={refreshGoals}
    onCreateAnother={goalsRead ? createAnother : undefined}
    onRetryDetails={async () => { if (confirmedGoalId !== null) await loadCreatedDetail(confirmedGoalId) }}
  />
}
