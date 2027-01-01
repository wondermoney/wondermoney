import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isBudgetQueryForEpoch } from '@/features/budgets/query-keys'
import { isAvailableToAssignQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { checkLostCreate, LostCreateArrivedError, noteAnsweredCreate, readAnew, rememberLostCreate } from '@/lib/api/lost-create'

import {
  categoriesEndpoint,
  categoryCreateWriteSchema,
  categoryEditWriteSchema,
  createCategoryEditEndpoint,
  createCategoryEndpoint,
  type CategoriesResponse,
  type CategoryCreateWrite,
  type CategoryEditWrite,
} from './categories-contract'
import { categoryEntries, findVisibleCategory, isEditAllowed, isVisibleRoot } from './category-management-model'
import { categoriesKey, readCategoriesNow } from './use-categories'

export type CategoryWriteInput =
  | Readonly<{ type: 'create'; payload: CategoryCreateWrite }>
  | Readonly<{ type: 'edit'; categoryId: number; payload: CategoryEditWrite }>
export type CategoryWriteGate = Readonly<CategoryWriteInput>
export type CategoryWriteFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'not-found' | 'request' | 'cancelled' | 'unknown' | 'arrived' | 'general'

export const categoryWriteUnknownKey = (epochId: number) => ['category-write-unknown', epochId] as const
const lostCategoryKey = (epochId: number) => ['category-write-lost', epochId] as const
export const categoryWriteDemoKey = (epochId: number) => ['category-write-demo-locked', epochId] as const

class CategoryWriteBlockedError extends Error {
  constructor(message = 'Category writes are blocked after an unknown outcome for this session.') {
    super(message)
    this.name = 'CategoryWriteBlockedError'
  }
}

/**
 * Lets categories be changed again after `gate`, a write without an answer: `categories` was read after it,
 * so the person sees what became of it. A create that is not there may still arrive: see `lost-create.ts`.
 */
export function releaseCategoryWrites(queryClient: QueryClient, epochId: number, gate: CategoryWriteGate, categories: CategoriesResponse): void {
  // Another page can have read the list first, and another write can have been lost since.
  if (queryClient.getQueryData(categoryWriteUnknownKey(epochId)) !== gate) return
  if (gate.type === 'create') rememberLostCreate(queryClient, lostCategoryKey(epochId), gate.payload.name, categoryEntries(categories))
  queryClient.setQueryData(categoryWriteUnknownKey(epochId), null)
}

/** For the list page: reads the list after the write without an answer, and then lets categories be changed again. */
export function useCategoryWriteReview(): { gate: CategoryWriteGate | null; review: () => Promise<void> } {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryWriteReview requires an authenticated runtime')
  const { apiClient, epochId } = runtime
  const queryClient = useQueryClient()
  const gate = useCategoryWriteGate()
  const review = useCallback(async () => {
    if (!gate) return
    try {
      const categories = await readAnew(queryClient, { queryKey: categoriesKey(epochId), queryFn: () => apiClient.read(categoriesEndpoint) })
      releaseCategoryWrites(queryClient, epochId, gate, categories)
    } catch {
      // Not read, so nothing is known yet: the page shows the failed refresh, and the next one tries again.
    }
  }, [apiClient, epochId, gate, queryClient])
  return { gate, review }
}

/**
 * What a category's "counts as spending" switch moves: the spending totals of account insights
 * (home's cash flow and top category), budgets with what their categories hold, reports and home's insights, and the transaction
 * rows that mark a non-spending category.
 */
export const isCountsAsSpendingAffectedQuery = (queryKey: readonly unknown[], epochId: number): boolean => (
  (queryKey[0] === 'transactions' && queryKey[1] === epochId)
  || (queryKey[0] === 'account-insights' && queryKey[1] === epochId)
  || (queryKey[0] === 'reports' && queryKey[1] === epochId)
  || isBudgetQueryForEpoch(queryKey, epochId)
  || isInsightsQueryForEpoch(queryKey, epochId)
  || isAvailableToAssignQueryForEpoch(queryKey, epochId)
)

export function classifyCategoryWriteFailure(error: unknown): CategoryWriteFailure {
  if (error instanceof LostCreateArrivedError) return 'arrived'
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'validation' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled' || isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'http' && (error.status ?? 0) >= 400 && (error.status ?? 0) < 500) return 'request'
  return 'general'
}

export function useCategoryWriteGate(): CategoryWriteGate | null {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryWriteGate requires an authenticated runtime')
  const queryClient = useQueryClient()
  useEffect(() => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-write-unknown' && query.queryKey[1] !== runtime.epochId })
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-write-lost' && query.queryKey[1] !== runtime.epochId })
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-write-demo-locked' && query.queryKey[1] !== runtime.epochId })
  }, [queryClient, runtime.epochId])
  const query = useQuery<CategoryWriteGate | null>({ queryKey: categoryWriteUnknownKey(runtime.epochId), queryFn: () => Promise.resolve(null), enabled: false, gcTime: Infinity })
  return query.data ?? null
}

export function useCategoryWriteDemoLocked(): boolean {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryWriteDemoLocked requires an authenticated runtime')
  const query = useQuery<boolean>({ queryKey: categoryWriteDemoKey(runtime.epochId), queryFn: () => Promise.resolve(false), enabled: false, gcTime: Infinity })
  return query.data === true
}

export function useCategoryWrite() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryWrite requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  const unknownGate = useCategoryWriteGate()
  const demoLocked = useCategoryWriteDemoLocked()
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: CategoryWriteInput) => {
      if (inFlight.current) throw new CategoryWriteBlockedError('A category write is already pending.')
      if (queryClient.getQueryData(categoryWriteUnknownKey(runtime.epochId))) throw new CategoryWriteBlockedError()
      if (queryClient.getQueryData(categoryWriteDemoKey(runtime.epochId))) throw new CategoryWriteBlockedError('Category writes are unavailable for this demo session.')
      const categories = queryClient.getQueryData<CategoriesResponse>(categoriesKey(runtime.epochId))
      if (!categories) throw new CategoryWriteBlockedError('Authoritative categories are required before writing.')
      const parsed = input.type === 'create'
        ? Object.freeze(categoryCreateWriteSchema.parse(input.payload))
        : Object.freeze(categoryEditWriteSchema.parse(input.payload))
      if (input.type === 'create' && parsed && 'parentCategoryKey' in parsed && parsed.parentCategoryKey !== undefined && !isVisibleRoot(categories, Number(parsed.parentCategoryKey))) {
        throw new CategoryWriteBlockedError('The selected parent is no longer a visible root category.')
      }
      if (input.type === 'edit') {
        const current = findVisibleCategory(categories, input.categoryId)
        if (!current || !isEditAllowed(current, parsed as CategoryEditWrite)) throw new CategoryWriteBlockedError('Only visible user categories can be edited; a system category only takes countsAsSpending.')
      }
      const frozen = Object.freeze(input.type === 'create'
        ? { type: 'create' as const, payload: parsed as CategoryCreateWrite }
        : { type: 'edit' as const, categoryId: input.categoryId, payload: parsed as CategoryEditWrite })
      inFlight.current = true
      try {
        if (frozen.type === 'create') await checkLostCreate(queryClient, lostCategoryKey(runtime.epochId), async () => categoryEntries(await readCategoriesNow(runtime.apiClient, queryClient, runtime.epochId)))
        try {
          const saved = await runtime.apiClient.write(
            frozen.type === 'create' ? createCategoryEndpoint : createCategoryEditEndpoint(frozen.categoryId),
            {
              body: frozen.payload,
              commit: () => {
                void queryClient.invalidateQueries({ queryKey: categoriesKey(runtime.epochId), exact: true })
                if (frozen.type === 'edit' && frozen.payload.countsAsSpending !== undefined) {
                  void queryClient.invalidateQueries({ predicate: (query) => isCountsAsSpendingAffectedQuery(query.queryKey, runtime.epochId) })
                }
              },
            },
          )
          if (frozen.type === 'create') noteAnsweredCreate(queryClient, lostCategoryKey(runtime.epochId), saved.category.categoryKey)
          return saved
        } catch (error) {
          const failure = classifyCategoryWriteFailure(error)
          if (failure === 'unknown') queryClient.setQueryData(categoryWriteUnknownKey(runtime.epochId), frozen)
          if (failure === 'demo') queryClient.setQueryData(categoryWriteDemoKey(runtime.epochId), true)
          throw error
        }
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
  return { ...mutation, unknownGate, demoLocked }
}
