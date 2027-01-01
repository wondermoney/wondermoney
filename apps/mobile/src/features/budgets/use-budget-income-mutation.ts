import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isUnsentWrite, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { budgetIncomeWriteSchema, createAddBudgetIncomeEndpoint, createBudgetIncomeEndpoint, type BudgetIncomeWrite } from './budgets-contract'
import { isBudgetWriteAffectedQueryForEpoch } from './query-keys'
import { classifyBudgetCategoryWriteFailure } from './use-budget-category-mutation'

export type BudgetIncomeFailure = 'demo' | 'read-only' | 'access' | 'not-found' | 'unknown' | 'invalid' | 'general'

/** `unknown`: the change may or may not have been made, so it is checked before trying again. */
export function classifyBudgetIncomeFailure(error: unknown): BudgetIncomeFailure {
  if (isUnsentWrite(error)) return 'general'
  const failure = classifyBudgetCategoryWriteFailure(error)
  // An income has no adjustment, so the API never answers these here.
  if (failure === 'adjustment-over-left' || failure === 'adjustment-left-unknown') return 'general'
  return failure === 'cancelled' || failure === 'network-ambiguous' || failure === 'invalid-response' ? 'unknown' : failure
}

/**
 * Adds an income (no `incomeId`), changes one, or removes it (no `income`). A change sends only
 * `changes`; `income` is all of it, for an older server.
 */
export type BudgetIncomeChange = Readonly<{ budgetId: number }> & (
  | Readonly<{ incomeId: null; income: BudgetIncomeWrite }>
  | Readonly<{ incomeId: number; income: BudgetIncomeWrite; changes: Partial<BudgetIncomeWrite> }>
  | Readonly<{ incomeId: number; income: null }>
)

export function useBudgetIncomeMutation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useBudgetIncomeMutation requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()

  const refresh = () => {
    void queryClient.invalidateQueries({
      predicate: (query) => isBudgetWriteAffectedQueryForEpoch(query.queryKey, runtime.epochId),
    })
  }
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (change: BudgetIncomeChange) => {
      if (change.income === null) {
        await runtime.apiClient.write(createBudgetIncomeEndpoint('DELETE', change.budgetId, change.incomeId), { commit: refresh })
        return
      }
      const income = budgetIncomeWriteSchema.parse(change.income)
      if (change.incomeId === null) {
        await keyedWrite(runtime.apiClient, createAddBudgetIncomeEndpoint(change.budgetId), { body: { incomes: [income] }, commit: refresh, lists: [['budgets', 'month', runtime.epochId, change.budgetId]] })
        return
      }
      const endpoint = createBudgetIncomeEndpoint('PATCH', change.budgetId, change.incomeId)
      try {
        await runtime.apiClient.write(endpoint, { body: change.changes, commit: refresh })
      } catch (error) {
        // An older server refuses a part of an income, having changed nothing.
        if (!(error instanceof ApiError) || error.code !== 'http' || error.status !== 400) throw error
        await runtime.apiClient.write(endpoint, { body: income, commit: refresh })
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      if (mayHaveBeenSaved(error)) refresh()
    },
  })
}
