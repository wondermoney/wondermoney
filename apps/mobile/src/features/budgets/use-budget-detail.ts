import { skipToken, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { DROP_WHEN_REFUSED } from '@/lib/query/query-client'

import { createBudgetDetailEndpoint, isValidBudgetId } from './budgets-contract'
import { budgetDetailKey } from './query-keys'
import { useBudgetQueryState } from './use-budget-query-state'

export function useBudgetDetail(budgetId: number | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useBudgetDetail requires an authenticated runtime')
  const valid = budgetId !== null && isValidBudgetId(budgetId)
  const query = useBudgetQueryState(useQuery({
    queryKey: budgetDetailKey(runtime.epochId, budgetId ?? 0),
    queryFn: valid ? () => runtime.apiClient.read(createBudgetDetailEndpoint(budgetId)) : skipToken,
    meta: DROP_WHEN_REFUSED,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
  return { ...query, isInvalidRoute: !valid }
}
