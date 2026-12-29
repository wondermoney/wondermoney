import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { type AnalyticsEventProperties, ImportFunnel, recordPortfolioImportState } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { AiNotUsedReason } from '@/features/imports/ai-not-used-reason'
import type { ColumnMatchProblem } from '@/features/imports/column-match-notice'
import { importFailureReason } from '@/features/imports/import-failure-analytics'
import { ApiError, isPostDispatchCancellation } from '@/lib/api/errors'
import { rememberImportedData } from '@/lib/rating/rating-record'
import { noteFailure } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { decisionBatches, type PortfolioImportExistingAsset } from './portfolio-import-asset-review-view-model'
import {
  columnMappingWriteFromSuggestion,
  createConfirmPortfolioImportAssetMappingsEndpoint,
  createConfirmPortfolioImportColumnMappingEndpoint,
  createConfirmPortfolioImportSessionEndpoint,
  createPortfolioImportPreviewEndpoint,
  createPortfolioImportSessionEndpoint,
  createSuggestPortfolioImportColumnMappingEndpoint,
  createTriggerPortfolioImportParseEndpoint,
  type PortfolioImportAssetMappingDecision,
  type PortfolioImportColumnMappingSuggestionDto,
  type PortfolioImportPreviewDto,
  portfolioImportAssetMappingsWriteSchema,
} from './portfolio-import-contract'
import { uploadPortfolioImportFile } from './portfolio-import-upload'
import { createPortfolioHoldingsEndpoint } from './portfolios-contract'
import { isPortfolioTradeAffectedQuery, portfolioHoldingsKey } from './query-keys'
import { conservativePortfolioQueryOptions } from './query-state'

export type PortfolioImportFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'network' | 'upload-failed' | 'unmapped-columns' | 'processing-failed' | 'reader-busy' | 'general'

export type PortfolioImportPhase =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'parsing' }
  | { phase: 'mapping' }
  | { phase: 'review'; preview: PortfolioImportPreviewDto }
  | { phase: 'confirming'; preview: PortfolioImportPreviewDto }
  | { phase: 'succeeded'; preview: PortfolioImportPreviewDto }
  | {
      phase: 'failed'
      reason: PortfolioImportFailure
      failureReason?: string
      /** Why the columns are still unmatched on this upload. */
      matchProblem?: ColumnMatchProblem
      /** This is the answer to a `retryMatch`. */
      matchRetried?: boolean
    }

export type PortfolioImportFile = Readonly<{ uri: string; name: string }>

// Older self-hosted servers can include database and parser errors in the summary.
// Use the translated fallback unless the entire sentence is one we recognise.
const SAFE_FAILURE_REASONS = new Set([
  'The uploaded file could not be retrieved. Try again later.',
  'The import stopped unexpectedly. Try again later.',
  'The transactions were saved, but the portfolio could not be updated',
  'The assets could not be matched automatically',
  'No supported assets were found',
  'The file has no rows to import',
  'The file could not be read',
  'The file could not be read within the import limits',
  'Unsupported spreadsheet format',
  'Spreadsheet could not be read within the import limits',
  'This row could not be imported',
  'This line could not be saved',
  'This line has a value that cannot be saved',
  'This line breaks a rule for saved transactions',
  'Insufficient quantity to sell',
  'Sell quantity exceeds available holdings for this portfolio',
])

function failedImport(preview: PortfolioImportPreviewDto): PortfolioImportPhase {
  if (preview.summary.failureClass === 'rate_limited') return { phase: 'failed', reason: 'reader-busy' }
  const failureReason = preview.status === 'failed' ? preview.summary.failureReason : undefined
  return { phase: 'failed', reason: 'processing-failed', ...(failureReason && SAFE_FAILURE_REASONS.has(failureReason) ? { failureReason } : {}) }
}

const TERMINAL_FAILURE_STATUSES: ReadonlySet<string> = new Set(['failed', 'cancelled', 'expired'])
const PARSE_IN_FLIGHT_STATUSES: ReadonlySet<string> = new Set(['waiting_for_upload', 'uploaded', 'parsing'])
const CONFIRM_IN_FLIGHT_STATUSES: ReadonlySet<string> = new Set(['importing'])
// A file the server can read without help (WonderMoney's own CSV shape) skips column mapping and
// comes out of parsing already in one of these.
const REVIEWABLE_STATUSES: ReadonlySet<string> = new Set(['needs_asset_review', 'partial', 'ready_to_import'])

function classifyFailure(error: unknown): PortfolioImportFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (error.code === 'cancelled') return isPostDispatchCancellation(error) ? 'general' : 'cancelled'
  if (error.code === 'network') return 'network'
  return 'general'
}

function isSuggestRefusedWithoutAi(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.code !== 'http') return false
  return error.status === 501 || (error.status === 403 && error.serverCode === 'feature_disabled')
}

export type UsePortfolioImportOptions = Readonly<{
  pollIntervalMs?: number
  maxPollAttempts?: number
  wait?: (ms: number) => Promise<void>
}>

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

class PollingTimedOutError extends Error {
  constructor() {
    super('Portfolio import polling timed out')
    this.name = 'PollingTimedOutError'
  }
}

type ImportStop = AnalyticsEventProperties<'import_failed'>
/** The request in flight: what it was for decides how its refusal reads. */
type ImportRequest = Parameters<typeof importFailureReason>[1]

/** `import_failed` at the import's current step, unless the person cancelled the request. */
function recordRequestFailed(funnel: ImportFunnel | null, error: unknown, at: ImportRequest) {
  if (classifyFailure(error) === 'cancelled') return
  const phase: ImportStop['phase'] = at === 'presign' || at === 'file_put' || at === 'import_start' ? at : undefined
  funnel?.failed({ phase, reason: error instanceof PollingTimedOutError ? 'timeout' : importFailureReason(error, at) })
}

const UNMATCHED_REASONS: Readonly<Record<AiNotUsedReason, NonNullable<ImportStop['reason']>>> = {
  ai_allowance_exhausted: 'allowance_exhausted',
  email_verification_required: 'verification_required',
}

/**
 * Mirrors web's create-session -> presigned-upload -> parse -> column-mapping -> asset review ->
 * confirm flow (the API's PortfolioImportSession state machine). Deliberately auto-accepts the
 * server's suggested column mapping rather than offering manual remapping — a real,
 * separately-scoped follow-up. Confirming the mapping and the asset mappings is synchronous
 * server-side (asset matching included), so only parsing and the final import need polling.
 *
 * Analytics follow web's funnel: `import_started` when the file is chosen, `import_mapped` once
 * its columns are known, `import_reviewed` on confirm, and `import_failed` with the step and why.
 */
export function usePortfolioImport(portfolioId: number, options: UsePortfolioImportOptions = {}) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('usePortfolioImport requires an authenticated runtime')
  const queryClient = useQueryClient()
  const [state, setState] = useState<PortfolioImportPhase>({ phase: 'idle' })
  const [resolvingAssetGroups, setResolvingAssetGroups] = useState(false)
  const sessionIdRef = useRef<number | null>(null)
  /** What analytics was told of the file chosen last. */
  const funnelRef = useRef<ImportFunnel | null>(null)
  const startedConfirmFor = useRef<number | null>(null)
  const retryingMatch = useRef(false)
  // The rating prompt's rule: an import has brought data, and nobody is asked after one that failed.
  const importedRows = state.phase === 'succeeded' ? state.preview.summary.importedRows : 0
  const stopped = (state.phase === 'failed' && state.reason !== 'cancelled') || (state.phase === 'succeeded' && state.preview.status === 'partial')
  useEffect(() => { if (importedRows > 0) rememberImportedData() }, [importedRows])
  useEffect(() => { if (stopped) noteFailure() }, [stopped])
  const pollIntervalMs = options.pollIntervalMs ?? 2000
  const maxPollAttempts = options.maxPollAttempts ?? 60
  const wait = options.wait ?? defaultWait

  const pollUntil = useCallback(async (
    importSessionId: number,
    isDone: (preview: PortfolioImportPreviewDto) => boolean,
  ): Promise<PortfolioImportPreviewDto> => {
    for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
      const preview = await runtime.apiClient.read(createPortfolioImportPreviewEndpoint(importSessionId))
      if (isDone(preview)) return preview
      await wait(pollIntervalMs)
    }
    throw new PollingTimedOutError()
  }, [maxPollAttempts, pollIntervalMs, runtime, wait])

  // A suggestion from a saved mapping or the column names is accepted like one from the model.
  // An older API refused the whole route without AI (501 with no provider, 403 `feature_disabled`
  // for a person who hid AI); that is no suggestion to auto-accept, so it reads as columns this
  // app cannot map, not as a failed request or a lost session.
  const suggestColumnMapping = useCallback(async (importSessionId: number) => {
    try {
      return await runtime.apiClient.write(createSuggestPortfolioImportColumnMappingEndpoint(importSessionId), { commit: () => undefined })
    } catch (error) {
      if (isSuggestRefusedWithoutAi(error)) return null
      throw error
    }
  }, [runtime])

  const fail = useCallback((error: unknown) => {
    if (error instanceof ApiError) {
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    }
    setState({ phase: 'failed', reason: classifyFailure(error) })
  }, [blockAccess])

  const acceptSuggestion = useCallback(async (importSessionId: number, columnMapping: PortfolioImportColumnMappingSuggestionDto) => {
    await runtime.apiClient.write(createConfirmPortfolioImportColumnMappingEndpoint(importSessionId), {
      body: columnMappingWriteFromSuggestion(columnMapping),
      commit: () => undefined,
    })
    const preview = await runtime.apiClient.read(createPortfolioImportPreviewEndpoint(importSessionId))
    if (funnelRef.current) recordPortfolioImportState(funnelRef.current, preview)
    if (TERMINAL_FAILURE_STATUSES.has(preview.status)) {
      setState(failedImport(preview))
      return
    }
    setState({ phase: 'review', preview })
  }, [runtime])

  const start = useCallback(async (file: PortfolioImportFile) => {
    let at: ImportRequest = 'presign'
    const funnel = new ImportFunnel({ kind: 'portfolio', format: 'broker_csv', send: captureAnalyticsEvent })
    funnelRef.current = funnel
    funnel.started()
    setState({ phase: 'uploading' })
    try {
      const session = await runtime.apiClient.write(createPortfolioImportSessionEndpoint(portfolioId), {
        body: { mode: 'review' },
        commit: () => undefined,
      })
      sessionIdRef.current = session.importSessionId
      try {
        await uploadPortfolioImportFile(file.uri, session.uploadUrl, session.uploadHeaders)
      } catch (error) {
        setState({ phase: 'failed', reason: 'upload-failed' })
        recordRequestFailed(funnel, error, 'file_put')
        return
      }

      funnel.moveTo('read')
      at = 'import_start'
      setState({ phase: 'parsing' })
      await runtime.apiClient.write(createTriggerPortfolioImportParseEndpoint(session.importSessionId), { commit: () => undefined })
      at = 'review'
      const parsed = await pollUntil(session.importSessionId, (preview) => !PARSE_IN_FLIGHT_STATUSES.has(preview.status))
      recordPortfolioImportState(funnel, parsed)
      if (REVIEWABLE_STATUSES.has(parsed.status)) {
        setState({ phase: 'review', preview: parsed })
        return
      }
      if (parsed.status !== 'needs_column_mapping') {
        setState(failedImport(parsed))
        // A status this build does not know.
        if (!TERMINAL_FAILURE_STATUSES.has(parsed.status)) funnel.failed({ reason: 'unknown' })
        return
      }

      setState({ phase: 'mapping' })
      const suggestion = await suggestColumnMapping(session.importSessionId)
      if (!suggestion?.columnMapping) {
        setState({ phase: 'failed', reason: 'unmapped-columns', matchProblem: suggestion?.aiNotUsedReason })
        funnel.failed({ reason: suggestion?.aiNotUsedReason ? UNMATCHED_REASONS[suggestion.aiNotUsedReason] : 'columns_not_found' })
        return
      }
      at = 'mapping'
      await acceptSuggestion(session.importSessionId, suggestion.columnMapping)
    } catch (error) {
      fail(error)
      recordRequestFailed(funnel, error, at)
    }
  }, [acceptSuggestion, fail, pollUntil, portfolioId, runtime, suggestColumnMapping])

  /**
   * Asks for the columns again on the file already uploaded, once what kept AI from it may be gone.
   * A try that gets no answer can be repeated. Its failures are not recorded: the import's own
   * `import_failed` already was.
   */
  const retryMatch = useCallback(async () => {
    const importSessionId = sessionIdRef.current
    if (importSessionId === null || state.phase !== 'failed' || !state.matchProblem || retryingMatch.current) return
    retryingMatch.current = true
    setState({ phase: 'mapping' })
    try {
      let suggestion: Awaited<ReturnType<typeof suggestColumnMapping>>
      try {
        suggestion = await suggestColumnMapping(importSessionId)
      } catch (error) {
        const failure = classifyFailure(error)
        if (failure === 'network' || failure === 'general') {
          setState({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'match_failed', matchRetried: true })
        } else if (failure === 'cancelled') setState(state)
        else fail(error)
        return
      }
      if (!suggestion?.columnMapping) {
        setState({ phase: 'failed', reason: 'unmapped-columns', matchProblem: suggestion?.aiNotUsedReason ?? 'match_failed', matchRetried: true })
        return
      }
      await acceptSuggestion(importSessionId, suggestion.columnMapping)
    } catch (error) {
      fail(error)
      recordRequestFailed(funnelRef.current, error, 'mapping')
    } finally {
      retryingMatch.current = false
    }
  }, [acceptSuggestion, fail, state, suggestColumnMapping])

  const confirm = useCallback(async () => {
    const importSessionId = sessionIdRef.current
    if (importSessionId === null || state.phase !== 'review' || startedConfirmFor.current === importSessionId) return
    startedConfirmFor.current = importSessionId
    funnelRef.current?.reviewed()
    setState({ phase: 'confirming', preview: state.preview })
    try {
      await runtime.apiClient.write(createConfirmPortfolioImportSessionEndpoint(importSessionId), { commit: () => undefined })
      const final = await pollUntil(importSessionId, (preview) => !CONFIRM_IN_FLIGHT_STATUSES.has(preview.status))
      if (funnelRef.current) recordPortfolioImportState(funnelRef.current, final)
      // `partial` committed some rows and failed others; the rows that failed ride along in
      // `rows.failed` for the result screen, and the imported ones must still refresh the portfolio.
      if (final.status === 'succeeded' || final.status === 'partial') {
        void queryClient.invalidateQueries({ predicate: (query) => isPortfolioTradeAffectedQuery(query.queryKey, runtime.epochId) })
        setState({ phase: 'succeeded', preview: final })
      } else {
        setState(failedImport(final))
        if (!TERMINAL_FAILURE_STATUSES.has(final.status)) funnelRef.current?.failed({ reason: 'unknown' })
      }
    } catch (error) {
      fail(error)
      recordRequestFailed(funnelRef.current, error, 'commit')
    }
  }, [fail, pollUntil, queryClient, runtime, state])

  /**
   * Sends every group's decision (a suggested listing, a ticker searched by hand, a holding already
   * in the portfolio, or a skip) in requests of at most the API's 100, then refetches the preview
   * so summary.canConfirm reflects the now-resolved groups. Only callable from the review phase; a
   * stale/absent session id or an empty list is a no-op rather than a request.
   */
  const resolveAssetGroups = useCallback(async (decisions: readonly PortfolioImportAssetMappingDecision[]) => {
    const importSessionId = sessionIdRef.current
    if (importSessionId === null || state.phase !== 'review' || decisions.length === 0) return
    setResolvingAssetGroups(true)
    try {
      for (const batch of decisionBatches(decisions)) {
        await runtime.apiClient.write(createConfirmPortfolioImportAssetMappingsEndpoint(importSessionId), {
          body: portfolioImportAssetMappingsWriteSchema.parse({ decisions: batch }),
          commit: () => undefined,
        })
      }
      funnelRef.current?.progressed()
      const preview = await runtime.apiClient.read(createPortfolioImportPreviewEndpoint(importSessionId))
      if (funnelRef.current) recordPortfolioImportState(funnelRef.current, preview)
      if (TERMINAL_FAILURE_STATUSES.has(preview.status)) {
        setState(failedImport(preview))
        return
      }
      setState({ phase: 'review', preview })
    } catch (error) {
      fail(error)
      recordRequestFailed(funnelRef.current, error, 'review')
    } finally {
      setResolvingAssetGroups(false)
    }
  }, [fail, runtime, state])

  const reset = useCallback(() => {
    sessionIdRef.current = null
    funnelRef.current = null
    setState({ phase: 'idle' })
  }, [])

  return { state, start, retryMatch, confirm, reset, resolveAssetGroups, resolvingAssetGroups }
}

/**
 * The portfolio's holdings as asset-review targets ("use an asset already in this portfolio"),
 * one per security, by symbol. Loaded only while a review needs them; a failed load just leaves
 * the option out.
 */
export function usePortfolioImportExistingAssets(portfolioId: number, enabled: boolean): readonly PortfolioImportExistingAsset[] {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('usePortfolioImportExistingAssets requires an authenticated runtime')
  const holdings = useQuery({
    queryKey: portfolioHoldingsKey(runtime.epochId, portfolioId),
    queryFn: () => runtime.apiClient.read(createPortfolioHoldingsEndpoint(portfolioId)),
    enabled,
    ...conservativePortfolioQueryOptions,
  })
  return useMemo(() => {
    const byAsset = new Map<number, PortfolioImportExistingAsset>()
    for (const holding of holdings.data?.holdings ?? []) {
      if (!byAsset.has(holding.financialAssetKey)) {
        byAsset.set(holding.financialAssetKey, { financialAssetId: holding.financialAssetKey, name: holding.financialAssetName, symbol: holding.financialAssetSymbol })
      }
    }
    return [...byAsset.values()].sort((left, right) => left.symbol.localeCompare(right.symbol))
  }, [holdings.data])
}
