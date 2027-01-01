import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { LostCreateArrivedError } from '@/lib/api/lost-create'
import { useLostCreate } from '@/lib/api/use-lost-create'

import { type BudgetDraft, newBudgetCandidates } from './budget-create-model'
import { budgetCreateWriteSchema, budgetInventoryEndpoint, createBudgetEndpoint, type BudgetCreateWrite, type BudgetInventoryResponseDto } from './budgets-contract'
import { budgetCreateUnknownKey, budgetInventoryKey, budgetsKey, isBudgetWriteAffectedQueryForEpoch } from './query-keys'

export type CreateBudgetFailure = 'unknown' | 'demo' | 'read-only' | 'access' | 'invalid' | 'arrived' | 'general'

/** What was typed, and the budgets there were when it was sent. */
type LostBudget = Readonly<{ draft: BudgetDraft; before: readonly number[] }>

export const classifyCreateBudgetFailure = (error: unknown): CreateBudgetFailure => {
  if (error instanceof LostCreateArrivedError) return 'arrived'
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (isUnsentWrite(error)) return 'general'
  if (error.code === 'cancelled' || error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required' || error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  return 'general'
}

export function useCreateBudget() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateBudget requires an authenticated runtime')
  const queryClient = useQueryClient()
  const { apiClient, epochId } = runtime
  const keyedWrite = useKeyedWrite()
  const flight = useRef(false)
  useEffect(() => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'budget-create-unknown' && query.queryKey[1] !== epochId })
  }, [queryClient, epochId])
  // The form gives a budget no name: the server calls every new one the same, and the rest of what was sent isn't
  // in the list. So any budget that wasn't there counts as the one that got no answer.
  const lost = useLostCreate<LostBudget, BudgetInventoryResponseDto>({
    blockedKey: budgetCreateUnknownKey(epochId),
    listKey: budgetInventoryKey(epochId),
    read: () => apiClient.read(budgetInventoryEndpoint),
    entries: ({ budgets }) => budgets.map(({ budgetKey }) => ({ id: budgetKey, name: '' })),
    nameOf: () => '',
  })
  /** Reads the budgets after one got no answer: the ones that are new since. */
  const checkBudgets = async () => {
    const before = new Set(lost.getBlocked()?.payload.before)
    try {
      const inventory = await lost.checkList()
      // The Budgets page has a list of its own.
      void queryClient.invalidateQueries({ queryKey: budgetsKey(epochId) })
      return newBudgetCandidates(inventory, before)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      throw error
    }
  }
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ draft, payload }: Readonly<{ draft: BudgetDraft; payload: BudgetCreateWrite }>) => {
      if (flight.current) throw new Error('A budget creation is already pending.')
      if (lost.isBlocked()) throw new ApiError('network')
      flight.current = true
      try {
        const parsed = budgetCreateWriteSchema.parse(payload)
        const frozen = Object.freeze({ ...parsed, incomes: Object.freeze(parsed.incomes.map((income) => Object.freeze({ ...income }))) })
        await lost.beforeCreate()
        const before = (queryClient.getQueryData<BudgetInventoryResponseDto>(budgetInventoryKey(epochId))?.budgets ?? []).map(({ budgetKey }) => budgetKey)
        try {
          const created = await keyedWrite(apiClient, createBudgetEndpoint, {
            body: frozen,
            lists: [budgetInventoryKey(epochId), budgetsKey(epochId)],
            untilSeen: { epochId, lookFor: lost.lookFor({ before, draft }) },
            commit: () => { void queryClient.invalidateQueries({ predicate: (query) => isBudgetWriteAffectedQueryForEpoch(query.queryKey, epochId) }) },
          })
          lost.answered(created.budgetKey)
          return created
        } catch (error) {
          if (classifyCreateBudgetFailure(error) === 'unknown') lost.block({ before, draft })
          throw error
        }
      } finally { flight.current = false }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
  return { ...mutation, lostBudget: lost.blocked?.payload ?? null, checkBudgets, createAnother: lost.createAnother }
}
