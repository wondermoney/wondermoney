import { useCallback, useEffect, useRef, useState } from 'react'

import { type AnalyticsEventProperties, ImportFunnel } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import type { ColumnMatchProblem } from '@/features/imports/column-match-notice'
import { importFailureReason } from '@/features/imports/import-failure-analytics'
import { ApiError, isPostDispatchCancellation } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { canImportPreview, isStatementMappingComplete, keepPickedColumns } from './statement-mapping'
import {
  buildCreateTransactionImportSessionBody,
  createCancelTransactionImportEndpoint,
  createParseTransactionImportEndpoint,
  createPdfImportEndpoint,
  createStatementPreviewEndpoint,
  createTransactionImportSessionEndpoint,
  createTransactionImportUploadEndpoint,
  type StatementMapping,
  type StatementPreviewDto,
  type TransactionImportSessionDto,
} from './transaction-import-contract'
import { checkImportFile, columnlessImportFormat, decideUpload, type TransactionImportFileFormat } from './transaction-import-file'
import { keepTransactionImportFunnel } from './transaction-import-funnel'
import { uploadTransactionImportFile } from './transaction-import-upload'

export type TransactionImportFailure = 'demo' | 'read-only' | 'account-read-only' | 'access' | 'mfa' | 'cancelled' | 'network' | 'conflict' | 'rate-limited' | 'upload-failed' | 'unsupported-bank' | 'unknown-format' | 'pdf' | 'pdf-verify' | 'pdf-allowance' | 'pdf-size' | 'unsupported-type' | 'too-large' | 'empty' | 'no-columns' | 'too-many-columns' | 'too-many-rows' | 'unreadable' | 'general'

/** A statement read but not staged: how it reads, and the columns as the person last set them. */
export type TransactionImportColumnsPhase = Readonly<{
  phase: 'columns'
  fileName: string
  preview: StatementPreviewDto
  /** Absent when the bank's own parser read the file. */
  mapping: StatementMapping | undefined
  /** The columns as the file was matched: what `mapping` is while the person has changed nothing. */
  matched: StatementMapping | undefined
  /** `reading` the file again with other columns, `matching` its columns again, or `starting` the import. */
  busy: 'reading' | 'matching' | 'starting' | null
  /** Why the last `read`, `match` or `start` stopped; after a failed read the preview is not of these columns. */
  failure: Readonly<{ step: 'read' | 'match' | 'start'; reason: TransactionImportFailure }> | null
  /** Set while the columns are the person's to pick only because AI did not match them; `retryMatch` asks again. */
  unmatched: UnmatchedColumns | null
}>

export type UnmatchedColumns = Readonly<{
  problem: ColumnMatchProblem
  /** The columns the file was first read with, which tell what the person has picked since. */
  initial: StatementMapping | undefined
  /** This is the answer to a `retryMatch`. */
  retried: boolean
}>

export type TransactionImportPhase =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'reading' }
  | { phase: 'starting' }
  | TransactionImportColumnsPhase
  | { phase: 'staged'; session: TransactionImportSessionDto }
  | { phase: 'error'; reason: TransactionImportFailure }

export type TransactionImportFile = Readonly<{ uri: string; name: string; mimeType?: string; size?: number }>

/** The file once uploaded for an account. */
type UploadedFile = Readonly<{ accountId: number; fileName: string; format: TransactionImportFileFormat; key: string }>

/** How a failed import request reads to the person. A demo profile is read-only: its writes come back `demo-forbidden`. */
export function classifyTransactionImportFailure(error: unknown): TransactionImportFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (error.code === 'cancelled') return isPostDispatchCancellation(error) ? 'general' : 'cancelled'
  if (error.code === 'network') return 'network'
  // The session moved on under the request (it expired, or a commit already started).
  if (error.code === 'http' && error.status === 409) return 'conflict'
  if (error.code === 'http' && error.status === 429) return 'rate-limited'
  return 'general'
}

/** A failed read stands until a read or a match gets through: until then the preview is not of the columns shown. */
const failedRead = (columns: TransactionImportColumnsPhase) => (columns.failure?.step === 'read' ? columns.failure : null)

/** The preview answers 400 when it cannot open the file. */
function classifyReadFailure(error: unknown): TransactionImportFailure {
  switch (importFailureReason(error, 'read')) {
    case 'columns_not_found': return 'no-columns'
    case 'too_many_rows': return 'too-many-rows'
    case 'too_many_columns': return 'too-many-columns'
    case 'size_limit': return 'too-large'
    case 'unsupported_file': return 'unsupported-type'
    case 'storage': return 'upload-failed'
  }
  return error instanceof ApiError && error.code === 'http' && error.status === 400 ? 'unreadable' : classifyTransactionImportFailure(error)
}

/**
 * Mirrors web's import dialog up to its review: presigned upload (useCreateAccountTransactionsCsvUrl
 * -> S3 PUT); for a statement, its preview (usePreviewAccountCsvImport), whose columns the person
 * confirms or corrects; then the file staged as a session (useCreateTransactionImport), which
 * reads it into rows and waits. Nothing is written to the account until the person commits from
 * the review. OFX/QFX, QIF and CAMT.053 have no columns, so they are staged straight away, whether
 * their name says so or the preview finds it in their content. A file the app cannot import stops before any request, and an account whose format this build does not
 * know before any bytes are uploaded.
 *
 * Analytics: `import_started` once the file is chosen, `import_failed` with the step that stopped it
 * and why. The review sends the rest, `import_mapped` included: a staged file is not read yet.
 * Columns the file does not name are not a failure: the person picks them. Neither is a cancelled
 * request, nor a new try at matching them.
 */
export function useTransactionImport() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionImport requires an authenticated runtime')
  const [state, setState] = useState<TransactionImportPhase>({ phase: 'idle' })
  const uploadedRef = useRef<UploadedFile | null>(null)
  /** What analytics was told of the file chosen last. */
  const funnelRef = useRef<ImportFunnel | null>(null)
  // Nobody is asked for a rating after an import that stopped.
  const failure = state.phase === 'error' ? state.reason : state.phase === 'columns' ? state.failure?.reason ?? null : null
  useEffect(() => { if (failure !== null && failure !== 'cancelled') noteFailure() }, [failure])
  // Only the latest file, or read of it, may land: `reset` and a newer one leave the others behind.
  const sequenceRef = useRef(0)

  const guardAccess = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess])

  const readPreview = useCallback((uploaded: UploadedFile, mapping?: StatementMapping) => (
    runtime.apiClient.write(createStatementPreviewEndpoint(uploaded.accountId), {
      body: { key: uploaded.key, ...(mapping ? { mapping } : {}) },
      commit: () => undefined,
    })
  ), [runtime])

  const stage = useCallback(async (uploaded: UploadedFile, mapping?: StatementMapping): Promise<TransactionImportSessionDto> => {
    const { session } = await runtime.apiClient.write(createTransactionImportSessionEndpoint, {
      body: buildCreateTransactionImportSessionBody({ ...uploaded, mapping }),
      commit: () => undefined,
    })
    return session
  }, [runtime])

  /** Resolves with the staged session, or `null` when the import stopped or its columns need confirming (the state says which). */
  const start = useCallback(async (accountId: number, file: TransactionImportFile): Promise<TransactionImportSessionDto | null> => {
    const sequence = ++sequenceRef.current
    const current = () => sequence === sequenceRef.current
    const check = checkImportFile(file)
    const format = check.ok ? check.format : 'statement'
    const funnel = new ImportFunnel({ kind: 'transactions', format, send: captureAnalyticsEvent })
    let phase: AnalyticsEventProperties<'import_failed'>['phase'] = 'presign'
    /** The app refuses the file itself, so no request failed. */
    const refuse = (reason: TransactionImportFailure) => {
      if (!current()) return null
      setState({ phase: 'error', reason })
      funnel.failed({ step: 'upload', reason: reason === 'too-large' ? 'size_limit' : reason === 'empty' ? 'empty_file' : 'unsupported_file' })
      return null
    }
    const stop = (reason: TransactionImportFailure, error: unknown) => {
      if (!current()) return null
      guardAccess(error)
      setState({ phase: 'error', reason })
      if (reason !== 'cancelled') funnel.failed({ phase, reason: importFailureReason(error, phase ?? 'read') })
      return null
    }
    uploadedRef.current = null
    funnelRef.current = funnel
    funnel.started()
    if (!check.ok) return refuse(check.reason)
    setState({ phase: 'uploading' })
    let uploaded: UploadedFile
    try {
      const upload = await runtime.apiClient.write(createTransactionImportUploadEndpoint(accountId), { commit: () => undefined })
      const decision = decideUpload(upload)
      if (decision.action === 'stop') return refuse(decision.reason)
      phase = 'file_put'
      try {
        await uploadTransactionImportFile(file.uri, upload.presignedUrl)
      } catch (error) {
        return stop('upload-failed', error)
      }
      uploaded = { accountId, fileName: file.name, format, key: upload.key }
    } catch (error) {
      return stop(classifyTransactionImportFailure(error), error)
    }
    if (!current()) return null

    let staged = uploaded
    if (format === 'statement') {
      funnel.moveTo('read')
      phase = undefined
      setState({ phase: 'reading' })
      try {
        const preview = await readPreview(uploaded)
        if (!current()) return null
        const ownFormat = columnlessImportFormat(preview.format)
        if (!ownFormat) {
          uploadedRef.current = uploaded
          // Its columns are fixed, so none can be picked to get a row out of it.
          if (preview.source === 'bank' && !canImportPreview(preview, undefined)) funnel.failed({ reason: preview.invalidRows > 0 ? 'rows_rejected' : 'empty_file' })
          const { aiNotUsedReason: problem, mapping } = preview
          setState({ phase: 'columns', fileName: file.name, preview, mapping, matched: mapping, busy: null, failure: null, unmatched: problem ? { problem, initial: mapping, retried: false } : null })
          return null
        }
        staged = { ...uploaded, format: ownFormat }
        funnel.readAs(ownFormat)
      } catch (error) {
        return stop(classifyReadFailure(error), error)
      }
    }

    funnel.moveTo('read')
    phase = 'import_start'
    setState({ phase: 'starting' })
    try {
      const session = await stage(staged)
      if (!current()) return null
      keepTransactionImportFunnel(session.id, funnel)
      setState({ phase: 'staged', session })
      return session
    } catch (error) {
      return stop(classifyTransactionImportFailure(error), error)
    }
  }, [guardAccess, readPreview, runtime, stage])

  // Choosing a PDF is separate from agreeing to send it. A local refusal has no request phase.
  const selectPdf = (size: number, maxBytes: number) => {
    const funnel = new ImportFunnel({ kind: 'transactions', format: 'pdf', send: captureAnalyticsEvent })
    funnelRef.current = funnel
    funnel.started()
    if (size <= 0 || size > maxBytes) funnel.failed({ step: 'upload', reason: size <= 0 ? 'empty_file' : 'size_limit' })
  }

  // Only after the person agrees to send the PDF pages to the server's AI provider.
  const pdfInFlight = useRef(false)
  const startPdf = async (accountId: number, file: TransactionImportFile & { size: number }): Promise<TransactionImportSessionDto | null> => {
    if (pdfInFlight.current) return null
    pdfInFlight.current = true
    const sequence = ++sequenceRef.current
    const funnel = funnelRef.current
    setState({ phase: 'uploading' })
    let phase: 'presign' | 'file_put' | 'import_start' = 'presign'
    let waitingId: string | undefined
    try {
      const { session } = await runtime.apiClient.write(createPdfImportEndpoint, {
        body: { accountId, contentLength: file.size, fileName: file.name.slice(0, 2048) },
        commit: () => undefined,
      })
      waitingId = session.id
      phase = 'file_put'
      if (!session.upload) throw new ApiError('http', 503)
      await uploadTransactionImportFile(file.uri, session.upload.url, 'application/pdf')
      phase = 'import_start'
      const parsed = await runtime.apiClient.write(createParseTransactionImportEndpoint(session.id), { body: {}, commit: () => undefined })
      if (sequence !== sequenceRef.current) return null
      if (funnel) {
        funnel.moveTo('read')
        keepTransactionImportFunnel(session.id, funnel)
      }
      setState({ phase: 'staged', session: parsed.session })
      return parsed.session
    } catch (error) {
      // As on web, close an upload that did not start reading. A failed cleanup expires on the server.
      if (waitingId) void runtime.apiClient.write(createCancelTransactionImportEndpoint(waitingId), { commit: () => undefined }).catch(() => undefined)
      if (sequence !== sequenceRef.current) return null
      guardAccess(error)
      const reason = importFailureReason(error, phase)
      funnel?.failed({ step: 'upload', phase, reason })
      setState({ phase: 'error', reason: reason === 'verification_required' ? 'pdf-verify'
        : reason === 'allowance_exhausted' ? 'pdf-allowance'
        : reason === 'size_limit' ? 'pdf-size'
        : phase === 'file_put' ? 'upload-failed' : classifyTransactionImportFailure(error) })
      return null
    } finally {
      pdfInFlight.current = false
    }
  }

  const columns = state.phase === 'columns' ? state : null

  /** Reads the file again with `mapping`, once it names every column the import needs. */
  const readWith = useCallback(async (from: TransactionImportColumnsPhase, mapping: StatementMapping | undefined): Promise<void> => {
    const uploaded = uploadedRef.current
    if (!uploaded || from.busy) return
    if (!isStatementMappingComplete(mapping)) {
      setState({ ...from, mapping, failure: failedRead(from) })
      return
    }
    const sequence = ++sequenceRef.current
    setState({ ...from, mapping, busy: 'reading', failure: null })
    try {
      const preview = await readPreview(uploaded, mapping)
      if (sequence !== sequenceRef.current) return
      funnelRef.current?.progressed()
      setState({ ...from, mapping, preview, busy: null, failure: null })
    } catch (error) {
      if (sequence !== sequenceRef.current) return
      guardAccess(error)
      const reason = classifyReadFailure(error)
      setState({ ...from, mapping, busy: null, failure: { step: 'read', reason } })
      if (reason !== 'cancelled') funnelRef.current?.failed({ step: 'read', reason: importFailureReason(error, 'read') })
    }
  }, [guardAccess, readPreview])

  const changeMapping = useCallback(async (mapping: StatementMapping): Promise<void> => {
    if (columns) await readWith(columns, mapping)
  }, [columns, readWith])

  const retryRead = useCallback(async (): Promise<void> => {
    if (columns) await readWith(columns, columns.mapping)
  }, [columns, readWith])

  /**
   * Asks for the columns again on the file already uploaded. What the person picked meanwhile stays,
   * and a try that finds none can be repeated. Once there is a match it is kept, whatever happens to
   * the read that follows.
   */
  const retryMatch = useCallback(async (): Promise<void> => {
    const uploaded = uploadedRef.current
    if (!columns || columns.busy || !columns.unmatched || !uploaded) return
    const { unmatched } = columns
    const sequence = ++sequenceRef.current
    setState({ ...columns, busy: 'matching', failure: failedRead(columns) })
    let match: StatementPreviewDto
    try {
      match = await readPreview(uploaded)
    } catch (error) {
      if (sequence !== sequenceRef.current) return
      guardAccess(error)
      const reason = classifyTransactionImportFailure(error)
      if (reason === 'cancelled') setState({ ...columns, busy: null, failure: failedRead(columns) })
      // Too many tries: what stands in the way of the match is still what it was.
      else if (reason === 'rate-limited') setState({ ...columns, busy: null, failure: { step: failedRead(columns) ? 'read' : 'match', reason } })
      else setState({ ...columns, busy: null, failure: failedRead(columns), unmatched: { ...unmatched, problem: 'match_failed', retried: true } })
      return
    }
    if (sequence !== sequenceRef.current) return
    if (match.source === 'none') {
      setState({ ...columns, busy: null, failure: failedRead(columns), unmatched: { ...unmatched, problem: match.aiNotUsedReason ?? 'match_failed', retried: true } })
      return
    }
    const mapping = match.mapping && columns.mapping && unmatched.initial ? keepPickedColumns(unmatched.initial, columns.mapping, match.mapping) : match.mapping
    const matched = match.mapping && unmatched.initial ? keepPickedColumns(unmatched.initial, unmatched.initial, match.mapping) : match.mapping
    if (mapping === match.mapping) {
      setState({ ...columns, preview: match, mapping, matched, busy: null, failure: null, unmatched: null })
      return
    }
    // Read with the person's columns among the match's; without that, nothing of the match is shown as read.
    await readWith({ ...columns, matched, preview: { ...columns.preview, headers: match.headers }, busy: null, failure: null, unmatched: null }, mapping)
  }, [columns, guardAccess, readPreview, readWith])

  /** Stages the statement as previewed. Resolves with the session, or `null` when that failed: the columns stay to try again. */
  const confirmColumns = useCallback(async (): Promise<TransactionImportSessionDto | null> => {
    const uploaded = uploadedRef.current
    if (!columns || columns.busy || !uploaded || failedRead(columns) || !canImportPreview(columns.preview, columns.mapping)) return null
    const sequence = ++sequenceRef.current
    setState({ ...columns, busy: 'starting', failure: null })
    try {
      // The bank's own parser needs no columns; any other file reads as previewed.
      const session = await stage(uploaded, columns.preview.source === 'bank' ? undefined : columns.mapping)
      if (sequence !== sequenceRef.current) return null
      if (funnelRef.current) keepTransactionImportFunnel(session.id, funnelRef.current)
      setState({ phase: 'staged', session })
      return session
    } catch (error) {
      if (sequence !== sequenceRef.current) return null
      guardAccess(error)
      const reason = classifyTransactionImportFailure(error)
      setState({ ...columns, busy: null, failure: { step: 'start', reason } })
      if (reason !== 'cancelled') funnelRef.current?.failed({ step: 'read', phase: 'import_start', reason: importFailureReason(error, 'import_start') })
      return null
    }
  }, [columns, guardAccess, stage])

  const reset = useCallback(() => {
    sequenceRef.current += 1
    uploadedRef.current = null
    funnelRef.current = null
    setState({ phase: 'idle' })
  }, [])

  return { state, start, selectPdf, startPdf, changeMapping, retryRead, retryMatch, confirmColumns, reset }
}
