import { useQuery } from '@tanstack/react-query'

import { type AuthEpochId, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { accountsEndpoint } from '@/features/accounts/accounts-contract'
import { accountsKey } from '@/features/accounts/query-keys'

const unauthenticatedEpochId = -1 as AuthEpochId

/**
 * Whether the person's own household has any account; undefined until its list has loaded. The
 * accounts list's own query, shared through its key. Unlike `useAccounts` it waits for the runtime
 * instead of throwing, since the routes outside `(app)` render on the frame before it.
 */
export function useHasAccounts(): boolean | undefined {
  const { runtime } = useProductRuntime()
  const query = useQuery({
    queryKey: accountsKey(runtime?.epochId ?? unauthenticatedEpochId),
    queryFn: () => {
      if (!runtime) throw new Error('useHasAccounts requires an authenticated runtime')
      return runtime.apiClient.read(accountsEndpoint)
    },
    enabled: !!runtime,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  return query.isSuccess ? query.data.accounts.length > 0 : undefined
}
