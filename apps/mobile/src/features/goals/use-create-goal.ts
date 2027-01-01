import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import type { z } from 'zod'

import { deviceTimeZone } from '@/lib/dates/transaction-date'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isBudgetQueryForEpoch } from '@/features/budgets/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { LostCreateArrivedError } from '@/lib/api/lost-create'
import { useLostCreate } from '@/lib/api/use-lost-create'

import { archivedGoalsEndpoint, createGoalEndpoint, goalCreateWriteSchema, type GoalCreateWrite, type goalsResponseSchema } from './goals-contract'
import { archivedGoalsKey, debtStrategyKey, goalCreateUnknownKey, goalsKey } from './query-keys'

type GoalsResponse = z.infer<typeof goalsResponseSchema>
export type GoalCreateFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'request' | 'cancelled' | 'unknown' | 'arrived' | 'general'

class GoalCreateBlockedError extends Error {
  constructor() {
    super('Goal creation is blocked after an unknown outcome until the goals have been read.')
    this.name = 'GoalCreateBlockedError'
  }
}

export function classifyGoalCreateFailure(error: unknown): GoalCreateFailure {
  if (error instanceof LostCreateArrivedError) return 'arrived'
  if (error instanceof GoalCreateBlockedError) return 'unknown'
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'validation' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled' || isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && (error.status ?? 0) >= 400 && (error.status ?? 0) < 500) return 'request'
  return 'general'
}

/** A goal whose create got no answer. The list with the archived ones is the one the Goals page shows. */
export function useLostGoal() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLostGoal requires an authenticated runtime')
  const queryClient = useQueryClient()
  const { apiClient, epochId } = runtime
  useEffect(() => {
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] === 'goal-create-unknown' && query.queryKey[1] !== epochId,
    })
  }, [queryClient, epochId])
  return useLostCreate<GoalCreateWrite, GoalsResponse>({
    blockedKey: goalCreateUnknownKey(epochId),
    listKey: archivedGoalsKey(epochId),
    read: async () => {
      const goals = await apiClient.read(archivedGoalsEndpoint)
      void queryClient.invalidateQueries({ queryKey: goalsKey(epochId), exact: true })
      return goals
    },
    nameOf: ({ name }) => name,
    entries: ({ goals }) => goals.map(({ goalKey, name }) => ({ id: goalKey, name })),
  })
}

export function useCreateGoal() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateGoal requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const inFlight = useRef(false)
  const lost = useLostGoal()

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: GoalCreateWrite) => {
      if (inFlight.current) throw new Error('Goal creation is already pending.')
      if (lost.isBlocked()) throw new GoalCreateBlockedError()
      const payload = Object.freeze(goalCreateWriteSchema.parse(input))
      inFlight.current = true
      try {
        await lost.beforeCreate()
        try {
          const created = await keyedWrite(runtime.apiClient, createGoalEndpoint, {
            lists: [goalsKey(runtime.epochId), archivedGoalsKey(runtime.epochId)],
            untilSeen: { epochId: runtime.epochId, lookFor: lost.lookFor(payload) },
            body: payload.type === 'debt_paydown' ? { ...payload, timezone: deviceTimeZone() } : payload,
            commit: () => {
              void queryClient.invalidateQueries({ queryKey: goalsKey(runtime.epochId), exact: true })
              // The Goals page lists from this one.
              void queryClient.invalidateQueries({ queryKey: archivedGoalsKey(runtime.epochId), exact: true })
              if (payload.type === 'debt_paydown') void queryClient.invalidateQueries({ queryKey: debtStrategyKey(runtime.epochId), exact: true })
              // One budget takes what goals need off its Left to plan.
              void queryClient.invalidateQueries({ predicate: ({ queryKey }) => isBudgetQueryForEpoch(queryKey, runtime.epochId) })
            },
          })
          lost.answered(created.goalId)
          return created
        } catch (error) {
          if (classifyGoalCreateFailure(error) === 'unknown') lost.block(payload)
          throw error
        }
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
  return { ...mutation, unknownGate: lost.blocked, getUnknown: lost.getBlocked, checkGoals: lost.checkList, createAnother: lost.createAnother }
}
