import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { TransactionImportRoute } from './transaction-import-route'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
const mockGetDocumentAsync = jest.fn()
const mockStartPdf = jest.fn()
const mockStart = jest.fn()
const mockReset = jest.fn()
const mockRead = jest.fn()
const mockConfirm = jest.fn()
const mockChangeMapping = jest.fn()
let mockStatementImport: object | null | undefined = null
let mockAiHidden = false
const mockRemember = jest.fn()
const mockForget = jest.fn()
let mockResume: { checking: boolean; pending: { sessionId: string; expiresAt: string | null } | null } = { checking: false, pending: null }
let mockReviewProps: Record<string, unknown> | null = null
let mockParams: Record<string, string | string[] | undefined> = {}
let mockUseAccounts: () => unknown = () => ({ data: undefined, isLoading: true })
const importStateOf = (state: { phase: string; [key: string]: unknown }) => ({ state, start: mockStart, selectPdf: jest.fn(), startPdf: mockStartPdf, reset: mockReset, confirmColumns: mockConfirm, changeMapping: mockChangeMapping, retryRead: jest.fn(), retryMatch: jest.fn() })
let mockImportState = importStateOf({ phase: 'idle' })

jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ push: mockPush, replace: mockReplace }), usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented) }))
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (...args: unknown[]) => mockGetDocumentAsync(...args) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockUseAccounts() }))
jest.mock('./use-transaction-import', () => ({ useTransactionImport: () => mockImportState }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 9, principalId: 'person-1', apiClient: { read: mockRead } } }) }))
jest.mock('@/lib/server/use-instance', () => ({ useSupportEmail: () => null, useStatementImportLimits: () => mockStatementImport }))
jest.mock('@/features/preferences/use-ai-hidden', () => ({ useAiHiddenPreference: () => mockAiHidden }))
jest.mock('./transaction-import-resume', () => ({
  useTransactionImportResume: (principalId: string | null) => ({ ...mockResume, principalId, remember: mockRemember, forget: mockForget }),
}))
jest.mock('./transaction-import-review-route', () => ({
  TransactionImportReviewRoute: (props: Record<string, unknown>) => {
    mockReviewProps = props
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text: MockText } = require('react-native') as typeof import('react-native')
    return <MockText testID="review">{`review ${String(props.sessionId)}`}</MockText>
  },
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><TransactionImportRoute /></I18nextProvider></QueryClientProvider>)
}

const accountsData = {
  accounts: [
    { accountKey: 7, accountName: 'Daily account', accountFinancialInstitutionKey: null, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 100, balance: 100, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' as const },
    { accountKey: 8, accountName: null, accountFinancialInstitutionKey: null, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 0, balance: 0, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' as const },
  ],
}

describe('TransactionImportRoute', () => {
  beforeEach(() => {
    mockPush.mockReset(); mockReplace.mockReset(); mockUsePreventRemove.mockClear()
    mockGetDocumentAsync.mockReset(); mockStart.mockReset(); mockStartPdf.mockReset(); mockReset.mockReset(); mockRead.mockReset(); mockConfirm.mockReset(); mockChangeMapping.mockReset(); mockStatementImport = null; mockAiHidden = false
    mockRemember.mockReset(); mockForget.mockReset(); mockResume = { checking: false, pending: null }; mockReviewProps = null
    mockParams = {}
    mockUseAccounts = () => ({ data: accountsData, isLoading: false })
    mockImportState = importStateOf({ phase: 'idle' })
  })

  it('lists mapped accounts, falling back to an unnamed label', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: /^Account,/ }))
    expect(view.getByRole('radio', { name: 'Daily account' })).toBeOnTheScreen()
    expect(view.getByRole('radio', { name: 'Unnamed account' })).toBeOnTheScreen()
  })

  it('offers every account the person may write to, another member\'s shared one by whose it is, and no view-only one', async () => {
    mockParams = { accountId: '7' }
    const creditCard = { statementCloseDay: 15, paymentDueDay: 5, creditLimit: null, minimumPaymentPercent: null }
    mockUseAccounts = () => ({ data: { accounts: [
      { ...accountsData.accounts[0], creditCard },
      { ...accountsData.accounts[0], creditCard, accountKey: 9, accountName: 'Joint', isOwnedByViewer: false, ownerFirstName: 'Ana', myAccess: 'write' as const },
      { ...accountsData.accounts[0], accountKey: 10, accountName: 'Ana savings', isOwnedByViewer: false, ownerFirstName: 'Ana', isPrivate: true, myAccess: 'read' as const },
    ] }, isLoading: false })
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.xml', name: 'a.xml' }] })
    mockStart.mockResolvedValue({ id: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: '2026-11-19T10:00:00.000Z' })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    await view.findByTestId('review')
    expect(mockReviewProps?.accounts).toEqual([
      { id: 7, name: 'Daily account', ownCard: true },
      { id: 9, name: 'Joint · Shared by Ana', ownCard: false },
    ])
  })

  it('offers no closed account to import into', async () => {
    mockUseAccounts = () => ({ data: { accounts: [
      accountsData.accounts[0],
      { ...accountsData.accounts[0], accountKey: 11, accountName: 'Old savings', closed: true },
    ] }, isLoading: false })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: /^Account,/ }))
    expect(view.getByRole('radio', { name: 'Daily account' })).toBeOnTheScreen()
    expect(view.queryByRole('radio', { name: 'Old savings' })).not.toBeOnTheScreen()
  })

  it('maps a file\'s accounts to no closed account', async () => {
    mockParams = { accountId: '7' }
    mockUseAccounts = () => ({ data: { accounts: [
      { ...accountsData.accounts[0], closed: false },
      { ...accountsData.accounts[0], accountKey: 11, accountName: 'Old savings', closed: true },
    ] }, isLoading: false })
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.xml', name: 'a.xml' }] })
    mockStart.mockResolvedValue({ id: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: '2026-11-19T10:00:00.000Z' })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    await view.findByTestId('review')
    expect(mockReviewProps?.accounts).toEqual([{ id: 7, name: 'Daily account', ownCard: false }])
  })

  it('preselects the account id from route params', async () => {
    mockParams = { accountId: '7' }
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Choose file' })).not.toBeDisabled()
  })

  it('offers no file picker for a deep link whose chosen account is closed', async () => {
    mockParams = { accountId: '7' }
    mockUseAccounts = () => ({ data: { accounts: [{ ...accountsData.accounts[0], closed: true }, accountsData.accounts[1]] }, isLoading: false })
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.csv', name: 'a.csv' }] })
    const view = await renderRoute()
    const button = view.getByRole('button', { name: 'Choose file' })
    expect(button).toBeDisabled()
    await fireEvent.press(button)
    expect(mockGetDocumentAsync).not.toHaveBeenCalled()
    expect(mockStart).not.toHaveBeenCalled()
  })

  it('offers a retry when accounts could not load instead of claiming there are no accounts', async () => {
    const refetch = jest.fn()
    mockUseAccounts = () => ({ data: undefined, isLoading: false, isError: true, refetch })
    const view = await renderRoute()
    expect(view.queryByText('No accounts are available to import into')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('starts the import with the selected account and picked file', async () => {
    mockParams = { accountId: '7' }
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.csv', name: 'a.csv' }] })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(mockGetDocumentAsync).toHaveBeenCalledWith(expect.objectContaining({ type: expect.arrayContaining(['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']) }))
    expect(mockStart).toHaveBeenCalledWith(7, { uri: 'file:///a.csv', name: 'a.csv' })
  })

  it('never starts the import when the picker is cancelled', async () => {
    mockParams = { accountId: '7' }
    mockGetDocumentAsync.mockResolvedValue({ canceled: true, assets: null })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(mockStart).not.toHaveBeenCalled()
  })

  it('lets an account without a supported bank choose an Excel file', async () => {
    mockParams = { accountId: '7' }
    mockUseAccounts = () => ({ data: { accounts: [{ ...accountsData.accounts[0], csvImportFormat: 'generic' as const }] }, isLoading: false })
    const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.xlsx', name: 'a.xlsx', mimeType: xlsx, size: 2048 }] })
    mockStart.mockResolvedValue(null)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(mockGetDocumentAsync.mock.calls[0]?.[0].type).toEqual(expect.arrayContaining([xlsx, 'application/vnd.ms-excel', 'application/zip']))
    expect(mockStart).toHaveBeenCalledWith(7, { uri: 'file:///a.xlsx', name: 'a.xlsx', mimeType: xlsx, size: 2048 })
  })

  it('shows the column step, and opens the review once its columns are confirmed', async () => {
    const mapping = { columns: { date: 0, description: 1, amount: 2 }, dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 0, invertAmounts: false }
    mockImportState = importStateOf({
      phase: 'columns', fileName: 'a.xlsx', mapping, matched: mapping, busy: null, failure: null, unmatched: null,
      preview: { ambiguousDateFormat: false, headers: ['A', 'B', 'C'], invalidRows: 0, mapping, sample: [], source: 'columns', totalRows: 3 },
    })
    const session = { id: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: '2026-11-19T10:00:00.000Z' }
    mockConfirm.mockResolvedValue(session)
    const view = await renderRoute()
    expect(view.getByText('a.xlsx')).toBeOnTheScreen()
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Review transactions' }))
    expect(await view.findByTestId('review')).toHaveTextContent(`review ${session.id}`)
    expect(mockRemember).toHaveBeenCalledWith(session)
  })

  it('asks before sending a PDF to AI, then reviews it on the chosen account', async () => {
    mockParams = { accountId: '7' }
    mockStatementImport = { maxBytes: 5000, maxPages: 10 }
    const file = { uri: 'file:///a.pdf', name: 'a.pdf', size: 4000 }
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [file] })
    mockStartPdf.mockResolvedValue({ id: 'pdf-session', expiresAt: null })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(view.getByText(/AI provider/)).toBeOnTheScreen()
    expect(view.getByText(/10 pages/)).toBeOnTheScreen()
    expect(mockImportState.selectPdf).toHaveBeenCalledWith(4000, 5000)
    expect(mockStart).not.toHaveBeenCalled()
    expect(mockStartPdf).not.toHaveBeenCalled()
    await fireEvent.press(view.getByTestId('read-pdf'))
    expect(mockStartPdf).toHaveBeenCalledWith(7, expect.objectContaining(file))
    expect(await view.findByTestId('review')).toHaveTextContent('review pdf-session')
  })

  it.each([
    ['no model', null, false],
    ['hidden AI', { maxBytes: 5000, maxPages: 10 }, true],
    ['oversize', { maxBytes: 100, maxPages: 10 }, false],
  ] as const)('does not offer to send a PDF with %s', async (_case, limits, hidden) => {
    mockParams = { accountId: '7' }
    mockStatementImport = limits
    mockAiHidden = hidden
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.pdf', name: 'a.pdf', size: 4000 }] })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(view.queryByTestId('read-pdf')).toBeNull()
    expect(mockStartPdf).not.toHaveBeenCalled()
  })

  it('does not open the picker for an account whose format this build does not know', async () => {
    mockParams = { accountId: '7' }
    mockUseAccounts = () => ({ data: { accounts: [{ ...accountsData.accounts[0], csvImportFormat: 'unknown' as const }] }, isLoading: false })
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Choose file' })).toBeDisabled()
    expect(mockGetDocumentAsync).not.toHaveBeenCalled()
  })

  it('navigates back to accounts on back and done', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
  })

  it('guards navigation away while an import is in flight, but not once it settles', async () => {
    mockImportState = importStateOf({ phase: 'starting' })
    await renderRoute()
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)

    mockImportState = importStateOf({ phase: 'error', reason: 'network' })
    await renderRoute()
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(false)
  })

  it('stops at review once the file is staged, and keeps the session to resume', async () => {
    mockParams = { accountId: '7' }
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.csv', name: 'a.csv' }] })
    const session = { id: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: '2026-11-19T10:00:00.000Z' }
    mockStart.mockResolvedValue(session)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(await view.findByTestId('review')).toHaveTextContent(`review ${session.id}`)
    expect(mockRemember).toHaveBeenCalledWith(session)
    expect(mockReviewProps).toMatchObject({ sessionId: session.id, expiresAt: session.expiresAt, accounts: [{ id: 7, name: 'Daily account' }, { id: 8, name: 'Unnamed account' }] })
  })

  it('stays on the picker when the import stopped before staging', async () => {
    mockParams = { accountId: '7' }
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.csv', name: 'a.csv' }] })
    mockStart.mockResolvedValue(null)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Choose file' }))
    expect(view.queryByTestId('review')).not.toBeOnTheScreen()
    expect(mockRemember).not.toHaveBeenCalled()
  })

  it('resumes an unfinished import when the person returns', async () => {
    mockResume = { checking: false, pending: { sessionId: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: '2026-11-19T10:00:00.000Z' } }
    const view = await renderRoute()
    expect(await view.findByTestId('review')).toHaveTextContent('review 0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e')
    expect(mockGetDocumentAsync).not.toHaveBeenCalled()
    expect(mockReviewProps).toMatchObject({ expiresAt: '2026-11-19T10:00:00.000Z' })
  })

  it('offers no new file while it looks for an unfinished import', async () => {
    mockParams = { accountId: '7' }
    mockResume = { checking: true, pending: null }
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Choose file' })).toBeDisabled()
  })

  it('stops resuming an import once its outcome is seen, and starts over on request', async () => {
    mockResume = { checking: false, pending: { sessionId: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: null } }
    const view = await renderRoute()
    await view.findByTestId('review')
    const props = mockReviewProps as { onFinished: () => void; onImportAnother: () => void }
    await act(async () => { props.onFinished() })
    expect(mockForget).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('review')).toBeOnTheScreen()

    await act(async () => { props.onImportAnother() })
    expect(mockForget).toHaveBeenCalledTimes(2)
    expect(mockReset).toHaveBeenCalled()
    expect(view.queryByTestId('review')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Choose file' })).toBeOnTheScreen()
  })

  it('forgets a finished import and leaves on done', async () => {
    mockResume = { checking: false, pending: { sessionId: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: null } }
    const view = await renderRoute()
    await view.findByTestId('review')
    await act(async () => { (mockReviewProps as { onDone: () => void }).onDone() })
    expect(mockForget).toHaveBeenCalled()
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
  })

  it('keeps the session when the person leaves the review', async () => {
    mockResume = { checking: false, pending: { sessionId: '0b3c9a52-7d3e-4c4e-9d55-6f1b2a3c4d5e', expiresAt: null } }
    const view = await renderRoute()
    await view.findByTestId('review')
    await act(async () => { (mockReviewProps as { onBack: () => void }).onBack() })
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
    expect(mockForget).not.toHaveBeenCalled()
  })
})
