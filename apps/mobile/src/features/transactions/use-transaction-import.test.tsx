import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { useTransactionImport } from './use-transaction-import'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
const mockUpload = jest.fn()

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 9, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }),
}))
jest.mock('./transaction-import-upload', () => ({ uploadTransactionImportFile: (...args: unknown[]) => mockUpload(...args) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))

const captured = jest.mocked(captureAnalyticsEvent)

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

const supportedUpload = { key: 'account-7-k1', presignedUrl: 'https://s3.example/upload', isSupportedBank: true }
const unsupportedUpload = { key: 'account-7-k1', presignedUrl: 'https://s3.example/upload', isSupportedBank: false }
const genericUpload = { ...unsupportedUpload, csvImportFormat: 'generic' as const }
const file = { uri: 'file:///picked.csv', name: 'picked.csv' }
const mapping = { columns: { date: 0, description: 1, amount: 2 }, dateFormat: 'DMY' as const, decimalSeparator: ',' as const, headerRowIndex: 0, invertAmounts: false }
const preview = {
  ambiguousDateFormat: false,
  firstDate: '2026-01-02',
  headers: ['Data', 'Texto', 'Valor'],
  invalidRows: 0,
  lastDate: '2026-01-31',
  mapping,
  sample: [{ amount: -5, currency: 'EUR', date: '2026-01-02', description: 'Coffee' }],
  source: 'columns' as const,
  totalRows: 12,
}
const notFound = { ...preview, firstDate: undefined, lastDate: undefined, mapping: { ...mapping, columns: { date: 0 } }, sample: [], source: 'none' as const, totalRows: 0 }
const paths = () => mockWrite.mock.calls.map((call) => call[0].path)
const PREVIEW_PATH = '/v1/account/7/transaction/import/preview'
const SESSIONS_PATH = '/v1/transaction-import-sessions'
const session = {
  accountId: 7,
  accountMapping: {},
  canCommit: false,
  canRetry: false,
  committedAt: null,
  correlationId: 'transaction-import:parse:x',
  counts: { new: 0, duplicate: 0, possible_duplicate: 0, invalid: 0, skipped: 0, imported: 0, failed: 0 },
  createdAt: '2026-11-12T10:00:00.000Z',
  decisions: { import: 0, skip: 0 },
  detailsDeletedAt: null,
  errorCode: null,
  expiresAt: '2026-11-19T10:00:00.000Z',
  fileName: 'picked.csv',
  format: 'statement',
  id: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e',
  sourceAccounts: [],
  status: 'parsing',
  upload: null,
  warnings: [],
}

describe('useTransactionImport', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset(); mockUpload.mockReset(); captured.mockReset() })

  it('uploads a confirmed PDF to its own session then starts the read, without committing', async () => {
    const { wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    const pdf = { ...session, format: 'pdf' }
    mockWrite.mockResolvedValueOnce({ session: { ...pdf, upload: { url: 'https://storage.example/put' } } }).mockResolvedValueOnce({ session: pdf })
    hook.result.current.selectPdf(4096, 5000)
    expect(mockWrite).not.toHaveBeenCalled()
    await act(async () => { await hook.result.current.startPdf(7, { name: 'private.pdf', uri: 'file:///picked.pdf', size: 4096 }) })
    expect(paths()).toEqual([`${SESSIONS_PATH}/pdf`, `${SESSIONS_PATH}/${pdf.id}/parse`])
    expect(mockWrite.mock.calls[0][1].body).toEqual({ accountId: 7, contentLength: 4096, fileName: 'private.pdf' })
    expect(mockUpload).toHaveBeenCalledWith('file:///picked.pdf', 'https://storage.example/put', 'application/pdf')
    expect(hook.result.current.state).toEqual({ phase: 'staged', session: pdf })
    expect(captured.mock.calls).toEqual([['import_started', { kind: 'transactions', format: 'pdf' }]])
  })

  it.each([
    ['email-verification-required', 'pdf-verify'],
    ['ai-allowance-exhausted', 'pdf-allowance'],
  ] as const)('explains the PDF gate %s without sending the file', async (code, reason) => {
    const { wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    mockWrite.mockRejectedValueOnce(new ApiError(code, 403))
    hook.result.current.selectPdf(4096, 5000)
    expect(mockWrite).not.toHaveBeenCalled()
    await act(async () => { await hook.result.current.startPdf(7, { name: 'private.pdf', uri: 'file:///picked.pdf', size: 4096 }) })
    expect(mockUpload).not.toHaveBeenCalled()
    expect(hook.result.current.state).toEqual({ phase: 'error', reason })
  })

  it.each([[0, 'empty_file'], [5001, 'size_limit']] as const)('reports a local PDF refusal without a request or a filename (%s)', async (size, reason) => {
    const { wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    hook.result.current.selectPdf(size, 5000)
    expect(mockWrite).not.toHaveBeenCalled()
    expect(captured.mock.calls).toEqual([
      ['import_started', { kind: 'transactions', format: 'pdf' }],
      ['import_failed', { kind: 'transactions', format: 'pdf', step: 'upload', reason }],
    ])
  })

  it('cancels the waiting PDF when storage refuses the upload', async () => {
    const { wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    mockWrite.mockResolvedValueOnce({ session: { ...session, upload: { url: 'https://storage.example/put' } } }).mockResolvedValueOnce({ session })
    mockUpload.mockRejectedValueOnce(new ApiError('http', 403))
    hook.result.current.selectPdf(4096, 5000)
    expect(mockWrite).not.toHaveBeenCalled()
    await act(async () => { await hook.result.current.startPdf(7, { name: 'private.pdf', uri: 'file:///picked.pdf', size: 4096 }) })
    expect(paths()).toEqual([`${SESSIONS_PATH}/pdf`, `${SESSIONS_PATH}/${session.id}/cancel`])
    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'upload-failed' })
    expect(captured.mock.calls.at(-1)).toEqual(['import_failed', { kind: 'transactions', format: 'pdf', phase: 'file_put', step: 'upload', reason: 'storage' }])
  })

  describe('analytics', () => {
    const run = async () => {
      const { client, wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      await act(async () => { await hook.result.current.start(7, file) })
      await act(async () => { await hook.result.current.confirmColumns() })
      await hook.unmount(); client.clear()
    }

    it('records only the file chosen when it is staged: the review says once it is read', async () => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(preview).mockResolvedValueOnce({ session: { ...session, format: 'generic-csv' } })
      mockUpload.mockResolvedValue(undefined)
      await run()
      expect(captured.mock.calls).toEqual([
        ['import_started', { kind: 'transactions', format: 'statement' }],
      ])
    })

    it.each([
      ['presigning', 'upload', 'presign', 'network', () => { mockWrite.mockRejectedValueOnce(new ApiError('network')) }],
      ['the upload', 'upload', 'file_put', 'unknown', () => { mockWrite.mockResolvedValueOnce(supportedUpload); mockUpload.mockRejectedValue(new Error('private file.csv https://storage.example/secret balance=100')) }],
      ['storage rejection', 'upload', 'file_put', 'storage', () => { mockWrite.mockResolvedValueOnce(supportedUpload); mockUpload.mockRejectedValue(new ApiError('http', 403)) }],
      ['staging', 'read', 'import_start', 'network', () => { mockWrite.mockResolvedValueOnce(supportedUpload).mockResolvedValueOnce(preview).mockRejectedValueOnce(new ApiError('network')); mockUpload.mockResolvedValue(undefined) }],
      ['verification', 'upload', 'presign', 'verification_required', () => { mockWrite.mockRejectedValueOnce(new ApiError('email-verification-required', 403)) }],
      ['allowance', 'upload', 'presign', 'allowance_exhausted', () => { mockWrite.mockRejectedValueOnce(new ApiError('ai-allowance-exhausted', 403)) }],
      ['size', 'upload', 'presign', 'size_limit', () => { mockWrite.mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'statement_too_large' })) }],
      ['rate limit', 'upload', 'presign', 'rate_limited', () => { mockWrite.mockRejectedValueOnce(new ApiError('http', 429)) }],
      ['a server error', 'upload', 'presign', 'server_error', () => { mockWrite.mockRejectedValueOnce(new ApiError('http', 500, { serverCode: 'private.csv', serverMessage: 'private balance 100' })) }],
      ['demo', 'upload', 'presign', 'access_denied', () => { mockWrite.mockRejectedValueOnce(new ApiError('demo-forbidden', 403)) }],
      ['a closed account', 'upload', 'presign', 'conflict', () => { mockWrite.mockRejectedValueOnce(new ApiError('http', 409)) }],
      ['an answer it cannot read', 'upload', 'presign', 'server_error', () => { mockWrite.mockRejectedValueOnce(new ApiError('invalid-response')) }],
      ['storage out of order', 'upload', 'file_put', 'storage', () => { mockWrite.mockResolvedValueOnce(supportedUpload); mockUpload.mockRejectedValue(new ApiError('http', 503)) }],
    ])('records a failure in %s with its legacy step and safe diagnostics', async (_case, step, phase, reason, given) => {
      given()
      await run()
      expect(captured.mock.calls).toEqual([
        ['import_started', { kind: 'transactions', format: 'statement' }],
        ['import_failed', { kind: 'transactions', format: 'statement', step, phase, reason }],
      ])
    })

    it.each([
      [new ApiError('http', 400, { serverCode: 'import_file_too_many_rows' }), 'too_many_rows'],
      [new ApiError('http', 400, { serverCode: 'import_file_unsupported' }), 'unsupported_file'],
      [new ApiError('http', 400, { serverCode: 'import_file_unreadable' }), 'unreadable'],
      [new ApiError('http', 400, { serverCode: 'bad_request' }), 'unknown'],
      [new ApiError('http', 429), 'rate_limited'],
      [new ApiError('http', 503), 'server_error'],
    ])('records a statement that could not be read, and why (%#)', async (error, reason) => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockRejectedValueOnce(error)
      mockUpload.mockResolvedValue(undefined)
      await run()
      expect(captured.mock.calls).toEqual([
        ['import_started', { kind: 'transactions', format: 'statement' }],
        ['import_failed', { kind: 'transactions', format: 'statement', step: 'read', reason }],
      ])
    })

    it.each([
      ['import_file_columns_not_found', 'no-columns'],
      ['import_file_too_many_columns', 'too-many-columns'],
      ['import_file_too_many_rows', 'too-many-rows'],
    ])('explains %s without staging an unreadable file', async (serverCode, reason) => {
      const { wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      mockWrite.mockResolvedValueOnce(genericUpload).mockRejectedValueOnce(new ApiError('http', 400, { serverCode }))
      mockUpload.mockResolvedValue(undefined)
      await act(async () => { await hook.result.current.start(7, file) })
      expect(hook.result.current.state).toEqual({ phase: 'error', reason })
      expect(mockWrite).toHaveBeenCalledTimes(2)
    })

    it('does not count columns the person has to pick as a failure', async () => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(notFound)
      mockUpload.mockResolvedValue(undefined)
      const { client, wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      await act(async () => { await hook.result.current.start(7, file) })
      expect(captured.mock.calls).toEqual([['import_started', { kind: 'transactions', format: 'statement' }]])
      await hook.unmount(); client.clear()
    })

    it('records the same failed read once while it is tried again, and again after one got through', async () => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(preview)
        .mockRejectedValueOnce(new ApiError('network')).mockRejectedValueOnce(new ApiError('network'))
        .mockResolvedValueOnce(preview).mockRejectedValueOnce(new ApiError('network'))
      mockUpload.mockResolvedValue(undefined)
      const { client, wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      const failures = () => captured.mock.calls.filter(([event]) => event === 'import_failed')
      await act(async () => { await hook.result.current.start(7, file) })
      await act(async () => { await hook.result.current.changeMapping(mapping) })
      await act(async () => { await hook.result.current.retryRead() })
      expect(failures()).toEqual([['import_failed', { kind: 'transactions', format: 'statement', step: 'read', reason: 'network' }]])
      await act(async () => { await hook.result.current.retryRead() })
      await act(async () => { await hook.result.current.retryRead() })
      expect(failures()).toHaveLength(2)
      await hook.unmount(); client.clear()
    })

    it('records a template with no row to import, whose columns cannot be changed', async () => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce({ ...preview, mapping: undefined, source: 'bank', totalRows: 0 })
      mockUpload.mockResolvedValue(undefined)
      const { client, wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      await act(async () => { await hook.result.current.start(7, file) })
      expect(captured.mock.lastCall).toEqual(['import_failed', { kind: 'transactions', format: 'statement', step: 'read', reason: 'empty_file' }])
      await hook.unmount(); client.clear()
    })

    it('does not count a request the person cancelled as a failure', async () => {
      resetFailures()
      mockWrite.mockRejectedValueOnce(new ApiError('cancelled'))
      await run()
      expect(captured.mock.calls).toEqual([['import_started', { kind: 'transactions', format: 'statement' }]])
      expect(hasAnythingFailed()).toBe(false)
    })
  })

  it('uploads the file, shows how it reads, and stages it with the confirmed columns, committing nothing', async () => {
    mockWrite.mockResolvedValueOnce(supportedUpload).mockResolvedValueOnce(preview).mockResolvedValueOnce({ session })
    mockUpload.mockResolvedValue(undefined)

    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const hook = await renderHook(() => useTransactionImport(), { wrapper })

    let staged: unknown = 'unset'
    await act(async () => { staged = await hook.result.current.start(7, file) })

    expect(staged).toBeNull()
    expect(mockUpload).toHaveBeenCalledWith('file:///picked.csv', 'https://s3.example/upload')
    expect(paths()).toEqual(['/v1/account/7/transaction/upload', PREVIEW_PATH])
    expect(mockWrite.mock.calls[1]?.[1].body).toEqual({ key: 'account-7-k1' })
    expect(hook.result.current.state).toEqual({ phase: 'columns', fileName: 'picked.csv', preview, mapping, matched: mapping, busy: null, failure: null, unmatched: null })

    await act(async () => { staged = await hook.result.current.confirmColumns() })
    expect(mockWrite.mock.calls[2]?.[0]).toMatchObject({ method: 'POST', path: SESSIONS_PATH })
    // The name the file had stays with the import; no autoCommit, so the session waits for review.
    expect(mockWrite.mock.calls[2]?.[1].body).toEqual({ accountId: 7, fileName: 'picked.csv', format: 'statement', key: 'account-7-k1', options: { mapping } })
    expect(mockWrite).toHaveBeenCalledTimes(3)
    expect(staged).toMatchObject({ id: session.id, status: 'parsing' })
    expect(hook.result.current.state).toMatchObject({ phase: 'staged', session: { id: session.id } })
    // Nothing was written to the account yet.
    expect(invalidate).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('sends no columns when the bank\'s own parser read the file', async () => {
    mockWrite.mockResolvedValueOnce(supportedUpload).mockResolvedValueOnce({ ...preview, bankName: 'Sample Bank', headers: [], mapping: undefined, source: 'bank' }).mockResolvedValueOnce({ session })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    await act(async () => { await hook.result.current.confirmColumns() })
    expect(mockWrite.mock.calls[2]?.[1].body).not.toHaveProperty('options')
    await hook.unmount(); client.clear()
  })

  it.each([
    { name: 'statement.xls' },
    { name: 'statement.xlsx' },
    { name: 'sample.XLSX', mimeType: 'application/zip', size: 3000 },
  ])('imports $name, whose columns were not found, with the columns the person picks', async (picked) => {
    const { name } = picked
    const read = { ...preview, source: 'person' as const }
    mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(notFound).mockResolvedValueOnce(read).mockResolvedValueOnce({ session })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, { uri: `file:///${name}`, ...picked }) })
    expect(mockUpload).toHaveBeenCalledWith(`file:///${name}`, genericUpload.presignedUrl)
    expect(paths()).toEqual(['/v1/account/7/transaction/upload', PREVIEW_PATH])
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', preview: { source: 'none' } })

    // Still missing the amount: nothing to read yet.
    const partial = { ...mapping, columns: { date: 0, description: 1 } }
    await act(async () => { await hook.result.current.changeMapping(partial) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', mapping: partial, busy: null })

    await act(async () => { await hook.result.current.changeMapping(mapping) })
    expect(mockWrite.mock.calls[2]?.[0].path).toBe(PREVIEW_PATH)
    expect(mockWrite.mock.calls[2]?.[1].body).toEqual({ key: 'account-7-k1', mapping })
    expect(hook.result.current.state).toMatchObject({ preview: read, mapping, busy: null, failure: null })

    await act(async () => { await hook.result.current.confirmColumns() })
    expect(mockWrite.mock.calls[3]?.[1].body).toMatchObject({ fileName: name, format: 'statement', options: { mapping } })
    expect(hook.result.current.state.phase).toBe('staged')
    await hook.unmount(); client.clear()
  })

  it('keeps the chosen columns when reading with them fails, and reads again on request', async () => {
    const other = { ...mapping, dateFormat: 'MDY' as const }
    mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(preview).mockRejectedValueOnce(new ApiError('http', 429)).mockResolvedValueOnce(preview)
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    await act(async () => { await hook.result.current.changeMapping(other) })
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', mapping: other, busy: null, failure: { step: 'read', reason: 'rate-limited' } })

    await act(async () => { await hook.result.current.retryRead() })
    expect(mockWrite.mock.calls[3]?.[1].body).toEqual({ key: 'account-7-k1', mapping: other })
    expect(hook.result.current.state).toMatchObject({ mapping: other, failure: null })
    await hook.unmount(); client.clear()
  })

  it('keeps the columns when staging fails, so the person can try again', async () => {
    mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(preview).mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce({ session })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    await act(async () => { await hook.result.current.confirmColumns() })
    expect(hook.result.current.state).toMatchObject({ phase: 'columns', mapping, failure: { step: 'start', reason: 'network' } })
    expect(mockBlockAccess).not.toHaveBeenCalled()
    await act(async () => { await hook.result.current.confirmColumns() })
    expect(hook.result.current.state.phase).toBe('staged')
    await hook.unmount(); client.clear()
  })

  it('leaves a read behind once the person chose another file', async () => {
    let land: (value: unknown) => void = () => undefined
    mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(preview).mockReturnValueOnce(new Promise((resolve) => { land = resolve }))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    let reading: Promise<void> = Promise.resolve()
    await act(async () => { reading = hook.result.current.changeMapping({ ...mapping, invertAmounts: true }) })
    expect(hook.result.current.state).toMatchObject({ busy: 'reading' })
    await act(async () => { hook.result.current.reset() })
    await act(async () => { land(preview); await reading })
    expect(hook.result.current.state).toEqual({ phase: 'idle' })
    await hook.unmount(); client.clear()
  })

  it('says when the file could not be opened', async () => {
    mockWrite.mockResolvedValueOnce(genericUpload).mockRejectedValueOnce(new ApiError('http', 400))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'unreadable' })
    await hook.unmount(); client.clear()
  })

  it('stages an OFX file in its own format, without a column step, as web does', async () => {
    mockWrite.mockResolvedValueOnce(supportedUpload).mockResolvedValueOnce({ session })
    mockUpload.mockResolvedValue(undefined)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, { uri: 'file:///bank.qfx', name: 'bank.qfx' }) })

    expect(mockWrite.mock.calls[1]?.[1].body).toEqual({ accountId: 7, fileName: 'bank.qfx', format: 'ofx', key: 'account-7-k1' })
    expect(hook.result.current.state.phase).toBe('staged')
    await hook.unmount(); client.clear()
  })

  it.each([
    ['ofx', 'an OFX file with no extension', 'export', undefined],
    ['ofx', 'an OFX file named .csv', 'export.csv', 'text/csv'],
    ['qif', 'a QIF file named .dat', 'export.dat', 'application/octet-stream'],
  ])('stages %s the preview recognised without a column step: %s', async (format, _case, name, mimeType) => {
    mockWrite.mockResolvedValueOnce(genericUpload)
      .mockResolvedValueOnce({ ambiguousDateFormat: false, format, headers: [], invalidRows: 0, sample: [], source: 'none', totalRows: 0 })
      .mockResolvedValueOnce({ session: { ...session, format } })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    let staged: unknown = null
    await act(async () => { staged = await hook.result.current.start(7, { uri: 'file:///picked', name, mimeType }) })

    expect(paths()).toEqual(['/v1/account/7/transaction/upload', PREVIEW_PATH, SESSIONS_PATH])
    expect(mockWrite.mock.calls[2]?.[1].body).toEqual({ accountId: 7, fileName: name, format, key: 'account-7-k1' })
    expect(staged).toMatchObject({ id: session.id })
    expect(hook.result.current.state.phase).toBe('staged')
    expect(captured.mock.calls).toEqual([['import_started', { kind: 'transactions', format: 'statement' }]])
    await hook.unmount(); client.clear()
  })

  it.each([undefined, 'statement', 'generic-csv', 'newer-format'])('shows the preview when its format is %s', async (format) => {
    mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce({ ...preview, format })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    expect(hook.result.current.state.phase).toBe('columns')
    await hook.unmount(); client.clear()
  })

  describe('matching the columns again', () => {
    const unverified = { ...notFound, aiNotUsedReason: 'email_verification_required' as const }
    const matched = { ...preview, source: 'model' as const, mapping: { ...mapping, columns: { date: 0, description: 1, amount: 4 }, invertAmounts: true } }
    const begin = async () => {
      mockWrite.mockResolvedValueOnce(genericUpload).mockResolvedValueOnce(unverified)
      const { client, wrapper } = setup()
      const hook = await renderHook(() => useTransactionImport(), { wrapper })
      await act(async () => { await hook.result.current.start(7, file) })
      return { hook, retry: () => act(async () => { await hook.result.current.retryMatch() }), end: async () => { await hook.unmount(); client.clear() } }
    }

    it('takes the match on the same upload', async () => {
      const { hook, retry, end } = await begin()
      expect(hook.result.current.state).toMatchObject({ unmatched: { problem: 'email_verification_required', retried: false } })
      mockWrite.mockResolvedValueOnce(matched)
      await retry()
      expect(mockUpload).toHaveBeenCalledTimes(1)
      expect(mockWrite.mock.calls[2]?.[1].body).toEqual({ key: 'account-7-k1' })
      expect(hook.result.current.state).toMatchObject({ phase: 'columns', preview: { source: 'model' }, mapping: matched.mapping, busy: null, unmatched: null })
      await end()
    })

    it('keeps the columns the person picked, with their sign, and reads the file with them', async () => {
      const { hook, retry, end } = await begin()
      await act(async () => { await hook.result.current.changeMapping({ ...notFound.mapping, columns: { date: 0, debit: 2, credit: 3 } }) })
      mockWrite.mockResolvedValueOnce(matched).mockResolvedValueOnce({ ...preview, source: 'person' })
      await retry()
      // The match's own amount column is the one its `invertAmounts` was about.
      const kept = { ...mapping, columns: { date: 0, description: 1, debit: 2, credit: 3 }, invertAmounts: false }
      expect(mockWrite.mock.calls[3]?.[1].body).toEqual({ key: 'account-7-k1', mapping: kept })
      expect(hook.result.current.state).toMatchObject({ mapping: kept, preview: { source: 'person' }, busy: null, unmatched: null })
      await end()
    })

    it('keeps the match when the read that follows fails', async () => {
      const { hook, retry, end } = await begin()
      await act(async () => { await hook.result.current.changeMapping({ ...notFound.mapping, columns: { date: 0, description: 5 } }) })
      mockWrite.mockResolvedValueOnce(matched).mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce({ ...preview, source: 'person' })
      await retry()
      const kept = { ...matched.mapping, columns: { date: 0, description: 5, amount: 4 } }
      expect(hook.result.current.state).toMatchObject({ mapping: kept, failure: { step: 'read', reason: 'network' }, unmatched: null })
      await act(async () => { await hook.result.current.retryRead() })
      expect(hook.result.current.state).toMatchObject({ mapping: kept, failure: null, preview: { source: 'person' } })
      await end()
    })

    it.each([
      ['still unverified', unverified, 'email_verification_required'],
      ['the allowance used up', { ...notFound, aiNotUsedReason: 'ai_allowance_exhausted' }, 'ai_allowance_exhausted'],
      ['AI giving no answer', notFound, 'match_failed'],
      ['the request failing', new ApiError('network'), 'match_failed'],
    ])('says so with %s, keeps the picked columns, and can be tried again', async (_case, answer, problem) => {
      const { hook, retry, end } = await begin()
      const picked = { ...notFound.mapping, columns: { date: 3 } }
      await act(async () => { await hook.result.current.changeMapping(picked) })
      if (answer instanceof Error) mockWrite.mockRejectedValueOnce(answer)
      else mockWrite.mockResolvedValueOnce(answer)
      await retry()
      expect(hook.result.current.state).toMatchObject({ mapping: picked, busy: null, failure: null, unmatched: { problem, retried: true } })
      expect(captured.mock.calls.filter(([event]) => event === 'import_failed')).toEqual([])

      mockWrite.mockResolvedValueOnce(matched).mockResolvedValueOnce(preview)
      await retry()
      expect(hook.result.current.state).toMatchObject({ mapping: { columns: { date: 3, description: 1, amount: 4 }, invertAmounts: true }, unmatched: null })
      expect(mockUpload).toHaveBeenCalledTimes(1)
      await end()
    })

    it('reports too many tries and leaves the notice as it was', async () => {
      const { hook, retry, end } = await begin()
      mockWrite.mockRejectedValueOnce(new ApiError('http', 429))
      await retry()
      expect(hook.result.current.state).toMatchObject({ busy: null, failure: { step: 'match', reason: 'rate-limited' }, unmatched: { problem: 'email_verification_required', retried: false } })
      await end()
    })
  })

  it('stops before uploading for an unsupported bank on an API that reports no format', async () => {
    mockWrite.mockResolvedValueOnce(unsupportedUpload)

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    let staged: unknown = 'unset'
    await act(async () => { staged = await hook.result.current.start(7, file) })

    expect(staged).toBeNull()
    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'unsupported-bank' })
    expect(captured.mock.lastCall).toEqual(['import_failed', { kind: 'transactions', format: 'statement', step: 'upload', reason: 'unsupported_file' }])
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('stops before uploading when the API reports a format this build does not know', async () => {
    mockWrite.mockResolvedValueOnce({ ...supportedUpload, csvImportFormat: 'unknown' })

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })

    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'unknown-format' })
    expect(mockUpload).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it.each([
    ['a PDF', { name: 'statement.pdf' }, 'pdf'],
    ['a picture', { name: 'photo.jpg' }, 'unsupported-type'],
    ['a ZIP archive', { name: 'file.zip', mimeType: 'application/zip' }, 'unsupported-type'],
    ['an archive labelled as text', { name: 'file.zip', mimeType: 'text/plain' }, 'unsupported-type'],
    ['an empty statement', { name: 'file.csv', size: 0 }, 'empty'],
    ['a file over 5 MB', { name: 'statement.xlsx', size: 6 * 1024 * 1024 }, 'too-large'],
  ])('refuses %s before any request', async (_case, picked, reason) => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, { uri: 'file:///picked', ...picked }) })

    expect(hook.result.current.state).toEqual({ phase: 'error', reason })
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockUpload).not.toHaveBeenCalled()
    expect(captured.mock.calls).toEqual([
      ['import_started', { kind: 'transactions', format: 'statement' }],
      ['import_failed', { kind: 'transactions', format: 'statement', step: 'upload', reason: reason === 'too-large' ? 'size_limit' : reason === 'empty' ? 'empty_file' : 'unsupported_file' }],
    ])
    await hook.unmount(); client.clear()
  })

  it('reports upload-failed without staging the import when the presigned upload fails', async () => {
    resetFailures()
    mockWrite.mockResolvedValueOnce(supportedUpload)
    mockUpload.mockRejectedValue(new Error('network blip'))

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })

    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'upload-failed' })
    // Nobody is asked for a rating after it.
    expect(hasAnythingFailed()).toBe(true)
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('reports the demo guard when the demo refuses the upload', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('demo-forbidden', 403))

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })

    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'demo' })
    expect(mockUpload).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('classifies an MFA error and blocks access', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('mfa-required', 403))

    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })

    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'mfa' })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })

  it('resets back to idle', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactionImport(), { wrapper })
    await act(async () => { await hook.result.current.start(7, file) })
    expect(hook.result.current.state.phase).toBe('error')
    await act(async () => hook.result.current.reset())
    expect(hook.result.current.state).toEqual({ phase: 'idle' })
    await hook.unmount(); client.clear()
  })
})
