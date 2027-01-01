import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isBudgetQueryForEpoch } from '@/features/budgets/query-keys'
import { isAvailableToAssignQueryForEpoch } from '@/features/goals/query-keys'
import { isInsightsQueryForEpoch } from '@/features/insights/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { LostCreateArrivedError, readAnew } from '@/lib/api/lost-create'
import { useLostCreate } from '@/lib/api/use-lost-create'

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
import { categoriesKey } from './use-categories'

export type CategoryWriteInput =
  | Readonly<{ type: 'create'; payload: CategoryCreateWrite }>
  | Readonly<{ type: 'edit'; categoryId: number; payload: CategoryEditWrite }>
export type CategoryWriteGate = Readonly<CategoryWriteInput>
export type CategoryEditGate = Extract<CategoryWriteGate, { type: 'edit' }>
export type CategoryWriteFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'not-found' | 'request' | 'cancelled' | 'unknown' | 'arrived' | 'general'

export const categoryEditUnknownKey = (epochId: number) => ['category-edit-unknown', epochId] as const
export const categoryCreateUnknownKey = (epochId: number) => ['category-create-unknown', epochId] as const
export const categoryWriteDemoKey = (epochId: number) => ['category-write-demo-locked', epochId] as const

class CategoryWriteBlockedError extends Error {
  constructor(message = 'Category writes are blocked after an unknown outcome for this session.') {
    super(message)
    this.name = 'CategoryWriteBlockedError'
  }
}

/** Lets categories be changed again after `gate`, an edit without an answer: the categories were read after it. */
export function releaseCategoryEdits(queryClient: QueryClient, epochId: number, gate: CategoryEditGate): void {
  // Another page can have read the list first, and another edit can have been lost since.
  if (queryClient.getQueryData(categoryEditUnknownKey(epochId)) === gate) queryClient.setQueryData(categoryEditUnknownKey(epochId), null)
}

/** A category whose create got no answer. */
function useLostCategory() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLostCategory requires an authenticated runtime')
  const { apiClient, epochId } = runtime
  return useLostCreate<CategoryCreateWrite, CategoriesResponse>({
    blockedKey: categoryCreateUnknownKey(epochId),
    listKey: categoriesKey(epochId),
    read: () => apiClient.read(categoriesEndpoint),
    nameOf: ({ name }) => name,
    entries: categoryEntries,
  })
}

/**
 * For the list page: after a write without an answer, categories can't be changed until this page has read
 * the list. The create form then still shows a category that got no answer, and holds the next one back.
 */
export function useCategoryWriteReview(): { paused: boolean; review: (isShown: () => boolean) => Promise<void> } {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryWriteReview requires an authenticated runtime')
  const { apiClient, epochId } = runtime
  const queryClient = useQueryClient()
  const gate = useCategoryEditGate()
  const { needsReview, reviewList } = useLostCategory()
  const review = async (isShown: () => boolean) => {
    if (!gate && !needsReview) return
    try {
      await (needsReview ? reviewList(isShown) : readAnew(queryClient, { queryKey: categoriesKey(epochId), queryFn: () => apiClient.read(categoriesEndpoint) }))
      if (gate) releaseCategoryEdits(queryClient, epochId, gate)
    } catch {
      // Not read, so nothing is known yet: the page shows the failed refresh, and the next one tries again.
    }
  }
  return { paused: gate !== null || needsReview, review }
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

function useCategoryEditGate(): CategoryEditGate | null {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCategoryEditGate requires an authenticated runtime')
  const queryClient = useQueryClient()
  useEffect(() => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-edit-unknown' && query.queryKey[1] !== runtime.epochId })
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-create-unknown' && query.queryKey[1] !== runtime.epochId })
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'category-write-demo-locked' && query.queryKey[1] !== runtime.epochId })
  }, [queryClient, runtime.epochId])
  const query = useQuery<CategoryEditGate | null>({ queryKey: categoryEditUnknownKey(runtime.epochId), queryFn: () => Promise.resolve(null), enabled: false, gcTime: Infinity })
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
  const keyedWrite = useKeyedWrite()
  const inFlight = useRef(false)
  const editGate = useCategoryEditGate()
  const lost = useLostCategory()
  const lostPayload = lost.blocked?.payload
  const createGate = useMemo(() => lostPayload ? { type: 'create' as const, payload: lostPayload } : null, [lostPayload])
  const demoLocked = useCategoryWriteDemoLocked()
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: CategoryWriteInput) => {
      if (inFlight.current) throw new CategoryWriteBlockedError('A category write is already pending.')
      const lostCreate = lost.getBlocked()
      if (queryClient.getQueryData(categoryEditUnknownKey(runtime.epochId)) || (lostCreate && (input.type === 'create' || !lostCreate.reviewed))) throw new CategoryWriteBlockedError()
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
        if (frozen.type === 'create') await lost.beforeCreate()
        try {
          const refresh = () => { void queryClient.invalidateQueries({ queryKey: categoriesKey(runtime.epochId), exact: true }) }
          if (frozen.type === 'create') {
            const saved = await keyedWrite(runtime.apiClient, createCategoryEndpoint, {
              body: frozen.payload,
              commit: refresh,
              lists: [categoriesKey(runtime.epochId)],
              untilSeen: { epochId: runtime.epochId, lookFor: lost.lookFor(frozen.payload) },
            })
            lost.answered(saved.category.categoryKey)
            return saved
          }
          return await runtime.apiClient.write(createCategoryEditEndpoint(frozen.categoryId), {
            body: frozen.payload,
            commit: () => {
              refresh()
              if (frozen.payload.countsAsSpending !== undefined) {
                void queryClient.invalidateQueries({ predicate: (query) => isCountsAsSpendingAffectedQuery(query.queryKey, runtime.epochId) })
              }
            },
          })
        } catch (error) {
          const failure = classifyCategoryWriteFailure(error)
          if (failure === 'unknown' && frozen.type === 'create') lost.block(frozen.payload)
          if (failure === 'unknown' && frozen.type === 'edit') queryClient.setQueryData(categoryEditUnknownKey(runtime.epochId), frozen)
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
  return {
    ...mutation,
    /** The create without an answer. The create form shows it until the person goes on to another. */
    createGate,
    /** The edit without an answer, until the categories were read. */
    editGate,
    /** What keeps an edit back: also a create, until the list page has shown the categories after it. */
    blocksEdit: editGate ?? (lost.needsReview ? createGate : null),
    checkCategories: lost.checkList,
    createAnother: lost.createAnother,
    demoLocked,
  }
}
