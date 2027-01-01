import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createGoalLeftToPayEndpoint } from './goals-contract'
import { goalLeftToPayKey } from './query-keys'

/**
 * What goals can still pay toward a transaction, read each time the form opens. Servers up to v1.49.0
 * refuse the question: what is left is unknown then, and only a payment finds out.
 */
export function useGoalLeftToPay(transactionId: number, { enabled }: Readonly<{ enabled: boolean }>) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useGoalLeftToPay requires an authenticated runtime')
  return useQuery({
    queryKey: goalLeftToPayKey(runtime.epochId, transactionId),
    queryFn: async () => (await runtime.apiClient.read(createGoalLeftToPayEndpoint(transactionId))).amounts,
    enabled,
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}
