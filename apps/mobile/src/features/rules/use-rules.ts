import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { useGuardedQuery } from '@/lib/api/use-guarded-query'
import { noteFailure } from '@/lib/rating/run-failures'

import {
  createRuleApplyCountEndpoint,
  createRuleApplyStartEndpoint,
  createRuleDeleteEndpoint,
  createRuleEndpoint,
  createRuleOperationEndpoint,
  createRuleUpdateEndpoint,
  dismissRuleSuggestionEndpoint,
  freezeRuleChanges,
  freezeRuleInput,
  freezeRuleOrder,
  ruleOrderEndpoint,
  rulePreviewEndpoint,
  rulesEndpoint,
  type RuleApplyTarget,
  type RuleChanges,
  type RuleDraft,
  type RuleDto,
  type RuleInput,
  type RulePreview,
  type RulesResponse,
} from './rules-contract'

/** The household's rules, keyed by the auth epoch like every other read. */
export const rulesKey = (epochId: number) => ['rules', 'read', epochId] as const

export function useRules() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useRules requires an authenticated runtime')
  return useGuardedQuery(useQuery({
    queryKey: rulesKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(rulesEndpoint),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }))
}

function useInvalidateRules() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Rule writes require an authenticated runtime')
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: rulesKey(runtime.epochId), exact: true })
}

/** How many of the most recent matches the editor lists; the counts cover all of them. */
const PREVIEW_SAMPLE = 5

/**
 * The preview of an unsaved rule. `draft` is null while the editor's rule is incomplete; pass an
 * already debounced value. Reads only, so its commit is a no-op.
 */
export function useRulePreview(draft: RuleDraft | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useRulePreview requires an authenticated runtime')
  return useQuery<RulePreview>({
    queryKey: [...rulesKey(runtime.epochId), 'preview', draft],
    queryFn: () => runtime.apiClient.write(rulePreviewEndpoint, { body: { ...(draft as RuleDraft), limit: PREVIEW_SAMPLE }, commit: () => undefined }),
    enabled: draft !== null,
    retry: false,
    staleTime: 30_000,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

export function useCreateRule() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateRule requires an authenticated runtime')
  const keyedWrite = useKeyedWrite()
  const invalidate = useInvalidateRules()
  const mutation = useMutation({
    retry: false,
    mutationFn: async (input: RuleInput): Promise<RuleDto> => {
      const { rule } = await keyedWrite(runtime.apiClient, createRuleEndpoint, {
        body: freezeRuleInput(input),
        lists: [rulesKey(runtime.epochId)],
        commit: () => { void invalidate() },
      })
      return rule
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // It may have been saved: the list says so.
      if (mayHaveBeenSaved(error)) void invalidate()
    },
  })
  return {
    ...mutation,
    /** Whether the household has a rule of this name now, read from the server. */
    isSaved: async ({ name }: RuleInput) => {
      const { rules } = await runtime.apiClient.read(rulesEndpoint)
      const saved = rules.some((rule) => rule.name.trim() === name.trim())
      if (saved) void invalidate()
      return saved
    },
  }
}

/** Changes a rule; `changes` is only what changed (`ruleChanges`), so nothing else about it does. */
export function useUpdateRule() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useUpdateRule requires an authenticated runtime')
  const invalidate = useInvalidateRules()
  return useMutation({
    retry: false,
    mutationFn: async ({ ruleId, changes }: { ruleId: number; changes: RuleChanges }): Promise<RuleDto> => {
      const { rule } = await runtime.apiClient.write(createRuleUpdateEndpoint(ruleId), {
        body: freezeRuleChanges(changes),
        commit: () => { void invalidate() },
      })
      return rule
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      // Another member deleted it: the list still shows it.
      if (error instanceof ApiError && error.serverCode === 'not_found') void invalidate()
    },
  })
}

/**
 * Saves the run order, every rule once. The list shows it at once and goes back when it could not be
 * saved. When the rules changed meanwhile (`rule_order_stale`), the list is read again.
 */
export function useReorderRules() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useReorderRules requires an authenticated runtime')
  const queryClient = useQueryClient()
  const queryKey = rulesKey(runtime.epochId)
  return useMutation({
    retry: false,
    mutationFn: (ruleIds: readonly number[]): Promise<RulesResponse> => runtime.apiClient.write(ruleOrderEndpoint, {
      body: freezeRuleOrder(ruleIds),
      commit: (response) => { queryClient.setQueryData(queryKey, response) },
    }),
    onMutate: async (ruleIds) => {
      await queryClient.cancelQueries({ queryKey, exact: true })
      const previous = queryClient.getQueryData<RulesResponse>(queryKey)
      if (previous) {
        const position = new Map(ruleIds.map((ruleId, index) => [ruleId, index]))
        queryClient.setQueryData<RulesResponse>(queryKey, { rules: previous.rules.map((rule) => ({ ...rule, position: position.get(rule.ruleKey) ?? rule.position })) })
      }
      return { previous }
    },
    onError: (error, _ruleIds, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous)
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      void queryClient.invalidateQueries({ queryKey, exact: true })
    },
  })
}

export function useDeleteRule() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteRule requires an authenticated runtime')
  const invalidate = useInvalidateRules()
  return useMutation({
    retry: false,
    mutationFn: async (ruleId: number): Promise<void> => {
      try {
        await runtime.apiClient.write(createRuleDeleteEndpoint(ruleId), { commit: () => { void invalidate() } })
      } catch (error) {
        // Someone else already deleted it, which is what was asked for.
        if (!(error instanceof ApiError && error.serverCode === 'not_found')) throw error
        void invalidate()
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/**
 * How many of the household's existing transactions applying this rule (or every active one) now
 * would change.
 * Writes nothing; the count is exactly what applying changes.
 */
export function useRuleApplyCount(target: RuleApplyTarget) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useRuleApplyCount requires an authenticated runtime')
  return useQuery<number>({
    queryKey: [...rulesKey(runtime.epochId), 'apply-count', target],
    queryFn: async () => {
      const { changeCount } = await runtime.apiClient.write(createRuleApplyCountEndpoint(target), {
        body: { dryRun: true },
        commit: () => undefined,
      })
      return changeCount
    },
    // Always the current count: it is what the person confirms.
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['succeeded', 'partial', 'failed', 'needs_action', 'stale'])

export type RuleApplyFailure = 'in-progress' | 'demo' | 'read-only' | 'access' | 'failed' | 'general'

export type RuleApplyProgress = Readonly<{ processed: number; total: number }>

export type RuleApplyState =
  | { phase: 'idle' }
  /** `progress` is null until the run reports how far it is. */
  | { phase: 'running'; progress: RuleApplyProgress | null }
  /** Still going after the polling window: it finishes on its own. */
  | { phase: 'background' }
  | { phase: 'done'; changed: number }
  | { phase: 'error'; reason: RuleApplyFailure }

export type UseRuleApplyOptions = Readonly<{
  pollIntervalMs?: number
  maxPollAttempts?: number
  wait?: (ms: number) => Promise<void>
}>

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function classifyApplyFailure(error: unknown): RuleApplyFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required' || error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (error.code === 'http' && error.status === 409) return 'in-progress'
  if (error.code === 'http' && error.status === 404) return 'failed'
  return 'general'
}

/** One failed look at a run that goes on without the phone: the next look can work. */
const isTemporary = (error: unknown) => (
  error instanceof ApiError && (error.code === 'network' || (error.code === 'http' && (error.status ?? 0) >= 500))
)

function progressFrom(progress: Record<string, unknown> | null | undefined): RuleApplyProgress | null {
  const { processed, total } = progress ?? {}
  return typeof processed === 'number' && typeof total === 'number' && total > 0 ? { processed, total } : null
}

function changedFrom(progress: Record<string, unknown> | null | undefined): number {
  const changed = progress?.changed
  return typeof changed === 'number' && Number.isFinite(changed) ? changed : 0
}

/**
 * "Apply to existing transactions", for one rule or every active one: start the background run, follow its
 * operation to the end, then report how many transactions changed. The run is the server's: once it
 * started, losing sight of it is not its failure. However it ends, or if it is left running, what it
 * saved so far stays changed, so every screen built from the transactions refreshes.
 */
export function useRuleApply(options: UseRuleApplyOptions = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useRuleApply requires an authenticated runtime')
  const queryClient = useQueryClient()
  const [state, setState] = useState<RuleApplyState>({ phase: 'idle' })
  const pollIntervalMs = options.pollIntervalMs ?? 2000
  const maxPollAttempts = options.maxPollAttempts ?? 60
  const wait = options.wait ?? defaultWait

  const active = useRef(false)

  // A rule can set the category, tags, note, merchant or description, and hide rows.
  const refresh = useCallback(
    () => refreshAfterTransactionChange(queryClient, runtime.epochId, 'category', 'visibility', 'description'),
    [queryClient, runtime.epochId],
  )

  const start = useCallback(async (target: RuleApplyTarget) => {
    if (active.current) return
    active.current = true
    let operationId: string | null = null
    setState({ phase: 'running', progress: null })
    try {
      const started = await runtime.apiClient.write(createRuleApplyStartEndpoint(target), {
        body: { dryRun: false },
        commit: () => undefined,
      })
      operationId = started.operationId
      for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
        const operation = await runtime.apiClient.read(createRuleOperationEndpoint(operationId)).catch((error: unknown) => {
          if (isTemporary(error)) return null
          throw error
        })
        if (operation && TERMINAL_STATUSES.has(operation.status)) {
          if (operation.status === 'succeeded' || operation.status === 'partial') {
            setState({ phase: 'done', changed: changedFrom(operation.progress) })
          } else {
            noteFailure()
            setState({ phase: 'error', reason: 'failed' })
          }
          return
        }
        if (operation) setState({ phase: 'running', progress: progressFrom(operation.progress) })
        await wait(pollIntervalMs)
      }
      setState({ phase: 'background' })
    } catch (error) {
      noteFailure(error)
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      const reason = classifyApplyFailure(error)
      // Once it runs, only an operation the server no longer has is a failed run.
      setState(operationId !== null && reason !== 'failed' ? { phase: 'background' } : { phase: 'error', reason })
    } finally {
      active.current = false
      if (operationId !== null) refresh()
    }
  }, [blockAccess, maxPollAttempts, pollIntervalMs, refresh, runtime, wait])

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  return { state, start, reset, refresh }
}

/** "Don't suggest again" for a rule suggestion, by its fingerprint. Nothing to refresh after it. */
export function useDismissRuleSuggestion() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDismissRuleSuggestion requires an authenticated runtime')
  return useMutation({
    retry: false,
    mutationFn: async (fingerprint: string): Promise<void> => {
      await runtime.apiClient.write(dismissRuleSuggestionEndpoint, { body: { fingerprint }, commit: () => undefined })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
