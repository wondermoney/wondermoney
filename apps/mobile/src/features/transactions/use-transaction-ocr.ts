import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation, mayHaveBeenSaved } from '@/lib/api/errors'
import { noteFailure } from '@/lib/rating/run-failures'

import {
  buildTransactionOcrFormData,
  type ConfirmTransactionOcrDraft,
  createConfirmTransactionOcrEndpoint,
  createRejectTransactionOcrEndpoint,
  freezeConfirmTransactionOcr,
  transactionOcrScanEndpoint,
  type TransactionOcrFile,
  type TransactionOcrScanDto,
} from './transaction-ocr-contract'
import { refreshAfterTransactionChange } from './transaction-changes'
import { isChargedAmountRequired } from './use-create-manual-transaction'

export type TransactionOcrFailure = 'demo' | 'read-only' | 'account-read-only' | 'unverified' | 'allowance' | 'access' | 'mfa' | 'cancelled' | 'network' | 'validation' | 'charged-amount' | 'general'

export type TransactionOcrPhase =
  | { phase: 'idle' }
  | { phase: 'scanning' }
  /** `mayBeSaved`: the confirm was sent and got no usable answer. */
  | { phase: 'review'; scan: TransactionOcrScanDto; confirmError?: TransactionOcrFailure; mayBeSaved?: true }
  | { phase: 'confirming'; scan: TransactionOcrScanDto }
  | { phase: 'succeeded'; alreadySaved?: true }
  | { phase: 'error'; reason: TransactionOcrFailure }

export type ConfirmTransactionOcrInput = Omit<ConfirmTransactionOcrDraft, 'transactionOcrImportId'>

function classifyFailure(error: unknown): TransactionOcrFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'account-read-only') return 'account-read-only'
  if (error.code === 'email-verification-required') return 'unverified'
  if (error.code === 'ai-allowance-exhausted') return 'allowance'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (error.code === 'cancelled') return isPostDispatchCancellation(error) ? 'general' : 'cancelled'
  if (error.code === 'network') return 'network'
  if (isChargedAmountRequired(error)) return 'charged-amount'
  return 'general'
}

/** A confirm that went through before but whose answer was lost: the transaction is already there. */
const isAlreadyConfirmed = (error: unknown): boolean => (
  error instanceof ApiError && error.code === 'http' && error.status === 409 && error.serverCode === 'receipt_already_confirmed'
)

/**
 * Mirrors web's scan -> review -> confirm/reject flow (useCreateTransactionOcr ->
 * AccountTransactionOcrContent's prefilled form -> useConfirmTransactionOcr /
 * useRejectTransactionOcr). The scan upload is the only mobile write that is not a plain JSON
 * body — the shared fetch transport passes a FormData body straight through to fetch, letting it
 * set its own multipart boundary, matching multer's `upload.single('file')` on core/api.
 */
export function useTransactionOcr() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useTransactionOcr requires an authenticated runtime')
  const queryClient = useQueryClient()
  const [state, setState] = useState<TransactionOcrPhase>({ phase: 'idle' })

  /** What a failed request means beyond this screen: no rating prompt in this run, or the second factor. */
  const settleFailure = useCallback((error: unknown) => {
    noteFailure(error)
    if (!(error instanceof ApiError)) return
    if (error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess])

  const scan = useCallback(async (file: TransactionOcrFile) => {
    setState({ phase: 'scanning' })
    try {
      const result = await runtime.apiClient.write(transactionOcrScanEndpoint, {
        body: buildTransactionOcrFormData(file),
        commit: () => undefined,
      })
      setState({ phase: 'review', scan: result })
    } catch (error) {
      settleFailure(error)
      setState({ phase: 'error', reason: classifyFailure(error) })
    }
  }, [settleFailure, runtime])

  /** The receipt was saved by an earlier try: show the transaction it added instead of an error. */
  const finishAlreadySaved = useCallback(() => {
    refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
    setState({ phase: 'succeeded', alreadySaved: true })
  }, [queryClient, runtime])

  const confirm = useCallback(async (input: ConfirmTransactionOcrInput) => {
    if (state.phase !== 'review') return
    const { scan: activeScan } = state
    let frozen: ReturnType<typeof freezeConfirmTransactionOcr>
    try {
      frozen = freezeConfirmTransactionOcr({ ...input, transactionOcrImportId: activeScan.transactionOcrImportId })
    } catch {
      setState({ phase: 'review', scan: activeScan, confirmError: 'validation' })
      return
    }
    setState({ phase: 'confirming', scan: activeScan })
    try {
      await runtime.apiClient.write(createConfirmTransactionOcrEndpoint(frozen.transactionOcrImportId), {
        body: frozen.payload,
        commit: () => { refreshAfterTransactionChange(queryClient, runtime.epochId, 'added') },
      })
      setState({ phase: 'succeeded' })
    } catch (error) {
      if (isAlreadyConfirmed(error)) return finishAlreadySaved()
      settleFailure(error)
      setState({ phase: 'review', scan: activeScan, confirmError: classifyFailure(error), ...(mayHaveBeenSaved(error) ? { mayBeSaved: true } : {}) })
    }
  }, [settleFailure, finishAlreadySaved, queryClient, runtime, state])

  const reject = useCallback(async (): Promise<'success' | TransactionOcrFailure> => {
    if (state.phase !== 'review') return 'general'
    try {
      await runtime.apiClient.write(createRejectTransactionOcrEndpoint(state.scan.transactionOcrImportId), { commit: () => undefined })
      setState({ phase: 'idle' })
      return 'success'
    } catch (error) {
      if (isAlreadyConfirmed(error)) {
        finishAlreadySaved()
        return 'success'
      }
      settleFailure(error)
      return classifyFailure(error)
    }
  }, [settleFailure, finishAlreadySaved, runtime, state])

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  return { state, scan, confirm, reject, reset }
}
