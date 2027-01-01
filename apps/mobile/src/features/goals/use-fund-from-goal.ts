import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { lostSaveOf, useKeyedWrite } from '@/lib/api/keyed-write'

import { createGoalActivityEndpoint, createGoalFundTransactionEndpoint, goalReserveWriteSchema } from './goals-contract'
import { archivedGoalsKey, goalActivityKey, goalDetailKey, goalsKey } from './query-keys'
import { refreshGoal } from './use-goal-mutations'

export type FundFromGoal = Readonly<{ goalId: number; transactionId: number; amount: number }>

/** Pays for a transaction from a goal. */
export function useFundFromGoal() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useFundFromGoal requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const { epochId } = runtime
  /** By goal: the activity there before a payment was sent, kept until that payment is accounted for. */
  const before = useRef(new Map<number, ReadonlySet<number>>())
  const readActivities = async (goalId: number) => (await runtime.apiClient.read(createGoalActivityEndpoint(goalId, 0))).activities

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ amount, goalId, transactionId }: FundFromGoal) => {
      if (!before.current.has(goalId)) {
        // Only for telling this payment from an earlier one like it, so it holds no payment back.
        const activities = await readActivities(goalId).catch(() => null)
        if (activities) before.current.set(goalId, new Set(activities.map((entry) => entry.goalActivityKey)))
      }
      return keyedWrite(runtime.apiClient, createGoalFundTransactionEndpoint(goalId), {
        body: { ...goalReserveWriteSchema.parse({ amount }), transactionKey: transactionId },
        commit: () => refreshGoal(queryClient, epochId, goalId),
        lists: [goalActivityKey(epochId, goalId), goalDetailKey(epochId, goalId), goalsKey(epochId), archivedGoalsKey(epochId)],
      })
    },
    onError: (error, { goalId }) => {
      // The earlier payment did arrive, so the next one is a second.
      if (lostSaveOf(error)?.hasArrived) before.current.delete(goalId)
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // Refused too: the goal or the transaction isn't what the form showed.
      if (mayHaveBeenSaved(error) || (error instanceof ApiError && error.code === 'http')) refreshGoal(queryClient, epochId, goalId)
    },
  })
  return {
    ...mutation,
    /**
     * Whether the goal's latest activity has such a payment now, still standing, that wasn't there
     * before, read from the server. Not knowing what was there is no: sent again, it has the same key.
     */
    isSaved: async ({ amount, goalId, transactionId }: FundFromGoal) => {
      const activities = await readActivities(goalId)
      const known = before.current.get(goalId)
      const saved = known !== undefined && activities.some((entry) => entry.type === 'spent_from_goal' && !known.has(entry.goalActivityKey)
        && entry.transactionKey === transactionId && entry.amount === amount && entry.goalTransactionFundingKey !== null)
      if (saved) {
        before.current.delete(goalId)
        refreshGoal(queryClient, epochId, goalId)
      }
      return saved
    },
  }
}
