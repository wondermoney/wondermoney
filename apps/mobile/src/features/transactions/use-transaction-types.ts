import { useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { transactionTypesEndpoint } from './manual-transaction-contract'
import { transactionTypesKey } from './use-manual-transaction-metadata'

/**
 * Every transaction type's name, for the ledger's type filter: all of them, not only the types
 * on the loaded rows. Shares its cache entry with the add-transaction form.
 */
export function useTransactionTypeNames(): readonly string[] {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionTypeNames requires an authenticated runtime')
  const query = useQuery({
    queryKey: transactionTypesKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(transactionTypesEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  return query.data?.transactionTypes.map((type) => type.name) ?? []
}
