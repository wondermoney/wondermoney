import { useCallback, useState } from 'react'

import { analyticsImportFormat, type AnalyticsEventProperties } from '@wondermoney/shared/analytics'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import {
  buildCreateTransactionImportSessionBody,
  createTransactionImportSessionEndpoint,
  createTransactionImportUploadEndpoint,
  importFormatForFileName,
  type TransactionImportSessionDto,
} from './transaction-import-contract'
import { decideUpload, isCamtFileName, isCsvFileName, isOfxFileName, isQifFileName } from './generic-csv-format'
import { uploadTransactionImportFile } from './transaction-import-upload'
import { importFailureReason } from './import-failure-analytics'

export type TransactionImportFailure = 'demo' | 'read-only' | 'account-read-only' | 'access' | 'mfa' | 'cancelled' | 'network' | 'conflict' | 'upload-failed' | 'unsupported-bank' | 'unknown-format' | 'csv-only' | 'general'

export type TransactionImportPhase =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'starting' }
  | { phase: 'staged'; session: TransactionImportSessionDto }
  | { phase: 'error'; reason: TransactionImportFailure }

export type TransactionImportFile = Readonly<{ uri: string; name: string }>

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
  return 'general'
}

/**
 * Mirrors web's import dialog up to its review: presigned upload (useCreateAccountTransactionsCsvUrl
 * -> S3 PUT), then the file staged as a session (useCreateTransactionImport), which reads it into
 * rows and waits. Nothing is written to the account until the person commits from the review.
 * The upload response says which format the account reads: a bank's own export or the generic
 * CSV. An unknown format, an unsupported bank on an API that does not report the format, or a
 * file the generic format can't read stops before any bytes are uploaded.
 */
export function useTransactionImport() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionImport requires an authenticated runtime')
  const [state, setState] = useState<TransactionImportPhase>({ phase: 'idle' })

  const fail = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    setState({ phase: 'error', reason: classifyTransactionImportFailure(error) })
  }, [blockAccess])

  /**
   * Resolves with the staged session, or `null` when the import stopped (the state says why).
   * Analytics: `import_started` once the file is chosen, `import_mapped` once it is staged for
   * review, `import_failed` with the step that stopped it. A cancelled request is not a failure.
   */
  const start = useCallback(async (accountId: number, file: TransactionImportFile): Promise<TransactionImportSessionDto | null> => {
    const format = importFormatForFileName(file.name)
    let step: 'read' | 'upload' = 'upload'
    let phase: NonNullable<AnalyticsEventProperties<'import_failed'>['phase']> = 'presign'
    const stop = (reason: TransactionImportFailure, error?: unknown) => {
      if (reason !== 'cancelled') captureAnalyticsEvent('import_failed', { kind: 'transactions', format, step, phase, reason: importFailureReason(error, phase) })
    }
    captureAnalyticsEvent('import_started', { kind: 'transactions', format })
    setState({ phase: 'uploading' })
    try {
      const upload = await runtime.apiClient.write(createTransactionImportUploadEndpoint(accountId), { commit: () => undefined })
      const decision = decideUpload(upload)
      if (decision.action === 'stop') {
        setState({ phase: 'error', reason: decision.reason })
        stop(decision.reason)
        return null
      }
      if (decision.format === 'generic' && !isCsvFileName(file.name) && !isOfxFileName(file.name) && !isQifFileName(file.name) && !isCamtFileName(file.name)) {
        setState({ phase: 'error', reason: 'csv-only' })
        stop('csv-only')
        return null
      }
      phase = 'file_put'
      try {
        await uploadTransactionImportFile(file.uri, upload.presignedUrl)
      } catch (error) {
        setState({ phase: 'error', reason: 'upload-failed' })
        stop('upload-failed', error)
        return null
      }

      setState({ phase: 'starting' })
      step = 'read'
      phase = 'import_start'
      const { session } = await runtime.apiClient.write(createTransactionImportSessionEndpoint, {
        body: buildCreateTransactionImportSessionBody({ accountId, fileName: file.name, key: upload.key }),
        commit: () => undefined,
      })
      setState({ phase: 'staged', session })
      captureAnalyticsEvent('import_mapped', { kind: 'transactions', format: analyticsImportFormat(session.format) ?? format })
      return session
    } catch (error) {
      fail(error)
      stop(classifyTransactionImportFailure(error), error)
      return null
    }
  }, [fail, runtime])

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  return { state, start, reset }
}
