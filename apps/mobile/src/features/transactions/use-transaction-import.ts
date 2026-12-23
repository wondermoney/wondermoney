import { useCallback, useRef, useState } from 'react'

import { analyticsImportFormat, type AnalyticsEventProperties } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { importFailureReason } from './import-failure-analytics'
import { isStatementMappingComplete } from './statement-mapping'
import {
  buildCreateTransactionImportSessionBody,
  createStatementPreviewEndpoint,
  createTransactionImportSessionEndpoint,
  createTransactionImportUploadEndpoint,
  type StatementMapping,
  type StatementPreviewDto,
  type TransactionImportSessionDto,
} from './transaction-import-contract'
import { checkImportFile, decideUpload, type TransactionImportFileFormat } from './transaction-import-file'
import { uploadTransactionImportFile } from './transaction-import-upload'

export type TransactionImportFailure = 'demo' | 'read-only' | 'account-read-only' | 'access' | 'mfa' | 'cancelled' | 'network' | 'conflict' | 'rate-limited' | 'upload-failed' | 'unsupported-bank' | 'unknown-format' | 'pdf' | 'unsupported-type' | 'too-large' | 'unreadable' | 'general'

/** A statement read but not staged: how it reads, and the columns as the person last set them. */
export type TransactionImportColumnsPhase = Readonly<{
  phase: 'columns'
  fileName: string
  preview: StatementPreviewDto
  /** Absent when the bank's own parser read the file. */
  mapping: StatementMapping | undefined
  /** `reading` the file again with other columns, or `starting` the import. */
  busy: 'reading' | 'starting' | null
  /** Why the last `read` or `start` stopped; after a failed read the preview is not of these columns. */
  failure: Readonly<{ step: 'read' | 'start'; reason: TransactionImportFailure }> | null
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

/** The preview answers 400 when it cannot open the file. */
function classifyReadFailure(error: unknown): TransactionImportFailure {
  return error instanceof ApiError && error.code === 'http' && error.status === 400 ? 'unreadable' : classifyTransactionImportFailure(error)
}

/**
 * Mirrors web's import dialog up to its review: presigned upload (useCreateAccountTransactionsCsvUrl
 * -> S3 PUT); for a statement, its preview (usePreviewAccountCsvImport), whose columns the person
 * confirms or corrects; then the file staged as a session (useCreateTransactionImport), which
 * reads it into rows and waits. Nothing is written to the account until the person commits from
 * the review. OFX/QFX, QIF and CAMT.053 have no columns, so they are staged straight away. A file
 * the app cannot import stops before any request, and an account whose format this build does not
 * know before any bytes are uploaded.
 *
 * Analytics: `import_started` once the file is chosen, `import_mapped` once it is staged for
 * review, `import_failed` with the step that stopped it. Columns the file does not name are not a
 * failure: the person picks them. Neither is a cancelled request.
 */
export function useTransactionImport() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionImport requires an authenticated runtime')
  const [state, setState] = useState<TransactionImportPhase>({ phase: 'idle' })
  const uploadedRef = useRef<UploadedFile | null>(null)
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
    captureAnalyticsEvent('import_mapped', { kind: 'transactions', format: analyticsImportFormat(session.format) ?? uploaded.format })
    return session
  }, [runtime])

  /** Resolves with the staged session, or `null` when the import stopped or its columns need confirming (the state says which). */
  const start = useCallback(async (accountId: number, file: TransactionImportFile): Promise<TransactionImportSessionDto | null> => {
    const sequence = ++sequenceRef.current
    const current = () => sequence === sequenceRef.current
    const check = checkImportFile(file)
    const format = check.ok ? check.format : 'statement'
    let at: Pick<AnalyticsEventProperties<'import_failed'>, 'phase' | 'step'> = { step: 'upload', phase: 'presign' }
    const stop = (reason: TransactionImportFailure, error?: unknown) => {
      if (!current()) return null
      guardAccess(error)
      setState({ phase: 'error', reason })
      if (reason !== 'cancelled') captureAnalyticsEvent('import_failed', { kind: 'transactions', format, ...at, ...(at.phase ? { reason: importFailureReason(error, at.phase) } : {}) })
      return null
    }
    uploadedRef.current = null
    captureAnalyticsEvent('import_started', { kind: 'transactions', format })
    if (!check.ok) {
      at = { step: 'upload' }
      return stop(check.reason)
    }
    setState({ phase: 'uploading' })
    let uploaded: UploadedFile
    try {
      const upload = await runtime.apiClient.write(createTransactionImportUploadEndpoint(accountId), { commit: () => undefined })
      const decision = decideUpload(upload)
      if (decision.action === 'stop') return stop(decision.reason)
      at = { step: 'upload', phase: 'file_put' }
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

    if (format === 'statement') {
      at = { step: 'read' }
      setState({ phase: 'reading' })
      try {
        const preview = await readPreview(uploaded)
        if (!current()) return null
        uploadedRef.current = uploaded
        setState({ phase: 'columns', fileName: file.name, preview, mapping: preview.mapping, busy: null, failure: null })
      } catch (error) {
        return stop(classifyReadFailure(error), error)
      }
      return null
    }

    at = { step: 'read', phase: 'import_start' }
    setState({ phase: 'starting' })
    try {
      const session = await stage(uploaded)
      if (!current()) return null
      setState({ phase: 'staged', session })
      return session
    } catch (error) {
      return stop(classifyTransactionImportFailure(error), error)
    }
  }, [guardAccess, readPreview, runtime, stage])

  const columns = state.phase === 'columns' ? state : null

  /** Reads the file again with `mapping`, once it names every column the import needs. */
  const readWith = useCallback(async (from: TransactionImportColumnsPhase, mapping: StatementMapping | undefined): Promise<void> => {
    const uploaded = uploadedRef.current
    if (!uploaded || from.busy) return
    if (!isStatementMappingComplete(mapping)) {
      setState({ ...from, mapping })
      return
    }
    const sequence = ++sequenceRef.current
    setState({ ...from, mapping, busy: 'reading', failure: null })
    try {
      const preview = await readPreview(uploaded, mapping)
      if (sequence === sequenceRef.current) setState({ ...from, mapping, preview, busy: null, failure: null })
    } catch (error) {
      if (sequence !== sequenceRef.current) return
      guardAccess(error)
      const reason = classifyReadFailure(error)
      setState({ ...from, mapping, busy: null, failure: { step: 'read', reason } })
      if (reason !== 'cancelled') captureAnalyticsEvent('import_failed', { kind: 'transactions', format: uploaded.format, step: 'read' })
    }
  }, [guardAccess, readPreview])

  const changeMapping = useCallback(async (mapping: StatementMapping): Promise<void> => {
    if (columns) await readWith(columns, mapping)
  }, [columns, readWith])

  const retryRead = useCallback(async (): Promise<void> => {
    if (columns) await readWith(columns, columns.mapping)
  }, [columns, readWith])

  /** Stages the statement as previewed. Resolves with the session, or `null` when that failed: the columns stay to try again. */
  const confirmColumns = useCallback(async (): Promise<TransactionImportSessionDto | null> => {
    const uploaded = uploadedRef.current
    if (!columns || columns.busy || !uploaded) return null
    const sequence = ++sequenceRef.current
    setState({ ...columns, busy: 'starting', failure: null })
    try {
      // The bank's own parser needs no columns; any other file reads as previewed.
      const session = await stage(uploaded, columns.preview.source === 'bank' ? undefined : columns.mapping)
      if (sequence !== sequenceRef.current) return null
      setState({ phase: 'staged', session })
      return session
    } catch (error) {
      if (sequence !== sequenceRef.current) return null
      guardAccess(error)
      const reason = classifyTransactionImportFailure(error)
      setState({ ...columns, busy: null, failure: { step: 'start', reason } })
      if (reason !== 'cancelled') captureAnalyticsEvent('import_failed', { kind: 'transactions', format: uploaded.format, step: 'read', phase: 'import_start', reason: importFailureReason(error, 'import_start') })
      return null
    }
  }, [columns, guardAccess, stage])

  const reset = useCallback(() => {
    sequenceRef.current += 1
    uploadedRef.current = null
    setState({ phase: 'idle' })
  }, [])

  return { state, start, changeMapping, retryRead, confirmColumns, reset }
}
