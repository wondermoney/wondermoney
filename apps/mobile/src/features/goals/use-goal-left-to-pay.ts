import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createGoalLeftToPayEndpoint } from './goals-contract'
import { goalLeftToPayKey } from './query-keys'

/** How long the form waits for it before going on without. */
export const LEFT_TO_PAY_TIMEOUT_MS = 5_000

/** Rejects when it takes too long, whatever the request is waiting on. */
function inTime<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('What is left to pay took too long')), LEFT_TO_PAY_TIMEOUT_MS)
  })
  return Promise.race([request, tooLate]).finally(() => clearTimeout(timer))
}

/**
 * What goals can still pay toward a transaction, read each time the form opens. Unknown when the
 * answer takes too long, or from a server up to v1.49.0: only a payment finds out then.
 */
export function useGoalLeftToPay(transactionId: number, { enabled }: Readonly<{ enabled: boolean }>) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useGoalLeftToPay requires an authenticated runtime')
  return useQuery({
    queryKey: goalLeftToPayKey(runtime.epochId, transactionId),
    queryFn: () => inTime(runtime.apiClient.read(createGoalLeftToPayEndpoint(transactionId))),
    enabled,
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}
