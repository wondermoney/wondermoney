import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { budgetCreateWriteSchema, createBudgetEndpoint, type BudgetCreateWrite } from './budgets-contract'
import { budgetInventoryKey, budgetsKey, isBudgetWriteAffectedQueryForEpoch } from './query-keys'

export type CreateBudgetFailure = 'unknown' | 'demo' | 'read-only' | 'access' | 'invalid' | 'general'

export const classifyCreateBudgetFailure = (error: unknown): CreateBudgetFailure => {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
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
  const keyedWrite = useKeyedWrite()
  const flight = useRef(false)
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: BudgetCreateWrite) => {
      if (flight.current) throw new Error('A budget creation is already pending.')
      flight.current = true
      try {
        const parsed = budgetCreateWriteSchema.parse(input)
        const frozen = Object.freeze({ ...parsed, incomes: Object.freeze(parsed.incomes.map((income) => Object.freeze({ ...income }))) })
        return await keyedWrite(runtime.apiClient, createBudgetEndpoint, {
          body: frozen,
          lists: [budgetInventoryKey(runtime.epochId), budgetsKey(runtime.epochId)],
          commit: () => { void queryClient.invalidateQueries({ predicate: (query) => isBudgetWriteAffectedQueryForEpoch(query.queryKey, runtime.epochId) }) },
        })
      } finally { flight.current = false }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
