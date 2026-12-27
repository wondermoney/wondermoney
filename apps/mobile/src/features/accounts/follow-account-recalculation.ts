import type { ProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'

import { createAccountRecalculationOperationEndpoint, isTerminalOperationStatus } from './account-recalculation-contract'

export type FollowRecalculationOptions = Readonly<{
  pollIntervalMs?: number
  maxPollAttempts?: number
  wait?: (ms: number) => Promise<void>
}>

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Polls a rebuild of an account's balances to its end and answers how it ended, or null when it
 * is still going after the polling window: it then finishes on its own. A dropped connection or a
 * server error is read again; any other refusal is thrown.
 */
export async function followAccountRecalculation(
  apiClient: Pick<ProductRuntime['apiClient'], 'read'>,
  operationId: string,
  { pollIntervalMs = 2000, maxPollAttempts = 60, wait = defaultWait }: FollowRecalculationOptions = {},
) {
  const endpoint = createAccountRecalculationOperationEndpoint(operationId)
  for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
    const operation = await apiClient.read(endpoint).catch((error: unknown) => {
      if (error instanceof ApiError && (error.code === 'network' || (error.code === 'http' && (error.status ?? 0) >= 500))) return null
      throw error
    })
    if (operation && isTerminalOperationStatus(operation.status)) return operation
    if (attempt + 1 < maxPollAttempts) await wait(pollIntervalMs)
  }
  return null
}
