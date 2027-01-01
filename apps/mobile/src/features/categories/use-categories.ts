import { type QueryClient, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { ApiClient } from '@/lib/api/client'
import { readNow } from '@/lib/api/lost-create'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'

import { type CategoriesResponse, categoriesEndpoint } from './categories-contract'

export const categoriesKey = (epochId: number) => ['categories', 'read', epochId] as const

export async function readCategoriesNow(apiClient: Pick<ApiClient, 'read'>, queryClient: QueryClient, epochId: number): Promise<CategoriesResponse> {
  return readNow(queryClient, { queryKey: categoriesKey(epochId), queryFn: () => apiClient.read(categoriesEndpoint) })
}

export function useCategories() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategories requires an authenticated runtime')
  return useGuardedQuery(useQuery({
    queryKey: categoriesKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(categoriesEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}
