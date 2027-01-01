import { type InfiniteData, type QueryClient, type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'

import { deviceTimeZone } from '@/lib/dates/transaction-date'
import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isBudgetQueryForEpoch } from '@/features/budgets/query-keys'
import { ApiError, isUnsentWrite, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { useConfirmedFeature } from '@/lib/server/use-instance'

import {
  createGoalAccountLinkEndpoint,
  createGoalAccountUnlinkEndpoint,
  createGoalArchiveEndpoint,
  createGoalAssignEndpoint,
  createGoalMetadataEndpoint,
  createGoalMoveOutEndpoint,
  createGoalRestoreEndpoint,
  createGoalUndoFundingEndpoint,
  goalMetadataWriteSchema,
  goalReserveWriteSchema,
  type GoalActivityDto,
  type GoalActivityResponseDto,
  type GoalMetadataWrite,
  type GoalsResponseDto,
} from './goals-contract'
import { archivedGoalsKey, debtStrategyKey, goalActivityKey, goalDetailKey, goalsKey } from './query-keys'

export type GoalWriteFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'not-found' | 'cancelled' | 'unsent' | 'network-ambiguous' | 'invalid-response' | 'refused' | 'general'

export function classifyGoalWriteFailure(error: unknown): GoalWriteFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'cancelled') return 'cancelled'
  if (isUnsentWrite(error)) return 'unsent'
  if (error.code === 'network') return 'network-ambiguous'
  if (error.code === 'invalid-response') return 'invalid-response'
  return mayHaveBeenSaved(error) ? 'general' : 'refused'
}

const shownActivities = (queryClient: QueryClient, epochId: number, goalId: number): GoalActivityDto[] | undefined => (
  queryClient.getQueryData<InfiniteData<GoalActivityResponseDto>>(goalActivityKey(epochId, goalId))?.pages?.flatMap(({ activities }) => activities)
)

const listedAmount = (queryClient: QueryClient, epochId: number, goalId: number): number | undefined => (
  queryClient.getQueryData<GoalsResponseDto>(archivedGoalsKey(epochId))?.goals?.find(({ goalKey }) => goalKey === goalId)?.summary.availableAmount
)

/**
 * Notes what is shown of the goal before money is moved. What it returns says whether the money shows
 * since.
 *
 * - The goal's page shows its activity: a new entry of this kind and amount. The API sends the newest
 *   first, a page at a time, so an entry older than the last one loaded now may only have been loaded
 *   later: that one doesn't count.
 * - The Goals page shows no activity, but reads what each goal holds just before it assigns: that has
 *   changed by this amount. An older list doesn't count, as it may lack changes from before.
 */
function lookForMoney(queryClient: QueryClient, epochId: number, { amount, goalId, kind }: { amount: number; goalId: number; kind: 'assign' | 'move-out' }): () => boolean {
  const readAt = (queryKey: QueryKey) => queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0
  const before = shownActivities(queryClient, epochId, goalId)
  const known = new Set(before?.map(({ goalActivityKey: id }) => id))
  const oldest = Math.min(...(before ?? []).map(({ occurredAt }) => Date.parse(occurredAt)))
  const type = kind === 'assign' ? 'assigned' : 'moved_out'
  const isInActivity = () => before !== undefined && (shownActivities(queryClient, epochId, goalId)?.some((entry) => (
    entry.type === type && entry.amount === amount && !known.has(entry.goalActivityKey)
      && (before.length === 0 || Date.parse(entry.occurredAt) > oldest)
  )) ?? false)

  const held = !before || readAt(archivedGoalsKey(epochId)) > readAt(goalActivityKey(epochId, goalId))
    ? listedAmount(queryClient, epochId, goalId)
    : undefined
  const change = kind === 'assign' ? amount : -amount
  const isInList = () => {
    const now = listedAmount(queryClient, epochId, goalId)
    // Amounts have up to four decimals, which a sum of two numbers only comes close to.
    return held !== undefined && now !== undefined && Math.abs(now - held - change) < 0.00005
  }
  return () => isInActivity() || isInList()
}

/** Reads again what a change to this goal shows in. */
export function refreshGoal(queryClient: QueryClient, epochId: number, goalId: number) {
  void Promise.all([
    queryClient.invalidateQueries({ queryKey: goalsKey(epochId), exact: true }),
    queryClient.invalidateQueries({ queryKey: archivedGoalsKey(epochId), exact: true }),
    queryClient.invalidateQueries({ queryKey: goalDetailKey(epochId, goalId), exact: true }),
    queryClient.invalidateQueries({ queryKey: goalActivityKey(epochId, goalId), exact: true }),
    queryClient.invalidateQueries({ queryKey: debtStrategyKey(epochId), exact: true }),
    // One budget takes what goals need off its Left to plan.
    queryClient.invalidateQueries({ predicate: ({ queryKey }) => isBudgetQueryForEpoch(queryKey, epochId) }),
  ])
}

type GoalMutation =
  | { kind: 'metadata'; goalId: number; value: GoalMetadataWrite }
  | { kind: 'link'; goalId: number; accountId: number }
  | { kind: 'unlink'; goalId: number; accountId: number }
  | { kind: 'assign' | 'move-out'; goalId: number; amount: number; currency?: string; note?: string }
  | { kind: 'undo-funding'; goalId: number; fundingId: number }
  | { kind: 'archive' | 'restore'; goalId: number }

export function useGoalMutations() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useGoalMutations requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const takesCurrency = useConfirmedFeature((features) => features.goalAmountCurrency)
  const takesNote = useConfirmedFeature((features) => features.goalMoneyNotes)
  const goalLocks = useRef(new Map<number, symbol>())
  const unknownGoals = useRef(new Set<number>())
  const [, setLockVersion] = useState(0)
  const isGoalPending = useCallback((goalId: number) => goalLocks.current.has(goalId), [])
  const isGoalUnknown = useCallback((goalId: number) => unknownGoals.current.has(goalId), [])
  const isGoalWriteBlocked = useCallback((goalId: number) => goalLocks.current.has(goalId) || unknownGoals.current.has(goalId), [])
  const clearGoalUnknown = useCallback((goalId: number) => {
    if (!unknownGoals.current.delete(goalId)) return
    setLockVersion((version) => version + 1)
  }, [])

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (mutation: GoalMutation) => {
      if (isGoalWriteBlocked(mutation.goalId)) throw new Error('Writes for this goal are currently blocked.')
      const lock = Symbol(`goal-${mutation.goalId}`)
      goalLocks.current.set(mutation.goalId, lock)
      setLockVersion((version) => version + 1)
      const commit = () => refreshGoal(queryClient, runtime.epochId, mutation.goalId)
      try {
        if (mutation.kind === 'metadata') {
          const body = goalMetadataWriteSchema.parse(mutation.value)
          return await runtime.apiClient.write(createGoalMetadataEndpoint(mutation.goalId), { body: body.currentBalance === undefined ? body : { ...body, timezone: deviceTimeZone() }, commit })
        }
        if (mutation.kind === 'link') {
          return await runtime.apiClient.write(createGoalAccountLinkEndpoint(mutation.goalId, mutation.accountId), {
            body: { accountKey: mutation.accountId },
            commit,
          })
        }
        if (mutation.kind === 'unlink') {
          return await runtime.apiClient.write(createGoalAccountUnlinkEndpoint(mutation.goalId, mutation.accountId), { commit })
        }
        if (mutation.kind === 'undo-funding') {
          return await runtime.apiClient.write(createGoalUndoFundingEndpoint(mutation.goalId, mutation.fundingId), { commit })
        }
        if (mutation.kind === 'archive') {
          return await runtime.apiClient.write(createGoalArchiveEndpoint(mutation.goalId), { commit })
        }
        if (mutation.kind === 'restore') {
          return await runtime.apiClient.write(createGoalRestoreEndpoint(mutation.goalId), { commit })
        }
        // TS does not retain this narrowing to the last remaining union member across the
        // preceding early-return branches once `mutation` is also captured by `commit` above.
        const reserveMutation = mutation as { kind: 'assign' | 'move-out'; goalId: number; amount: number; currency?: string; note?: string }
        const body = goalReserveWriteSchema.parse({
          amount: reserveMutation.amount,
          ...(takesCurrency && reserveMutation.currency ? { currency: reserveMutation.currency } : {}),
          ...(reserveMutation.note ? { note: reserveMutation.note } : {}),
        })
        const endpoint = reserveMutation.kind === 'assign' ? createGoalAssignEndpoint(reserveMutation.goalId) : createGoalMoveOutEndpoint(reserveMutation.goalId)
        return await keyedWrite(runtime.apiClient, endpoint, {
          body,
          commit,
          untilSeen: { epochId: runtime.epochId, lookFor: () => lookForMoney(queryClient, runtime.epochId, { ...reserveMutation, amount: body.amount }) },
          lists: [goalActivityKey(runtime.epochId, reserveMutation.goalId), goalDetailKey(runtime.epochId, reserveMutation.goalId), goalsKey(runtime.epochId), archivedGoalsKey(runtime.epochId)],
        })
      } catch (error) {
        const reserveWrite = mutation.kind === 'assign' || mutation.kind === 'move-out'
        // Money can be counted twice, so any answer that leaves it open locks the goal until it is read again.
        const mustRead = reserveWrite ? mayHaveBeenSaved(error) : error instanceof ApiError && error.code === 'network' && !isUnsentWrite(error)
        if (mustRead) {
          unknownGoals.current.add(mutation.goalId)
          setLockVersion((version) => version + 1)
        }
        // Refused, it was most likely undone already: the activity says so.
        if (mutation.kind === 'undo-funding') commit()
        throw error
      } finally {
        if (goalLocks.current.get(mutation.goalId) === lock) {
          goalLocks.current.delete(mutation.goalId)
          setLockVersion((version) => version + 1)
        }
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })

  return { ...mutation, clearGoalUnknown, isGoalPending, isGoalUnknown, isGoalWriteBlocked, takesNote }
}
