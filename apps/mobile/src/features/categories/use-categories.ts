import { type QueryClient, useQuery } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { ApiClient } from '@/lib/api/client'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'

import { type CategoriesResponse, categoriesEndpoint } from './categories-contract'

export const categoriesKey = (epochId: number) => ['categories', 'read', epochId] as const

/** Asks the server at once and shows the answer. Without a connection it fails, where `readAnew` waits for one. */
export async function readCategoriesNow(apiClient: Pick<ApiClient, 'read'>, queryClient: QueryClient, epochId: number): Promise<CategoriesResponse> {
  const categories = await apiClient.read(categoriesEndpoint)
  // A read that began earlier must not replace this answer.
  await queryClient.cancelQueries({ queryKey: categoriesKey(epochId), exact: true })
  queryClient.setQueryData(categoriesKey(epochId), categories)
  return categories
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
