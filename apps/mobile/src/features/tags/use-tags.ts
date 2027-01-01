import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { createAggregateTransactionsEndpoint } from '@/features/transactions/transactions-contract'
import { ApiError, isUnsentWrite } from '@/lib/api/errors'
import { withDeadline } from '@/lib/async/with-deadline'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'

import type { CreateTagOutcome, TagsState } from './tag-picker-sheet'
import {
  createDeleteTagEndpoint,
  createEditTagEndpoint,
  createSetTransactionTagsEndpoint,
  createTagEndpoint,
  freezeTagIds,
  sameTagName,
  tagColorSchema,
  tagNameSchema,
  tagsEndpoint,
  type TagDto,
} from './tags-contract'

export const tagsKey = (epochId: number) => ['tags', 'read', epochId] as const

/**
 * The household's tags. A server too old to have tags answers 404, which reads
 * as an error here: the screens then hide the tag controls and show no chips.
 */
export function useTags() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTags requires an authenticated runtime')
  return useGuardedQuery(useQuery({
    queryKey: tagsKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(tagsEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}

/** How a tag write ended, for the screen's notice. */
export type TagWriteResult = 'success' | 'taken' | 'demo' | 'read-only' | 'mfa' | 'network' | 'error'

export function classifyTagWriteFailure(error: unknown): Exclude<TagWriteResult, 'success'> {
  if (!(error instanceof ApiError)) return 'error'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (isUnsentWrite(error)) return 'error'
  if (error.code === 'network') return 'network'
  if (error.code === 'http' && error.status === 409) return 'taken'
  return 'error'
}

export function useCreateTag() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateTag requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: async ({ name, color }: { name: string; color?: string }): Promise<TagDto> => {
      const body = Object.freeze({ name: tagNameSchema.parse(name), ...(color === undefined ? {} : { color: tagColorSchema.parse(color) }) })
      const { tag } = await runtime.apiClient.write(createTagEndpoint, {
        body,
        commit: () => { void queryClient.invalidateQueries({ queryKey: tagsKey(runtime.epochId), exact: true }) },
      })
      return tag
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/** A tag that is no longer there (deleted meanwhile, on another device or by another member) is its own case. */
export type TagManageFailure = Exclude<TagWriteResult, 'success'> | 'missing'

export function classifyTagManageFailure(error: unknown): TagManageFailure {
  if (error instanceof ApiError && error.code === 'http' && error.status === 404) return 'missing'
  return classifyTagWriteFailure(error)
}

/** What a rename, a recolour or a deletion makes out of date: the list, and every row that shows its tags. */
function refreshAfterTagChange(queryClient: QueryClient, epochId: number) {
  void queryClient.invalidateQueries({ queryKey: tagsKey(epochId), exact: true })
  refreshAfterTransactionChange(queryClient, epochId, 'tags')
}

/** Rename or recolour a tag. Send only what changed. */
export function useEditTag() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useEditTag requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: async ({ tagKey, name, color }: { tagKey: number; name?: string; color?: string }): Promise<TagDto> => {
      const body = Object.freeze({
        ...(name === undefined ? {} : { name: tagNameSchema.parse(name) }),
        ...(color === undefined ? {} : { color: tagColorSchema.parse(color) }),
      })
      const { tag } = await runtime.apiClient.write(createEditTagEndpoint(tagKey), {
        body,
        commit: () => refreshAfterTagChange(queryClient, runtime.epochId),
      })
      return tag
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/** The longest a person waits for the count before being asked without it, as on web. */
const TAG_COUNT_DEADLINE_MS = 4_000

/**
 * How many of the person's transactions have a tag: the list's own total, which never counts a row
 * they may not see. Null when it could not be read in time, or an older server gives none.
 */
export function useTaggedTransactionCount() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTaggedTransactionCount requires an authenticated runtime')
  return async (tagKey: number): Promise<number | null> => {
    try {
      const { total } = await withDeadline(runtime.apiClient.read(createAggregateTransactionsEndpoint({ includeHidden: true, limit: 1, tagIds: [tagKey] })), TAG_COUNT_DEADLINE_MS)
      return total ?? null
    } catch {
      return null
    }
  }
}

/** Delete a tag. The API takes it off every transaction of the household. */
export function useDeleteTag() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteTag requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: async (tagKey: number): Promise<void> => {
      await runtime.apiClient.write(createDeleteTagEndpoint(tagKey), {
        commit: () => refreshAfterTagChange(queryClient, runtime.epochId),
      })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/** The tag filter without the tags the household no longer has. `tags` is undefined until the list has loaded, and the filter then stays as it is. */
export function effectiveTagFilter(tagIds: readonly number[] | undefined, tags: readonly TagDto[] | undefined): readonly number[] | undefined {
  if (!tagIds || !tags) return tagIds
  const known = tagIds.filter((id) => tags.some((tag) => tag.tagKey === id))
  return known.length === tagIds.length ? tagIds : known
}

/** The tag list as the picker and filters read it. */
export function toTagsState(query: ReturnType<typeof useTags>): TagsState {
  if (query.data) return { status: 'loaded', tags: query.data.tags }
  if (query.isLoading || query.isFetching) return { status: 'loading' }
  if (query.isNotFound || query.isAccessTransition) return { status: 'error' }
  return { status: 'error', onRetry: () => { void query.refetch() } }
}

/**
 * Create a tag for the picker. A name another member took meanwhile (409)
 * resolves to their tag, so the person still gets the tag they asked for.
 */
export function useCreateTagForPicker() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useCreateTagForPicker requires an authenticated runtime')
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const mutation = useCreateTag()
  return async (name: string): Promise<CreateTagOutcome> => {
    try {
      return { tag: await mutation.mutateAsync({ name }) }
    } catch (error) {
      const failure = classifyTagWriteFailure(error)
      if (failure === 'taken') {
        try {
          const fresh = await queryClient.fetchQuery({ queryKey: tagsKey(runtime.epochId), queryFn: () => runtime.apiClient.read(tagsEndpoint), staleTime: 0 })
          const existing = fresh.tags.find((tag) => sameTagName(tag.name, name))
          if (existing) return { tag: existing }
        } catch {
          // Fall through to the notice.
        }
      }
      return { error: t(`tags.result.${failure}`) }
    }
  }
}

export function useSetTransactionTags() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useSetTransactionTags requires an authenticated runtime')
  const queryClient = useQueryClient()
  const inFlight = useRef(false)
  return useMutation({
    retry: false,
    mutationFn: async ({ transactionId, tagIds }: { transactionId: number; tagIds: readonly number[] }) => {
      if (inFlight.current) throw new Error('A tag change is already pending.')
      const frozen = freezeTagIds(tagIds)
      inFlight.current = true
      try {
        return await runtime.apiClient.write(createSetTransactionTagsEndpoint(transactionId), {
          body: { tagIds: frozen },
          commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, 'tags') },
        })
      } finally {
        inFlight.current = false
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
