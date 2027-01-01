import { skipToken, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createBudgetForecastEndpoint, type BudgetForecastMonths } from './budget-forecast-contract'
import { isValidBudgetId } from './budgets-contract'
import { budgetForecastKey } from './query-keys'
import { useBudgetQueryState } from './use-budget-query-state'

/**
 * The budget's next months, starting at the current one whichever year is open (as on web). While
 * another number of months loads, the last ones stay as placeholder data, so the page keeps its place.
 */
export function useBudgetForecast(budgetId: number | null, months: BudgetForecastMonths) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useBudgetForecast requires an authenticated runtime')
  const valid = budgetId !== null && isValidBudgetId(budgetId)
  const query = useBudgetQueryState(useQuery({
    queryKey: budgetForecastKey(runtime.epochId, budgetId ?? 0, months),
    queryFn: valid ? () => runtime.apiClient.read(createBudgetForecastEndpoint(budgetId, months)) : skipToken,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[2] === runtime.epochId && previousQuery.queryKey[3] === budgetId ? previous : undefined),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
  return { ...query, isInvalidRoute: !valid }
}
