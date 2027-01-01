import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { type AnalyticsEventProperties, ImportFunnel, recordPortfolioImportState } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { AiNotUsedReason } from '@/features/imports/ai-not-used-reason'
import type { ColumnMatchProblem } from '@/features/imports/column-match-notice'
import { importFailureReason } from '@/features/imports/import-failure-analytics'
import { ApiError, isPostDispatchCancellation, isUnsentWrite, keepsLastRead, mayHaveBeenSaved } from '@/lib/api/errors'
import { rememberImportedData } from '@/lib/rating/rating-record'
import { noteFailure } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { decisionBatches, type PortfolioImportExistingAsset, type UnknownImportTicker } from './portfolio-import-asset-review-view-model'
import type { PortfolioImportColumnsWrite } from './portfolio-import-columns'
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
  type PortfolioImportColumnMappingWrite,
  type PortfolioImportPreviewDto,
  portfolioImportAssetMappingsWriteSchema,
} from './portfolio-import-contract'
import { uploadPortfolioImportFile } from './portfolio-import-upload'
import { createPortfolioHoldingsEndpoint } from './portfolios-contract'
import { isPortfolioTradeAffectedQuery, portfolioHoldingsKey } from './query-keys'
import { conservativePortfolioQueryOptions } from './query-state'

export type PortfolioImportFailure = 'picker' | 'empty' | 'unsupported' | 'large' | 'timeout' | 'preview-recover' | 'parse-error-description' | 'commitPending' | 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'network' | 'upload-failed' | 'unmapped-columns' | 'processing-failed' | 'reader-busy' | 'general'

export type PortfolioImportPhase =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'parsing' }
  | { phase: 'mapping' }
  | {
      phase: 'columns'
      columns: string[]
      canAskAi: boolean
      initial?: PortfolioImportColumnMappingWrite
      /** The mapping as the file was matched; `initial` is the person's own once the API refused it. */
      matched?: PortfolioImportColumnMappingWrite
      matchProblem?: ColumnMatchProblem
      invalid?: boolean
      /** The last save never left the phone. */
      unsent?: boolean
      matchRetried?: boolean
    }
  | {
      phase: 'review'
      preview: PortfolioImportPreviewDto
      /** The last confirm, or the last save of matched assets, never left the phone. */
      unsent?: boolean
      /** The preview the assets on the page were chosen for, when a part of them was saved since. */
      chosenFor?: PortfolioImportPreviewDto
      /** What the last asset review could not save. */
      unknownTickers?: readonly UnknownImportTicker[]
    }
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

export type PortfolioImportFile = Readonly<{ uri: string; name: string; size?: number }>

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
  if (preview.status === 'cancelled') return { phase: 'failed', reason: 'cancelled' }
  if (preview.summary.failureClass === 'empty_file') return { phase: 'failed', reason: 'empty' }
  if (['size_limit', 'too_many_rows'].includes(preview.summary.failureClass ?? '')) return { phase: 'failed', reason: 'large' }
  if (['unsupported_file', 'unreadable', 'columns_not_found'].includes(preview.summary.failureClass ?? '')) return { phase: 'failed', reason: 'unsupported' }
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

// Native uploads and a single offline request can outlive the poll budget.
async function bounded<T>(request: Promise<T>, ms = 60_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PollingTimedOutError()), ms)
    })])
  } finally {
    clearTimeout(timer)
  }
}

type ImportStop = AnalyticsEventProperties<'import_failed'>
/** The request in flight: what it was for decides how its refusal reads. */
type ImportRequest = Parameters<typeof importFailureReason>[1]

/** `import_failed` at the import's current step, unless the person cancelled the request. */
function recordRequestFailed(funnel: ImportFunnel | null, error: unknown, at: ImportRequest) {
  if (classifyFailure(error) === 'cancelled') { funnel?.cancelled(); return }
  const phase: ImportStop['phase'] = at === 'presign' || at === 'file_put' || at === 'import_start' ? at : undefined
  funnel?.failed({ phase, reason: error instanceof PollingTimedOutError ? 'timeout' : importFailureReason(error, at) })
}

const UNMATCHED_REASONS: Readonly<Record<AiNotUsedReason, NonNullable<ImportStop['reason']>>> = {
  ai_allowance_exhausted: 'allowance_exhausted',
  email_verification_required: 'verification_required',
}

/**
 * Mirrors web's create-session -> presigned-upload -> parse -> column-mapping -> asset review ->
 * confirm flow. A known layout goes to review. A generic suggestion, or a file with only
 * headers to go on, leaves the choice of trade fields to the importer.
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
  /** The import whose review was counted: a confirm that never left the phone is tried again, not reviewed again. */
  const reviewedRun = useRef<ImportFunnel | null>(null)
  const pending = useRef<ImportFunnel | null>(null)
  useEffect(() => () => { funnelRef.current = null }, [])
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
    const run = funnelRef.current
    for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
      if (run !== funnelRef.current) throw new ApiError('cancelled')
      const preview = await bounded(runtime.apiClient.read(createPortfolioImportPreviewEndpoint(importSessionId)))
      if (run !== funnelRef.current) throw new ApiError('cancelled')
      if (isDone(preview)) return preview
      await wait(pollIntervalMs)
    }
    throw new PollingTimedOutError()
  }, [maxPollAttempts, pollIntervalMs, runtime, wait])

  // A suggestion from a saved mapping or the column names is accepted like one from the model.
  // An older API refused the whole route without AI (501 with no provider, 403 `feature_disabled`
  // for a person who hid AI); that is no suggestion to auto-accept, so it reads as columns this
  // app cannot map, not as a failed request or a lost session.
  const suggestColumnMapping = useCallback(async (importSessionId: number, allowAi: boolean) => {
    try {
      return await bounded(runtime.apiClient.write(createSuggestPortfolioImportColumnMappingEndpoint(importSessionId), { body: allowAi ? { allowAi: true } : {}, commit: () => undefined }))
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

  const saveColumns = useCallback(async (id: number, run: ImportFunnel, body: PortfolioImportColumnMappingWrite) => {
    await bounded(runtime.apiClient.write(createConfirmPortfolioImportColumnMappingEndpoint(id), { body, commit: () => undefined }))
    if (funnelRef.current !== run) return
    const preview = await bounded(runtime.apiClient.read(createPortfolioImportPreviewEndpoint(id)))
    if (funnelRef.current !== run) return
    recordPortfolioImportState(run, preview)
    setState(REVIEWABLE_STATUSES.has(preview.status) ? { phase: 'review', preview } : failedImport(preview))
  }, [runtime])

  const match = useCallback(async (id: number, run: ImportFunnel, canAskAi: boolean, retry?: Extract<PortfolioImportPhase, { phase: 'columns' | 'failed' }>) => {
    setState({ phase: 'mapping' })
    const suggestion = await suggestColumnMapping(id, !!retry)
    if (funnelRef.current !== run) return
    const initial = suggestion?.columnMapping && columnMappingWriteFromSuggestion(suggestion.columnMapping)
    const columns = suggestion?.columns ?? (retry?.phase === 'columns' ? retry.columns : [])
    if (suggestion?.columns && columns.length < 2 && !initial) {
      setState({ phase: 'failed', reason: 'unsupported' })
      run.failed({ reason: 'columns_not_found' })
      return
    }
    if (columns.length >= 2 || (initial && suggestion?.mappingSource === 'llm')) {
      // Never silently accept a model's trade direction or currency.
      setState({
        phase: 'columns', initial, matched: initial, canAskAi: canAskAi && !initial,
        columns: columns.length ? columns : Object.values(initial?.columnMapping ?? {}).filter((v): v is string => !!v),
        matchRetried: retry?.matchProblem !== undefined,
        matchProblem: suggestion?.aiNotUsedReason ?? (retry && !initial ? 'match_failed' : undefined),
      })
      return
    }
    if (!initial) {
      const matchProblem = suggestion?.aiNotUsedReason
      setState({ phase: 'failed', reason: 'unmapped-columns', matchProblem: matchProblem ?? (retry ? 'match_failed' : undefined), matchRetried: retry ? true : undefined })
      if (!retry) run.failed({ reason: matchProblem ? UNMATCHED_REASONS[matchProblem] : 'columns_not_found' })
      return
    }
    await saveColumns(id, run, initial)
  }, [saveColumns, suggestColumnMapping])

  const readPreview = useCallback(async (id: number, run: ImportFunnel, trigger: boolean) => {
    let at: ImportRequest = trigger ? 'import_start' : 'review'
    setState({ phase: 'parsing' })
    try {
      if (trigger) await bounded(runtime.apiClient.write(createTriggerPortfolioImportParseEndpoint(id), { commit: () => undefined }))
      if (funnelRef.current !== run) return
      at = 'review'
      const parsed = await pollUntil(id, (preview) => !PARSE_IN_FLIGHT_STATUSES.has(preview.status))
      if (funnelRef.current !== run) return
      recordPortfolioImportState(run, parsed)
      if (REVIEWABLE_STATUSES.has(parsed.status)) {
        setState({ phase: 'review', preview: parsed })
      } else if (parsed.status === 'needs_column_mapping') {
        // An older server may invoke AI for any suggestion request.
        if (parsed.aiMappingAvailable === undefined) {
          setState({ phase: 'columns', columns: [], canAskAi: true })
          return
        }
        at = 'mapping'
        await match(id, run, parsed.aiMappingAvailable)
      } else {
        setState(failedImport(parsed))
        if (!TERMINAL_FAILURE_STATUSES.has(parsed.status)) run.failed({ reason: 'unknown' })
      }
    } catch (error) {
      if (funnelRef.current !== run) return
      const reason = classifyFailure(error)
      if (reason === 'network' || reason === 'general') {
        setState({ phase: 'failed', reason: at === 'import_start' ? 'parse-error-description' : error instanceof PollingTimedOutError ? 'timeout' : 'preview-recover' })
      } else fail(error)
      recordRequestFailed(run, error, at)
    } finally {
      if (pending.current === run) pending.current = null
    }
  }, [fail, match, pollUntil, runtime])

  const start = useCallback(async (file: PortfolioImportFile) => {
    if (pending.current || state.phase !== 'idle') return
    const run = new ImportFunnel({ kind: 'portfolio', format: 'broker_csv', send: captureAnalyticsEvent })
    funnelRef.current = run
    run.started()
    if (file.size === 0 || (/\.[^.]+$/.test(file.name) && !/\.(csv|xlsx?)$/i.test(file.name))) {
      run.ended(file.size === 0 ? 'empty_file' : 'unsupported_file')
      setState({ phase: 'failed', reason: file.size === 0 ? 'empty' : 'unsupported' })
      return
    }
    pending.current = run
    setState({ phase: 'uploading' })
    let at: ImportRequest = 'presign'
    try {
      const session = await bounded(runtime.apiClient.write(createPortfolioImportSessionEndpoint(portfolioId), {
        body: { mode: 'review' }, commit: () => undefined,
      }))
      if (funnelRef.current !== run) return
      if (file.size !== undefined && file.size > session.maxUploadSizeBytes) {
        run.ended('size_limit')
        setState({ phase: 'failed', reason: 'large' })
        return
      }
      sessionIdRef.current = session.importSessionId
      at = 'file_put'
      await bounded(uploadPortfolioImportFile(file.uri, session.uploadUrl, session.uploadHeaders), 120_000)
      if (funnelRef.current !== run) return
      run.moveTo('read')
      await readPreview(session.importSessionId, run, true)
    } catch (error) {
      if (funnelRef.current !== run) return
      if (at === 'file_put') setState({ phase: 'failed', reason: 'upload-failed' })
      else fail(error)
      recordRequestFailed(run, error, at)
    } finally {
      if (pending.current === run) pending.current = null
    }
  }, [fail, portfolioId, readPreview, runtime, state.phase])

  const retryPreview = useCallback(async () => {
    const id = sessionIdRef.current
    const run = funnelRef.current
    if (!id || !run || pending.current || state.phase !== 'failed' || !['parse-error-description', 'timeout', 'preview-recover'].includes(state.reason)) return
    pending.current = run
    await readPreview(id, run, state.reason === 'parse-error-description')
  }, [readPreview, state])

  const retryMatch = useCallback(async () => {
    const id = sessionIdRef.current
    const run = funnelRef.current
    if (!id || !run || pending.current) return
    if (!(state.phase === 'failed' && state.matchProblem) && !(state.phase === 'columns' && state.canAskAi)) return
    pending.current = run
    // Asking is offered only while no column is chosen, so none is when it fails.
    const asked = state.phase === 'columns' ? { ...state, initial: undefined, invalid: undefined, unsent: undefined } : state
    try {
      await match(id, run, true, asked)
    } catch (error) {
      if (funnelRef.current !== run) return
      const failure = classifyFailure(error)
      if (failure === 'network' || failure === 'general') {
        setState({ ...asked, matchProblem: 'match_failed', matchRetried: true })
      } else if (failure === 'cancelled') setState(asked)
      else fail(error)
    } finally {
      if (pending.current === run) pending.current = null
    }
  }, [fail, match, state])

  const submitColumns = useCallback(async (columns: PortfolioImportColumnsWrite) => {
    const id = sessionIdRef.current
    const run = funnelRef.current
    if (!id || !run || pending.current || state.phase !== 'columns') return
    pending.current = run
    setState({ phase: 'mapping' })
    // What was chosen replaces the suggestion's columns, fixed values and directions. Only its layout
    // and formatting rules stay: a sign rule in them is the model's guess, which nobody was shown.
    const { layout, transformations } = state.initial ?? {}
    const body = {
      ...columns,
      layout,
      transformations: transformations && {
        dateFormat: transformations.dateFormat,
        decimalSeparator: transformations.decimalSeparator,
        thousandsSeparator: transformations.thousandsSeparator,
      },
    }
    try {
      await saveColumns(id, run, body)
    } catch (error) {
      if (funnelRef.current !== run) return
      if (error instanceof ApiError && error.status === 400) setState({ ...state, initial: body, invalid: true, unsent: undefined })
      else if (isUnsentWrite(error)) setState({ ...state, initial: body, invalid: undefined, unsent: true })
      else if (['general', 'network'].includes(classifyFailure(error))) setState({ phase: 'failed', reason: 'preview-recover' })
      else fail(error)
      recordRequestFailed(run, error, 'mapping')
    } finally {
      if (pending.current === run) pending.current = null
    }
  }, [fail, saveColumns, state])

  const confirm = useCallback(async () => {
    const importSessionId = sessionIdRef.current
    if (importSessionId === null || state.phase !== 'review' || !state.preview.summary.canConfirm || resolvingAssetGroups || startedConfirmFor.current === importSessionId) return
    startedConfirmFor.current = importSessionId
    if (reviewedRun.current !== funnelRef.current) funnelRef.current?.reviewed()
    reviewedRun.current = funnelRef.current
    setState({ phase: 'confirming', preview: state.preview })
    try {
      await bounded(runtime.apiClient.write(createConfirmPortfolioImportSessionEndpoint(importSessionId), { commit: () => undefined }))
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
      if (isUnsentWrite(error)) {
        startedConfirmFor.current = null
        setState({ phase: 'review', preview: state.preview, unsent: true })
      } else if (['general', 'network'].includes(classifyFailure(error))) setState({ phase: 'failed', reason: 'commitPending' })
      else fail(error)
      recordRequestFailed(funnelRef.current, error, 'commit')
    }
  }, [fail, pollUntil, queryClient, resolvingAssetGroups, runtime, state])

  /**
   * Sends every group's decision (a suggested listing, a ticker searched by hand, a holding already
   * in the portfolio, or a skip) in requests of at most the API's 100, then refetches the preview
   * so summary.canConfirm reflects the now-resolved groups. Only callable from the review phase; a
   * stale/absent session id or an empty list is a no-op rather than a request.
   *
   * A request that never left the phone keeps the review and its choices. When earlier ones were
   * saved it shows what is left. If that can't be read, it stays whole: the API takes a decision again.
   *
   * A save without an answer may have arrived: the same preview can be checked again. So it can with
   * every decision saved and only the preview unread.
   *
   * A server without market data refuses a whole request over one ticker it doesn't know, without
   * saying which: the tickers are then sent one at a time, so that the known ones are saved.
   */
  const resolveAssetGroups = useCallback(async (decisions: readonly PortfolioImportAssetMappingDecision[]) => {
    const importSessionId = sessionIdRef.current
    if (importSessionId === null || state.phase !== 'review' || decisions.length === 0) return
    const { chosenFor = state.preview, preview: shown } = state
    const showReview = (preview: PortfolioImportPreviewDto, kept?: Pick<typeof state, 'chosenFor' | 'unknownTickers' | 'unsent'>) => {
      if (funnelRef.current) recordPortfolioImportState(funnelRef.current, preview)
      setState(TERMINAL_FAILURE_STATUSES.has(preview.status) ? failedImport(preview) : { phase: 'review', preview, ...kept })
    }
    const readReview = () => runtime.apiClient.read(createPortfolioImportPreviewEndpoint(importSessionId))
    setState({ phase: 'review', preview: shown, chosenFor })
    setResolvingAssetGroups(true)
    let partSaved = false
    let allSaved = false
    const unknownTickers: UnknownImportTicker[] = []
    const save = async (batch: readonly PortfolioImportAssetMappingDecision[]): Promise<void> => {
      try {
        await runtime.apiClient.write(createConfirmPortfolioImportAssetMappingsEndpoint(importSessionId), {
          body: portfolioImportAssetMappingsWriteSchema.parse({ decisions: batch }),
          commit: () => undefined,
        })
        partSaved = true
      } catch (error) {
        const tickers = batch.filter((decision) => decision.action === 'use_external_symbol')
        if (!(error instanceof ApiError) || error.status !== 501 || tickers.length === 0) throw error
        if (batch.length === 1) {
          unknownTickers.push(...tickers.map(({ groupId, symbol }) => ({ groupId, symbol })))
          return
        }
        const others = batch.filter((decision) => decision.action !== 'use_external_symbol')
        if (others.length > 0) await save(others)
        for (const ticker of tickers) await save([ticker])
      }
    }
    try {
      for (const batch of decisionBatches(decisions)) await save(batch)
      allSaved = true
      if (unknownTickers.length > 0) funnelRef.current?.failed({ reason: 'feature_disabled', step: 'review' })
      else funnelRef.current?.progressed()
      showReview(await readReview(), unknownTickers.length > 0 ? { unknownTickers } : undefined)
    } catch (error) {
      recordRequestFailed(funnelRef.current, error, 'review')
      if (allSaved ? keepsLastRead(error) && classifyFailure(error) !== 'cancelled' : mayHaveBeenSaved(error)) { setState({ phase: 'failed', reason: 'preview-recover' }); return }
      if (!isUnsentWrite(error)) { fail(error); return }
      try {
        showReview(partSaved ? await readReview() : shown, { chosenFor, unsent: true })
      } catch (readError) {
        if (keepsLastRead(readError)) showReview(shown, { chosenFor, unsent: true })
        else fail(readError)
      }
    } finally {
      setResolvingAssetGroups(false)
    }
  }, [fail, runtime, state])

  const reset = useCallback(() => {
    funnelRef.current?.cancelled()
    pending.current = null
    sessionIdRef.current = null
    funnelRef.current = null
    setState({ phase: 'idle' })
  }, [])

  const pickerFailed = () => setState({ phase: 'failed', reason: 'picker' })
  return { state, start, retryPreview, retryMatch, submitColumns, pickerFailed, confirm, reset, resolveAssetGroups, resolvingAssetGroups }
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
