import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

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

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ amount, goalId, transactionId }: FundFromGoal) => keyedWrite(runtime.apiClient, createGoalFundTransactionEndpoint(goalId), {
      body: { ...goalReserveWriteSchema.parse({ amount }), transactionKey: transactionId },
      commit: () => refreshGoal(queryClient, epochId, goalId),
      lists: [goalActivityKey(epochId, goalId), goalDetailKey(epochId, goalId), goalsKey(epochId), archivedGoalsKey(epochId)],
    }),
    onError: (error, { goalId }) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // Refused too: the goal or the transaction isn't what the form showed.
      if (mayHaveBeenSaved(error) || (error instanceof ApiError && error.code === 'http')) refreshGoal(queryClient, epochId, goalId)
    },
  })
  return {
    ...mutation,
    /** Whether the goal's latest activity has such a payment now, still standing, read from the server. */
    isSaved: async ({ amount, goalId, transactionId }: FundFromGoal) => {
      const { activities } = await runtime.apiClient.read(createGoalActivityEndpoint(goalId, 0))
      const saved = activities.some((entry) => entry.type === 'spent_from_goal'
        && entry.transactionKey === transactionId && entry.amount === amount && entry.goalTransactionFundingKey !== null)
      if (saved) refreshGoal(queryClient, epochId, goalId)
      return saved
    },
  }
}
