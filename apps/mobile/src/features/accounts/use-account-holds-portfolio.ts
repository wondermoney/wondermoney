import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { portfoliosEndpoint } from '@/features/portfolios/portfolios-contract'
import { portfoliosKey } from '@/features/portfolios/query-keys'

/**
 * Whether an investment portfolio is linked to the account (web's account page asks the same of
 * the portfolio list): such an account has started, so it is not offered its first transactions.
 * Asked only while `enabled`; null until the answer is known, and false when the list cannot be
 * read, so the offer is not held back by a failed read. It shares the Portfolios tab's cached list.
 */
export function useAccountHoldsPortfolio(accountId: number | null, enabled: boolean): boolean | null {
  const { runtime } = useProductRuntime()
  const portfolios = useQuery({
    queryKey: portfoliosKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('useAccountHoldsPortfolio requires an authenticated runtime')
      return runtime.apiClient.read(portfoliosEndpoint)
    },
    enabled: enabled && Boolean(runtime) && accountId !== null,
    retry: false,
  })
  if (portfolios.data) return portfolios.data.portfolios.some((portfolio) => portfolio.accountLink?.accountKey === accountId)
  return portfolios.isError ? false : null
}
