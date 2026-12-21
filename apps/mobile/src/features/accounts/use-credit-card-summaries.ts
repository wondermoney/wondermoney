import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useInsightQuery } from '@/features/account-insights/use-insight-query'

import { createCreditCardSummariesEndpoint } from './accounts-contract'
import { creditCardSummariesKey } from './query-keys'

/**
 * Every card the viewer sees, each with its open statement, for Home's Credit cards section, in
 * one request. `member` (a key or `shared`) narrows it to the cards that member holds a part of.
 * Disabled while the accounts list has no card, so most homes cost no request for it.
 */
export function useCreditCardSummaries(member: string | undefined, enabled: boolean) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Credit card summaries require an authenticated runtime')
  return useInsightQuery(createCreditCardSummariesEndpoint(member), creditCardSummariesKey(runtime.epochId, member), enabled)
}
