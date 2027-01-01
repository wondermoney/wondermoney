import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { rememberImportedData } from '@/lib/rating/rating-record'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import {
  confirmColumnMapping,
  createSession,
  previewAfterColumnMapping,
  previewNeedsColumnMapping,
  suggestColumnMapping,
  triggerParse,
} from './portfolio-import-api-payloads'
import { usePortfolioImport, usePortfolioImportExistingAssets } from './use-portfolio-import'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
const mockUpload = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 9, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))
jest.mock('./portfolio-import-upload', () => ({ uploadPortfolioImportFile: (...args: unknown[]) => mockUpload(...args) }))
jest.mock('@/lib/rating/rating-record', () => ({ rememberImportedData: jest.fn() }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))

const captured = jest.mocked(captureAnalyticsEvent)
const broker = { kind: 'portfolio', format: 'broker_csv' }

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

// Real API responses (portfolio-import-api-payloads.ts); the session they belong to is id 1.
const session = createSession
const parseTrigger = triggerParse
const needsMapping = { ...previewNeedsColumnMapping, aiMappingAvailable: false }
const suggestion = suggestColumnMapping
const readyPreview = { ...needsMapping, status: 'ready_to_import', summary: { ...needsMapping.summary, canConfirm: true, importableRows: 3, readyRows: 3, totalRows: 3 } }
const confirmMapping = confirmColumnMapping
const confirmImport = { correlationId: 'c3', importSessionId: 1, status: 'importing' }
const succeededPreview = { ...readyPreview, status: 'succeeded' }
const needsReview = previewAfterColumnMapping

const file = { uri: 'file:///picked.csv', name: 'picked.csv' }
const noWait = { wait: async () => undefined }

describe('usePortfolioImport', () => {
  beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset(); mockBlockAccess.mockReset(); mockUpload.mockReset(); captured.mockReset(); jest.mocked(rememberImportedData).mockReset(); resetFailures() })

  it('resumes a timed out preview and takes manual columns to review and a single commit', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, { ...noWait, maxPollAttempts: 1 }), { wrapper })
    const columnMapping = { transactionDate: 'Day', quantity: 'Units', unitPrice: 'Cost', currency: 'Money', transactionType: 'Side', ticker: 'Paper' }
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ columns: Object.values(columnMapping), mappingSource: 'disabled' })
      .mockResolvedValueOnce(confirmMapping).mockResolvedValueOnce(confirmImport)
    mockRead.mockResolvedValueOnce({ ...needsMapping, status: 'parsing' }).mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview).mockResolvedValueOnce(succeededPreview)
    await act(async () => { await hook.result.current.start(file) })
    expect(hook.result.current.state).toMatchObject({ phase: 'failed', reason: 'timeout' })
    await act(async () => { await hook.result.current.retryPreview() })
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', columns: Object.values(columnMapping) })
    expect(mockWrite.mock.calls[2][1].body).toEqual({})
    await act(async () => { await hook.result.current.submitColumns({ columnMapping }) })
    expect(mockWrite.mock.calls[3][1].body).toEqual({ columnMapping })
    expect(hook.result.current.state.phase).toBe('review')
    await act(async () => { await Promise.all([hook.result.current.confirm(), hook.result.current.confirm()]) })
    expect(hook.result.current.state.phase).toBe('succeeded')
    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledTimes(5)
    expect(captured.mock.calls).toEqual([
      ['import_started', broker], ['import_failed', { ...broker, step: 'read', reason: 'timeout' }],
      ['import_mapped', broker], ['import_reviewed', broker],
    ])
    await hook.unmount(); client.clear()
  })

  it('ignores a late upload after cancellation and never starts parsing', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    mockWrite.mockResolvedValueOnce(session)
    const pending = Promise.withResolvers<void>()
    mockUpload.mockReturnValue(pending.promise)
    let started: Promise<void>
    await act(async () => { started = hook.result.current.start(file) })
    await act(async () => { hook.result.current.reset(); pending.resolve(); await started })
    expect(hook.result.current.state.phase).toBe('idle')
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(captured.mock.calls).toEqual([['import_started', broker], ['import_cancelled', broker]])
    await hook.unmount(); client.clear()
  })

  it('waits for consent on an older server that could invoke AI automatically', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ ...suggestion, mappingSource: 'llm' })
    mockRead.mockResolvedValueOnce(previewNeedsColumnMapping)
    await act(async () => { await hook.result.current.start(file) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', canAskAi: true })
    await act(async () => { await hook.result.current.retryMatch() })
    expect(mockWrite.mock.calls[2][1].body).toEqual({ allowAi: true })
    expect(hook.result.current.state.phase).toBe('columns')
    expect(mockWrite).toHaveBeenCalledTimes(3)
    await hook.unmount(); client.clear()
  })

  it('uses the chosen columns without hidden currency or trade direction overrides', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    const columnMapping = { transactionDate: 'Day', quantity: 'Units', unitPrice: 'Cost', currency: 'Money', transactionType: 'Side', ticker: 'Paper' }
    const columns = Object.values(columnMapping)
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ columns, mappingSource: 'disabled' })
      .mockResolvedValueOnce({ columns, mappingSource: 'llm', columnMapping: {
        columnMapping: { quantity: 'Units' }, fixedValues: { currency: 'EUR', transactionType: 'BUY' },
        derivedValues: { transactionType: 'quantitySign' }, transformations: { decimalSeparator: ',', negativeAmountMeansBuy: true },
      } })
      .mockResolvedValueOnce(confirmMapping)
    mockRead.mockResolvedValueOnce({ ...needsMapping, aiMappingAvailable: true }).mockResolvedValueOnce(readyPreview)
    await act(async () => { await hook.result.current.start(file) })
    await act(async () => { await hook.result.current.retryMatch() })
    await act(async () => { await hook.result.current.submitColumns({ columnMapping }) })
    expect(mockWrite.mock.calls[4][1].body).toEqual({ columnMapping, transformations: { decimalSeparator: ',' } })
    expect(hook.result.current.state.phase).toBe('review')
    await hook.unmount(); client.clear()
  })

  it('sends the chosen direction without the suggested sign rules, and keeps the choice when the mapping is refused', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    // As an API that did not yet check the model's sign rule against the file answers.
    const columnMapping = { transactionDate: 'Day', quantity: 'Units', totalAmount: 'Amount', ticker: 'Paper' }
    const columns = Object.values(columnMapping)
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ columns, mappingSource: 'llm', columnMapping: { columnMapping, transformations: { decimalSeparator: '.', quantitySignIndicatesDirection: true } } })
      .mockRejectedValueOnce(new ApiError('http', 400))
      .mockResolvedValueOnce(confirmMapping)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce(readyPreview)
    await act(async () => { await hook.result.current.start(file) })
    const chosen = { columnMapping, derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'EUR' } }
    await act(async () => { await hook.result.current.submitColumns(chosen) })
    expect(mockWrite.mock.calls[3][1].body).toEqual({ ...chosen, transformations: { decimalSeparator: '.' } })
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', columns, initial: chosen, invalid: true })
    await act(async () => { await hook.result.current.submitColumns(chosen) })
    expect(mockWrite.mock.calls[4][1].body).toEqual({ ...chosen, transformations: { decimalSeparator: '.' } })
    expect(hook.result.current.state.phase).toBe('review')
    await hook.unmount(); client.clear()
  })

  it('runs the full auto-mapped upload flow through to a reviewable preview', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })

    await act(async () => { await hook.result.current.start(file) })

    expect(mockWrite.mock.calls[0]?.[0].path).toBe('/v1/portfolio/7/import-sessions')
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ mode: 'review' })
    expect(mockUpload).toHaveBeenCalledWith('file:///picked.csv', 'https://storage.example.test/upload', { 'Content-Type': 'text/csv' })
    expect(mockWrite.mock.calls[1]?.[0].path).toBe('/v1/portfolio-import-sessions/1/parse')
    expect(mockWrite.mock.calls[2]?.[0].path).toBe('/v1/portfolio-import-sessions/1/column-mapping/suggest')
    expect(mockWrite.mock.calls[3]?.[0].path).toBe('/v1/portfolio-import-sessions/1/column-mapping')
    // The whole suggestion goes back, split into the fields the confirm route takes.
    expect(mockWrite.mock.calls[3]?.[1].body).toEqual({
      columnMapping: suggestion.columnMapping.columnMapping,
      derivedValues: {},
      fixedValues: {},
      layout: { dataStartRowIndex: 1, headerRowIndex: 0 },
      transformations: {},
    })
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    await hook.unmount(); client.clear()
  })

  it('confirms a reviewed import once and invalidates portfolio content on success', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockResolvedValueOnce(confirmImport)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)
      .mockResolvedValueOnce(succeededPreview)

    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    await act(async () => {
      await Promise.all([hook.result.current.confirm(), hook.result.current.confirm()])
    })

    expect(mockWrite.mock.calls[4]?.[0].path).toBe('/v1/portfolio-import-sessions/1/confirm')
    expect(mockWrite).toHaveBeenCalledTimes(5)
    expect(hook.result.current.state).toEqual({ phase: 'succeeded', preview: succeededPreview })
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function) }))
    const predicate = (invalidate.mock.calls.at(-1)?.[0] as { predicate: (query: { queryKey: readonly unknown[] }) => boolean }).predicate
    expect(predicate({ queryKey: ['portfolio-holdings', 9, 7] })).toBe(true)
    expect(predicate({ queryKey: ['net-worth', 9, 'history', 12] })).toBe(true)
    // The funnel web sends; the rows written are the server's import_committed.
    expect(captured.mock.calls).toEqual([
      ['import_started', broker],
      ['import_mapped', broker],
      ['import_reviewed', broker],
    ])
    await hook.unmount(); client.clear()
  })

  it.each([
    ['succeeded', 3, 1, false],
    // Every row was a duplicate: nothing was brought.
    ['succeeded', 0, 0, false],
    ['partial', 2, 1, true],
  ] as const)('tells the rating prompt\'s rule of an import that %s with %d rows', async (status, importedRows, remembered, failed) => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockResolvedValueOnce(confirmImport)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)
      .mockResolvedValueOnce({ ...readyPreview, status, summary: { ...readyPreview.summary, importedRows } })

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    expect(rememberImportedData).not.toHaveBeenCalled()
    await act(async () => { await hook.result.current.confirm() })

    expect(rememberImportedData).toHaveBeenCalledTimes(remembered)
    expect(hasAnythingFailed()).toBe(failed)
    await hook.unmount(); client.clear()
  })

  it('treats a partial import as done, keeping the rows that failed and refreshing the portfolio', async () => {
    const partialPreview = {
      ...readyPreview,
      rows: { ...readyPreview.rows, failed: [{ failureReason: 'Insufficient quantity to sell', id: 707, raw: { Symbol: 'AMD' }, rowNumber: 7, status: 'failed' as const }] },
      status: 'partial',
    }
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockResolvedValueOnce(confirmImport)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)
      .mockResolvedValueOnce(partialPreview)

    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    await act(async () => { await hook.result.current.confirm() })

    expect(hook.result.current.state).toEqual({ phase: 'succeeded', preview: partialPreview })
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function) }))
    await hook.unmount(); client.clear()
  })

  it('goes back to the review when the confirm never left the phone, and can be confirmed again', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockRejectedValueOnce(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
      .mockResolvedValueOnce(confirmImport)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)
      .mockResolvedValueOnce(succeededPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    await act(async () => { await hook.result.current.confirm() })
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview, confirmUnsent: true })
    await act(async () => { await hook.result.current.confirm() })
    expect(hook.result.current.state.phase).toBe('succeeded')
    await hook.unmount(); client.clear()
  })

  it('never calls confirm without a reviewed session', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.confirm() })
    expect(mockWrite).not.toHaveBeenCalled()
    expect(hook.result.current.state).toEqual({ phase: 'idle' })
    await hook.unmount(); client.clear()
  })

  it('reports upload-failed without triggering parse when the presigned upload fails', async () => {
    mockWrite.mockResolvedValueOnce(session)
    mockUpload.mockRejectedValue(new Error('network blip'))

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'upload-failed' })
    expect(hasAnythingFailed()).toBe(true)
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it.each([
    [undefined, 'processing-failed'],
    ['rate_limited', 'reader-busy'],
  ])('reports a failed portfolio read with failure class %s', async (failureClass, reason) => {
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce({ ...needsMapping, status: 'failed', summary: { ...needsMapping.summary, failureClass } })

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason })
    await hook.unmount(); client.clear()
  })

  it.each([
    ['The uploaded file could not be retrieved. Try again later.', true],
    ['This line could not be saved', true],
    ['The file could not be read within the import limits', true],
    ['duplicate key value violates unique constraint "financial_transaction_id_key"', false],
    ['This line could not be saved: SQLSTATE 23505', false],
  ])('only passes known sentences to the failure screen, including with older servers (%s)', async (failureReason, trusted) => {
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce({ ...needsMapping, status: 'failed', summary: { ...needsMapping.summary, failureReason } })

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({
      phase: 'failed',
      reason: 'processing-failed',
      ...(trusted ? { failureReason } : {}),
    })
    await hook.unmount(); client.clear()
  })

  it('reports unmapped-columns when the server has no suggestion to offer', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ importSessionId: 1, mappingSource: 'disabled', status: 'needs_column_mapping', warning: 'Automatic column mapping suggestion is unavailable' })
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns' })
    expect(mockWrite).toHaveBeenCalledTimes(3)
    expect(captured.mock.calls).toEqual([
      ['import_started', broker],
      ['import_failed', { ...broker, step: 'mapping', reason: 'columns_not_found' }],
    ])
    await hook.unmount(); client.clear()
  })

  const blocked = { aiNotUsedReason: 'email_verification_required', importSessionId: 1, mappingSource: 'disabled', status: 'needs_column_mapping' }

  it('matches again on the same upload once the email is verified', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(blocked)
      .mockResolvedValueOnce(blocked)
      .mockRejectedValueOnce(new ApiError('network'))
      .mockResolvedValueOnce({ ...blocked, aiNotUsedReason: undefined })
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'email_verification_required' })

    // Still unverified, then offline: neither gives up the upload.
    await act(async () => { await hook.result.current.retryMatch() })
    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'email_verification_required', matchRetried: true })
    await act(async () => { await hook.result.current.retryMatch() })
    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'match_failed', matchRetried: true })

    // A successful HTTP response with no match can be retried on the same session too.
    await act(async () => { await hook.result.current.retryMatch() })
    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'match_failed', matchRetried: true })

    await act(async () => { await hook.result.current.retryMatch() })
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(captured.mock.calls).toEqual([
      ['import_started', broker],
      ['import_failed', { ...broker, step: 'mapping', reason: 'verification_required' }],
      ['import_mapped', broker],
    ])
    await hook.unmount(); client.clear()
  })

  describe('says why an import stopped, once, at its own step', () => {
    const run = async (after?: (hook: { result: { current: ReturnType<typeof usePortfolioImport> } }) => Promise<void>) => {
      const { client, wrapper } = setup()
      const hook = await renderHook(() => usePortfolioImport(7, { ...noWait, maxPollAttempts: 2 }), { wrapper })
      await act(async () => { await hook.result.current.start(file) })
      if (after) await act(async () => { await after(hook) })
      await hook.unmount(); client.clear()
      return captured.mock.calls.filter(([event]) => event === 'import_failed').map(([, properties]) => properties)
    }
    const parsed = (preview: unknown) => {
      mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
      mockUpload.mockResolvedValue(undefined)
      mockRead.mockResolvedValue(preview)
    }

    it('creating it, sending the file and starting the read', async () => {
      mockWrite.mockRejectedValueOnce(new ApiError('household-read-only', 403))
      expect(await run()).toEqual([{ ...broker, step: 'upload', phase: 'presign', reason: 'access_denied' }])
      captured.mockReset()
      mockWrite.mockResolvedValueOnce(session)
      mockUpload.mockRejectedValueOnce(new ApiError('http', 403))
      expect(await run()).toEqual([{ ...broker, step: 'upload', phase: 'file_put', reason: 'storage' }])
      captured.mockReset()
      mockWrite.mockResolvedValueOnce(session).mockRejectedValueOnce(new ApiError('http', 409))
      mockUpload.mockResolvedValue(undefined)
      expect(await run()).toEqual([{ ...broker, step: 'read', phase: 'import_start', reason: 'conflict' }])
    })

    it.each([
      ['an unreadable file', { ...needsMapping, status: 'failed', summary: { ...needsMapping.summary, failureClass: 'too_many_rows', failureReason: 'private.csv' } }, 'too_many_rows'],
      ['a read that never ends', { ...needsMapping, status: 'parsing' }, 'timeout'],
      ['an import that expired', { ...needsMapping, status: 'expired' }, 'session_expired'],
      ['a status of a newer API', { ...needsMapping, status: 'unknown' }, 'unknown'],
    ])('%s', async (_case, preview, reason) => {
      parsed(preview)
      expect(await run()).toEqual([{ ...broker, step: 'read', reason }])
      expect(captured.mock.calls.map(([event]) => event)).not.toContain('import_mapped')
    })

    it('columns that read no row, and a mapping the API refuses', async () => {
      mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger).mockResolvedValueOnce(suggestion).mockResolvedValueOnce(confirmMapping)
      mockUpload.mockResolvedValue(undefined)
      mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce({ ...readyPreview, status: 'partial', summary: { ...readyPreview.summary, canConfirm: false, readyRows: 0, invalidRows: 3 } })
      expect(await run()).toEqual([{ ...broker, step: 'mapping', reason: 'rows_rejected' }])
      expect(captured.mock.calls.map(([event]) => event)).not.toContain('import_mapped')
      captured.mockReset()
      mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger).mockResolvedValueOnce(suggestion).mockRejectedValueOnce(new ApiError('http', 400))
      mockRead.mockResolvedValueOnce(needsMapping)
      expect(await run()).toEqual([{ ...broker, step: 'mapping', reason: 'invalid_mapping' }])
    })

    it('an import that wrote nothing', async () => {
      parsed(readyPreview)
      mockWrite.mockResolvedValueOnce(confirmImport)
      const failures = await run(async (hook) => {
        mockRead.mockResolvedValue({ ...readyPreview, status: 'failed', summary: { ...readyPreview.summary, terminalKind: 'duplicate_only', duplicateRows: 3 } })
        await hook.result.current.confirm()
      })
      expect(failures).toEqual([{ ...broker, step: 'commit', reason: 'duplicates_only' }])
    })

    it('nothing when the person cancels', async () => {
      mockWrite.mockRejectedValueOnce(new ApiError('cancelled'))
      expect(await run()).toEqual([])
    })
  })

  it('has nothing to match again when AI was not what was missing', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ ...blocked, aiNotUsedReason: undefined })
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    await act(async () => { await hook.result.current.retryMatch() })

    expect(mockWrite).toHaveBeenCalledTimes(3)
    await hook.unmount(); client.clear()
  })

  it('still reaches review with a disabled confirm when rows need asset review', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce(needsReview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'review', preview: needsReview })
    await hook.unmount(); client.clear()
  })

  it('classifies an MFA error and blocks access', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('mfa-required', 403))

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'mfa' })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })

  it('sends the asset decisions to the asset-mappings route and refetches the preview into review', async () => {
    const resolvedPreview = { ...readyPreview, summary: { ...readyPreview.summary, canConfirm: true } }
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockResolvedValueOnce({ importSessionId: 1, status: 'ready_to_import' })
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce(needsReview).mockResolvedValueOnce(resolvedPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: needsReview })

    const decisions = [
      { action: 'use_candidate' as const, candidateId: 1, groupId: 1 },
      { action: 'use_existing_asset' as const, financialAssetId: 9, groupId: 3 },
      { action: 'skip_group' as const, groupId: 2 },
    ]
    await act(async () => { await hook.result.current.resolveAssetGroups(decisions) })

    expect(mockWrite.mock.calls[4]?.[0]).toMatchObject({ method: 'PATCH', path: '/v1/portfolio-import-sessions/1/asset-mappings' })
    expect(mockWrite.mock.calls[4]?.[1].body).toEqual({ decisions })
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: resolvedPreview })
    expect(hook.result.current.resolvingAssetGroups).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('sends more than 100 decisions as consecutive requests of at most 100', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
      .mockResolvedValue({ importSessionId: 1, status: 'needs_asset_review' })
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValueOnce(needsReview).mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })
    const decisions = Array.from({ length: 230 }, (_, index) => ({ action: 'skip_group' as const, groupId: index + 1 }))
    await act(async () => { await hook.result.current.resolveAssetGroups(decisions) })

    const mappingCalls = mockWrite.mock.calls.slice(4)
    expect(mappingCalls.map(([endpoint]) => endpoint.path)).toEqual(Array(3).fill('/v1/portfolio-import-sessions/1/asset-mappings'))
    expect(mappingCalls.map(([, request]) => request.body.decisions.length)).toEqual([100, 100, 30])
    expect(mappingCalls.flatMap(([, request]) => request.body.decisions)).toEqual(decisions)
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    await hook.unmount(); client.clear()
  })

  it('saves the tickers a server without market data knows, and names the others', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping).mockResolvedValue(needsReview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    const saved: number[] = []
    mockWrite.mockImplementation(async (_endpoint, { body }: { body: { decisions: { groupId: number; symbol?: string }[] } }) => {
      // One unknown ticker refuses the whole request.
      if (body.decisions.some(({ symbol }) => symbol === 'NOPE')) throw new ApiError('http', 501)
      saved.push(...body.decisions.map(({ groupId }) => groupId))
      return { importSessionId: 1, status: 'needs_asset_review' }
    })
    await act(async () => {
      await hook.result.current.resolveAssetGroups([
        { action: 'use_external_symbol', groupId: 1, symbol: 'AMD' },
        { action: 'use_external_symbol', groupId: 2, symbol: 'NOPE' },
        { action: 'skip_group', groupId: 3 },
      ])
    })

    expect(saved).toEqual([3, 1])
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: needsReview, unknownTickers: [{ groupId: 2, symbol: 'NOPE' }] })
    await hook.unmount(); client.clear()
  })

  it('never submits an empty decision list and stays a no-op outside the review phase', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.resolveAssetGroups([]) })
    await act(async () => { await hook.result.current.resolveAssetGroups([{ action: 'skip_group', groupId: 1 }]) })
    expect(mockWrite).not.toHaveBeenCalled()
    expect(hook.result.current.state).toEqual({ phase: 'idle' })
    await hook.unmount(); client.clear()
  })

  it('goes straight to review when the server reads the file without column mapping', async () => {
    mockWrite.mockResolvedValueOnce(session).mockResolvedValueOnce(parseTrigger)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(mockWrite).toHaveBeenCalledTimes(2)
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    await hook.unmount(); client.clear()
  })

  it.each(['local_heuristic', 'saved_spec'])('auto-accepts a %s suggestion, made without AI, like any other', async (mappingSource) => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce({ ...suggestion, mappingSource })
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(mockWrite.mock.calls[3]?.[0].path).toBe('/v1/portfolio-import-sessions/1/column-mapping')
    expect(mockWrite.mock.calls[3]?.[1].body.columnMapping).toEqual(suggestion.columnMapping.columnMapping)
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    await hook.unmount(); client.clear()
  })

  it.each([
    ['501 on a server with no AI provider', new ApiError('http', 501)],
    ['403 feature_disabled for a person who hid AI', new ApiError('http', 403, { serverCode: 'feature_disabled' })],
  ])('reports unmapped-columns, not a failure, when an older API refuses the suggest route with %s', async (_label, refusal) => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockRejectedValueOnce(refusal)
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'unmapped-columns' })
    expect(mockWrite).toHaveBeenCalledTimes(3)
    await hook.unmount(); client.clear()
  })

  it('still reports a 403 the suggest route answers for another reason as an access failure', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockRejectedValueOnce(new ApiError('http', 403, { serverCode: 'forbidden' }))
    mockUpload.mockResolvedValue(undefined)
    mockRead.mockResolvedValueOnce(needsMapping)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(hook.result.current.state).toEqual({ phase: 'failed', reason: 'access' })
    await hook.unmount(); client.clear()
  })

  it('polls repeatedly through in-flight parsing statuses before proceeding', async () => {
    mockWrite
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(parseTrigger)
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce(confirmMapping)
    mockUpload.mockResolvedValue(undefined)
    mockRead
      .mockResolvedValueOnce({ ...needsMapping, status: 'uploaded' })
      .mockResolvedValueOnce({ ...needsMapping, status: 'parsing' })
      .mockResolvedValueOnce(needsMapping)
      .mockResolvedValueOnce(readyPreview)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImport(7, noWait), { wrapper })
    await act(async () => { await hook.result.current.start(file) })

    expect(mockRead).toHaveBeenCalledTimes(4)
    expect(hook.result.current.state).toEqual({ phase: 'review', preview: readyPreview })
    await hook.unmount(); client.clear()
  })
})

describe('usePortfolioImportExistingAssets', () => {
  beforeEach(() => { mockRead.mockReset() })

  const holding = (financialAssetKey: number, financialAssetSymbol: string, financialAssetName: string) => ({ financialAssetKey, financialAssetName, financialAssetSymbol })

  it('loads nothing until a review needs it', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImportExistingAssets(7, false), { wrapper })
    expect(mockRead).not.toHaveBeenCalled()
    expect(hook.result.current).toEqual([])
    await hook.unmount(); client.clear()
  })

  it('offers each held security once, by symbol', async () => {
    mockRead.mockResolvedValueOnce({ holdings: [holding(2, 'MSFT', 'Microsoft'), holding(1, 'AAPL', 'Apple'), holding(2, 'MSFT', 'Microsoft')] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioImportExistingAssets(7, true), { wrapper })
    await waitFor(() => expect(hook.result.current).toHaveLength(2))
    expect(mockRead.mock.calls[0]?.[0].path).toBe(`/v1/portfolio/7/holdings?timezone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`)
    expect(hook.result.current).toEqual([
      { financialAssetId: 1, name: 'Apple', symbol: 'AAPL' },
      { financialAssetId: 2, name: 'Microsoft', symbol: 'MSFT' },
    ])
    await hook.unmount(); client.clear()
  })
})
