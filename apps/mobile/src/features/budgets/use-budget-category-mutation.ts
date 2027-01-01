import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { BudgetMoveRequest } from '@wondermoney/shared/budget-recurrence'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { budgetCategoryWriteSchema, createBudgetCategoryEndpoint, createBudgetMoveEndpoint, type BudgetCategoryWrite } from './budgets-contract'
import { budgetMonthKey, isBudgetWriteAffectedQueryForEpoch } from './query-keys'

export type BudgetCategoryWriteFailure = 'demo' | 'read-only' | 'access' | 'cancelled' | 'not-found' | 'network-ambiguous' | 'invalid-response' | 'invalid' | 'adjustment-over-left' | 'adjustment-left-unknown' | 'general'

export function classifyBudgetCategoryWriteFailure(error: unknown): BudgetCategoryWriteFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required' || error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'cancelled') return 'cancelled'
  if (isUnsentWrite(error)) return 'general'
  if (error.code === 'network') return 'network-ambiguous'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.serverCode === 'budget_adjustment_over_left') return 'adjustment-over-left'
  if (error.serverCode === 'budget_adjustment_left_unknown') return 'adjustment-left-unknown'
  if (error.code === 'invalid-response') return 'invalid-response'
  return 'general'
}

/** Turning rollover off would remove adjustments (409): ask, then send the same change with `removeAdjustments`. */
export const removesAdjustments = (error: unknown): boolean =>
  error instanceof ApiError && error.serverCode === 'budget_adjustment_removal_unconfirmed'

export type CategoryChange = { categoryId: number; value: BudgetCategoryWrite }
export type CategoryReview = { changes: CategoryChange[]; onSaved: (categoryId: number) => void }
type CategoryWrite = { budgetId: number; year: number; month: number } & (CategoryChange | CategoryReview | { move: BudgetMoveRequest })

export function useBudgetCategoryMutation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useBudgetCategoryMutation requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: CategoryWrite) => {
      const { budgetId, year, month } = input
      if ('move' in input) {
        try {
          await keyedWrite(runtime.apiClient, createBudgetMoveEndpoint(budgetId, year, month), { body: input.move, commit: () => undefined, lists: [budgetMonthKey(runtime.epochId, budgetId, year, month)] })
        } finally {
          // A stale request needs refreshed figures as much as a successful move. The answer never
          // waits for them: with the server down the refresh fails late or not at all.
          void queryClient.invalidateQueries({
            predicate: query => isBudgetWriteAffectedQueryForEpoch(query.queryKey, runtime.epochId),
          })
        }
        return
      }
      const changes = 'changes' in input ? input.changes : [input]
      // The API commits one category at a time. Stop on failure, keeping the confirmed
      // rows, and refresh the month, year and insights once even for a partial save.
      let committed = false
      try {
        for (const { categoryId, value } of changes) {
          await runtime.apiClient.write(createBudgetCategoryEndpoint(budgetId, year, month, categoryId), {
            body: budgetCategoryWriteSchema.parse(value),
            commit: () => {
              committed = true
              if ('onSaved' in input) input.onSaved(categoryId)
            },
          })
        }
      } finally {
        if (committed) {
          void queryClient.invalidateQueries({
            predicate: (query) => isBudgetWriteAffectedQueryForEpoch(query.queryKey, runtime.epochId),
          })
        }
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
