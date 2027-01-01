import { act, render } from '@testing-library/react-native'

import { noteHouseholdJoined } from '@/features/household/household-joins'
import { ApiError } from '@/lib/api/errors'

import { PairedEntryUndecided } from './paired-entry-choice'
import { transactionFixture } from './test-fixtures'
import { TransactionsRoute } from './transactions-route'

const mockComplete = jest.fn()
const mockWeeklySaved = jest.fn()
jest.mock('@/features/net-worth/return-visit-provider', () => ({ useReturnVisit: () => ({ visit: { beginWeeklySave: () => mockWeeklySaved, cancelWeekly: jest.fn(), checkWeeklyRole: jest.fn(), complete: mockComplete } }) }))
const mockUseTransactions = jest.fn()
const mockMutateAsync = jest.fn()
const mockMutateAmountAsync = jest.fn()
const mockMutateTransferAsync = jest.fn()
const mockSetSplitsAsync = jest.fn()
const mockRemoveSplitsAsync = jest.fn()
const mockBulkDeleteAsync = jest.fn()
const mockDeleteOneAsync = jest.fn()
const mockUnlinkAsync = jest.fn()
let mockParams: { accountId?: string; filter?: string; focus?: string | string[]; fromDate?: string; toDate?: string; [name: string]: string | string[] | undefined } = {}
const mockBlockAccess = jest.fn()
const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
let mockCanGoBack = true
const mockUseAccounts = jest.fn()
let mockCapturedProps: Record<string, unknown> = {}
let mockAiHidden = false
let mockCanWriteGroups = true
let mockFileStorage = true
let mockOcr = true
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ replace: mockReplace, push: mockPush, back: mockBack, canGoBack: () => mockCanGoBack }), usePreventRemove: () => jest.fn() }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en' } }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ blockAccess: mockBlockAccess }) }))
jest.mock('@/features/preferences/use-ai-hidden', () => ({ useAiHiddenPreference: () => mockAiHidden }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: (select: (features: { ai: { ocr: boolean }; fileStorage: boolean }) => boolean) => select({ ai: { ocr: mockOcr }, fileStorage: mockFileStorage }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ isLoading: true }) }))
const mockSetTags = jest.fn()
const tripTag = { tagKey: 5, name: 'Trip', color: '#ef4444' }
let mockTagsQuery: Record<string, unknown> = { isSuccess: true, data: { tags: [tripTag] } }
jest.mock('@/features/tags/use-tags', () => ({
  effectiveTagFilter: jest.requireActual('@/features/tags/use-tags').effectiveTagFilter,
  useTags: () => mockTagsQuery,
  useSetTransactionTags: () => ({ mutateAsync: mockSetTags, isPending: false }),
  useCreateTagForPicker: () => jest.fn(),
  toTagsState: (query: { data?: { tags: unknown[] } }) => query.data ? { status: 'loaded', tags: query.data.tags } : { status: 'error' },
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockUseAccounts() }))
jest.mock('./use-transactions', () => ({ useTransactions: (...args: unknown[]) => mockUseTransactions(...args) }))
jest.mock('./use-transaction-types', () => ({ useTransactionTypeNames: () => ['card_payment', 'income'] }))
jest.mock('./use-transactions-lead', () => ({ useTransactionsLead: () => ({ flows: { status: 'loading' }, reviewCount: { status: 'loading' } }) }))
jest.mock('./use-mark-reviewed', () => ({ useTransactionBulkActions: () => ({ mutateAsync: mockMutateAsync, isPending: false }) }))
jest.mock('./use-delete-transactions', () => ({
  ...jest.requireActual('./use-delete-transactions'),
  useDeleteTransactions: () => ({ bulk: { mutateAsync: mockBulkDeleteAsync, isPending: false }, single: { mutateAsync: mockDeleteOneAsync, isPending: false } }),
}))
jest.mock('@/features/accounts/use-opening-balance', () => ({ useOpeningBalance: () => jest.fn() }))
jest.mock('./use-edit-transaction-amount', () => ({ useEditTransactionAmount: () => ({ mutateAsync: mockMutateAmountAsync, isPending: false }) }))
jest.mock('./use-edit-transaction-transfer', () => ({ useEditTransactionTransfer: () => ({ mutateAsync: mockMutateTransferAsync, isPending: false }) }))
const mockAnswerAsync = jest.fn()
jest.mock('./use-answer-bank-wait', () => ({ useAnswerBankWait: () => ({ mutateAsync: mockAnswerAsync, isPending: false }) }))
jest.mock('./use-edit-transaction-attribution', () => ({ useEditTransactionAttribution: () => ({ mutateAsync: jest.fn(), isPending: false }) }))
let mockWriteAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockWriteAccess, refetch: jest.fn() }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS }))
jest.mock('./use-transaction-splits', () => ({ useSetTransactionSplits: () => ({ mutateAsync: mockSetSplitsAsync, isPending: false }), useRemoveTransactionSplits: () => ({ mutateAsync: mockRemoveSplitsAsync, isPending: false }) }))
jest.mock('./use-transaction-reimbursements', () => ({ useUnlinkReimbursement: () => ({ mutateAsync: mockUnlinkAsync, isPending: false }) }))
const mockGone = { asked: null as number | null, ids: new Set<number | null>(), check: jest.fn(async () => undefined) }
jest.mock('./use-transaction-gone', () => ({ useTransactionGone: (id: number | null) => { mockGone.asked = id; return { gone: mockGone.ids.has(id), check: mockGone.check } } }))
jest.mock('./transaction-reimbursement-screen', () => ({ TransactionReimbursementScreen: (props: { transaction: { id: number } }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{`reimburse ${props.transaction.id}`}</Native.Text> } }))
jest.mock('@/features/expense-groups/use-group-access', () => ({ useGroupAccess: () => ({ canWrite: mockCanWriteGroups, household: null, candidates: [] }) }))
jest.mock('@/features/goals/fund-from-goal-screen', () => ({ FundFromGoalScreen: (props: { transaction: { id: number } }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{`fund ${props.transaction.id}`}</Native.Text> } }))
jest.mock('@/features/expense-groups/split-with-group-screen', () => ({ SplitWithGroupScreen: (props: { transaction: { id: number }; canWrite: boolean }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{`share ${props.transaction.id} ${props.canWrite ? 'write' : 'read'}`}</Native.Text> } }))
jest.mock('./use-transfer-destinations', () => ({ useTransferDestinations: () => ({ accounts: [], portfolios: [{ key: 3, name: 'ETFs' }], goals: [] }) }))
type MockPromptProps = { suggestion: { fingerprint: string }; onCreate: (suggestion: unknown) => void }
const mockRuleSheets: { editor: { onClose: () => void; onSaved: (rule: unknown) => void } | null; prompt: MockPromptProps | null; seed: unknown } = { editor: null, prompt: null, seed: null }
const resetRuleSheets = () => { mockRuleSheets.prompt = null; mockRuleSheets.seed = null }
jest.mock('@/features/rules/rule-suggestion-prompt', () => ({ RuleSuggestionPrompt: (props: MockPromptProps) => { mockRuleSheets.prompt = props; return null } }))
jest.mock('@/features/rules/rule-editor-sheet', () => ({ RuleEditorSheet: (props: { seed: unknown; visible: boolean; onClose: () => void; onSaved: (rule: unknown) => void }) => { mockRuleSheets.seed = props.visible ? props.seed : null; mockRuleSheets.editor = props; return null } }))
jest.mock('./transactions-screen', () => ({ TransactionsScreen: (props: { state: { status: string } }) => { mockCapturedProps = props; const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{props.state.status}</Native.Text> } }))

describe('TransactionsRoute', () => {
  beforeEach(() => { mockParams = {}; mockCapturedProps = {}; mockAiHidden = false; mockOcr = true; mockFileStorage = true; mockBlockAccess.mockReset(); mockUseTransactions.mockReset(); mockUseAccounts.mockReset(); mockUseAccounts.mockReturnValue({ data: { accounts: [] } }); mockMutateAsync.mockReset(); mockMutateAmountAsync.mockReset(); mockSetSplitsAsync.mockReset(); mockRemoveSplitsAsync.mockReset(); mockUnlinkAsync.mockReset(); mockPush.mockReset() })

  describe('opened from a report figure', () => {
    const link = {
      categoryKeys: '9,10', direction: 'out', excludeNonSpending: 'true', excludeTransfers: 'true', fromDate: '2026-11-01T00:00:00.000Z', merchantKeys: '12',
      report: 'spending-by-category', statuses: 'BOOKED', tagKeys: '5', timezone: 'Europe/Lisbon', toDate: '2026-11-30T23:59:59.999Z',
    }
    beforeEach(() => {
      mockParams = link; mockCanGoBack = true; mockBack.mockReset(); mockReplace.mockReset()
      const row = { ...transactionFixture, transactionMerchantKey: { transactionMerchantKey: 12, name: 'Corner shop' } }
      mockUseTransactions.mockReturnValue({
        isInvalidAccountId: false, isAccessTransition: false, isLoading: false, refetch: jest.fn(),
        data: { transactions: [row], total: 1, hasMore: false, totalAmount: -42.5, completeness: { currencyCode: 'EUR', isComplete: true } },
      })
    })

    it('asks for the rows the figure counted and names where they come from', async () => {
      await render(<TransactionsRoute />)
      expect(mockUseTransactions).toHaveBeenCalledWith(expect.objectContaining({
        categoryIds: [9, 10], direction: 'out', excludeNonSpending: true, excludeTransfers: true, fromDate: link.fromDate, merchantIds: [12], statuses: ['BOOKED'], tagIds: [5], timeZone: 'Europe/Lisbon', toDate: link.toDate,
      }), null)
      expect(mockCapturedProps.reportSource).toEqual({
        report: 'spending-by-category', asCounted: true, totalAmount: -42.5, completeness: { currencyCode: 'EUR', isComplete: true }, merchants: [{ id: 12, name: 'Corner shop' }],
      })
    })

    it('says so once the filters are no longer the figure\'s', async () => {
      await render(<TransactionsRoute />)
      await act(async () => { (mockCapturedProps.onFiltersChange as (filters: object) => void)({ ...(mockCapturedProps.filters as object), categoryIds: [9] }) })
      expect(mockCapturedProps.reportSource).toMatchObject({ report: 'spending-by-category', asCounted: false })
    })

    it('goes back to the report as it was, or to Reports when there is none underneath', async () => {
      await render(<TransactionsRoute />)
      ;(mockCapturedProps.onBack as () => void)()
      expect(mockBack).toHaveBeenCalledTimes(1)
      mockCanGoBack = false
      ;(mockCapturedProps.onBack as () => void)()
      expect(mockReplace).toHaveBeenCalledWith('/reports')
    })

    it('is an ordinary ledger on any other link', async () => {
      mockParams = {}
      await render(<TransactionsRoute />)
      expect(mockCapturedProps.reportSource).toBeNull()
      ;(mockCapturedProps.onBack as () => void)()
      expect(mockReplace).toHaveBeenCalledWith('/accounts')
    })
  })

  it('navigates to the import screen, carrying the current account id when present', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    ;(mockCapturedProps.onImport as () => void)()
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/transactions/import' })

    mockParams = { accountId: '7' }
    await render(<TransactionsRoute perAccount />)
    ;(mockCapturedProps.onImport as () => void)()
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/transactions/import', params: { accountId: '7' } })
  })
  it('offers a rule from a transaction only to someone whose rules the API takes', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onCreateRule).toBeDefined()
    mockWriteAccess = 'refused'
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onCreateRule).toBeUndefined()
    mockWriteAccess = 'allowed'
  })
  it('offers no import on a server without file storage, where the upload would fail', async () => {
    mockFileStorage = false
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onImport).toBeUndefined()
    expect(mockCapturedProps.onCreate).toBeDefined()
  })
  it('navigates to the receipt-scan screen', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    ;(mockCapturedProps.onScanReceipt as () => void)()
    expect(mockPush).toHaveBeenCalledWith('/accounts/transactions/scan')
  })
  it('hides the receipt-scan action on a server that cannot read receipts', async () => {
    mockOcr = false
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onScanReceipt).toBeUndefined()
  })
  it('hides the receipt-scan action when the person hid AI', async () => {
    mockAiHidden = true
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onScanReceipt).toBeUndefined()
  })
  it('names no account on the all-accounts list, whatever account the first row is on', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [transactionFixture], total: 1, hasMore: false }, refetch: jest.fn() })
    mockUseAccounts.mockReturnValue({ data: { accounts: [{ accountKey: 7, accountName: 'Daily account' }] } })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.accountName).toBeNull()
  })
  it("names the account on a single-account list, even before it has a transaction", async () => {
    mockParams = { accountId: '7' }
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [], total: 0, hasMore: false }, refetch: jest.fn() })
    mockUseAccounts.mockReturnValue({ data: { accounts: [{ accountKey: 3, accountName: 'Other' }, { accountKey: 7, accountName: 'Daily account' }] } })
    await render(<TransactionsRoute perAccount />)
    expect(mockCapturedProps.accountName).toBe('Daily account')
    expect(mockCapturedProps.perAccount).toBe(true)
    expect(mockCapturedProps.lead).toBeUndefined()
  })
  it('hands the screen the accounts the caller can only view, and offers no add on a view-only ledger', async () => {
    mockParams = { accountId: '7' }
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [], total: 0, hasMore: false }, refetch: jest.fn() })
    mockUseAccounts.mockReturnValue({ data: { accounts: [{ accountKey: 3, accountName: 'Mine', myAccess: 'owner' }, { accountKey: 7, accountName: 'Joint', myAccess: 'read' }] } })
    await render(<TransactionsRoute perAccount />)
    expect([...(mockCapturedProps.readOnlyAccountIds as ReadonlySet<number>)]).toEqual([7])
    expect(mockCapturedProps.onCreate).toBeUndefined()
    expect(mockCapturedProps.onImport).toBeUndefined()
    expect(mockCapturedProps.onScanReceipt).toBeUndefined()
  })

  it('keeps adding on the all-accounts ledger while any account is writable, and drops it when none is', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [], total: 0, hasMore: false }, refetch: jest.fn() })
    mockUseAccounts.mockReturnValue({ data: { accounts: [{ accountKey: 3, myAccess: 'write' }, { accountKey: 7, myAccess: 'read' }] } })
    const first = await render(<TransactionsRoute />)
    expect(mockCapturedProps.onCreate).toEqual(expect.any(Function))
    await first.unmount()
    mockUseAccounts.mockReturnValue({ data: { accounts: [{ accountKey: 7, myAccess: 'read' }] } })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.onCreate).toBeUndefined()
    expect(mockCapturedProps.onImport).toBeUndefined()
  })

  it('reports the oldest account refresh as the list freshness, and passes the lead on as its hook reads it', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [], total: 0, hasMore: false }, refetch: jest.fn() })
    mockUseAccounts.mockReturnValue({ data: { accounts: [
      { accountKey: 1, accountName: 'A', refreshedAt: '2026-11-04T10:00:00.000Z', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } } },
      { accountKey: 2, accountName: 'B', refreshedAt: '2026-11-01T10:00:00.000Z', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } } },
      { accountKey: 3, accountName: 'Manual', refreshedAt: null, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } } },
    ] } })
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.freshness).toEqual({ kind: 'updated', at: '2026-11-01T10:00:00.000Z' })
    // The lead names its own currency (`useTransactionsLead`); the route takes none from an account.
    expect(mockCapturedProps).not.toHaveProperty('leadCurrency')
    expect(mockCapturedProps.lead).toEqual({ flows: { status: 'loading' }, reviewCount: { status: 'loading' } })
  })
  it('maps aggregate loading without inventing a tab', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<TransactionsRoute />)
    expect(view.getByText('loading')).toBeOnTheScreen()
    // Web opens on the last 60 days, so the list does too.
    expect(mockUseTransactions).toHaveBeenCalledWith({ fromDate: expect.any(String), toDate: expect.any(String) }, null)
    const [{ fromDate, toDate }] = mockUseTransactions.mock.calls[0] as [{ fromDate: string; toDate: string }]
    expect(Math.round((Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000)).toBe(61)
  })
  describe('whether the ledger holds any transaction at all', () => {
    const loaded = (transactions: unknown[]) => ({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions, total: transactions.length, hasMore: false }, refetch: jest.fn() })
    /** The list answers `list`; the one-row request with no filter answers `any` (or is still loading). */
    const serve = (list: unknown[], any: unknown[] | 'loading') => mockUseTransactions.mockImplementation((filters: { limit?: number }) => (
      filters.limit === 1
        ? any === 'loading' ? { isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() } : loaded(any)
        : loaded(list)
    ))

    it('asks once, with no date or filter, hidden rows included, and tells the screen an empty list is a filter matching nothing', async () => {
      serve([], [transactionFixture])
      await render(<TransactionsRoute />)
      expect(mockUseTransactions).toHaveBeenCalledWith({ includeHidden: true, limit: 1 }, null)
      expect(mockCapturedProps.hasAnyTransactions).toBe(true)
      expect((mockCapturedProps.state as { status: string }).status).toBe('loaded')
    })

    it('tells the screen there is nothing at all when even the unfiltered list is empty, an opening balance not counting', async () => {
      serve([], [{ ...transactionFixture, transactionKey: -3 }])
      await render(<TransactionsRoute />)
      expect(mockCapturedProps.hasAnyTransactions).toBe(false)
    })

    it('counts a failed answer as some, so an empty list never reads as nothing recorded', async () => {
      mockUseTransactions.mockImplementation((filters: { limit?: number }) => (
        filters.limit === 1
          ? { isInvalidAccountId: false, isAccessTransition: false, isLoading: false, isError: true, data: undefined, refetch: jest.fn() }
          : loaded([])
      ))
      await render(<TransactionsRoute />)
      expect(mockCapturedProps.hasAnyTransactions).toBe(true)
    })

    it('holds an empty list on loading until it knows, so it never flashes "nothing recorded yet"', async () => {
      serve([], 'loading')
      const view = await render(<TransactionsRoute />)
      expect(view.getByText('loading')).toBeOnTheScreen()
    })

    it('asks about the one account on a single-account list', async () => {
      mockParams = { accountId: '7' }
      serve([], [])
      await render(<TransactionsRoute perAccount />)
      expect(mockUseTransactions).toHaveBeenCalledWith({ includeHidden: true, limit: 1 }, 7)
      expect(mockCapturedProps.hasAnyTransactions).toBe(false)
    })
  })

  it('opens already filtered to the review inbox when Home asks for it', async () => {
    mockParams = { filter: 'unreviewed' }
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    // No date range: an unreviewed row older than the list's 60-day default must still show.
    // No transfers: Home's count leaves them out, so the list it opens does too.
    expect(mockUseTransactions).toHaveBeenCalledWith({ excludeTransfers: true, limit: 100, needsReview: true }, null)
  })
  it('only completes the return offer when the inbox review succeeds', async () => {
    mockParams = { filter: 'unreviewed' }
    mockUseTransactions.mockReturnValue({ isLoading: false, data: { transactions: [transactionFixture] }, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    const review = mockCapturedProps.onMarkReviewed as (id: number) => Promise<string>
    mockMutateAsync.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
    await act(async () => { await review(1) })
    expect(mockWeeklySaved).not.toHaveBeenCalled()
    expect(mockComplete).not.toHaveBeenCalled()
    await act(async () => { await review(1) })
    expect(mockComplete).toHaveBeenCalledTimes(1)
    expect(mockWeeklySaved).toHaveBeenCalledTimes(1)
  })
  it('passes the validated nested account id and maps not found', async () => {
    mockParams = { accountId: '7' }
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: undefined, isNotFound: true, refetch: jest.fn() })
    const view = await render(<TransactionsRoute perAccount />)
    expect(mockUseTransactions).toHaveBeenCalledWith({ fromDate: expect.any(String), toDate: expect.any(String) }, 7)
    expect(view.getByText('not-found')).toBeOnTheScreen()
  })

  it.each([
    ['demo-forbidden', 'demo', undefined],
    ['account-read-only', 'account-read-only', undefined],
    ['mfa-required', 'mfa', 'mfa-required'],
    ['cancelled', 'cancelled', undefined],
    ['network', 'network', undefined],
    ['http', 'error', undefined],
  ] as const)('maps %s without replay to distinct action result %s', async (code, expected, access) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAsync.mockRejectedValue(new ApiError(code))
    await render(<TransactionsRoute />)
    const result = await (mockCapturedProps.onBulkReview as (ids: number[]) => Promise<string>)([7, 4])
    expect(result).toBe(expected)
    expect(mockMutateAsync).toHaveBeenCalledTimes(1)
    expect(mockMutateAsync).toHaveBeenCalledWith({ type: 'review', transactionIds: [7, 4] })
    if (access) expect(mockBlockAccess).toHaveBeenCalledWith(access)
    else expect(mockBlockAccess).not.toHaveBeenCalled()
  })

  it.each([
    ['demo-forbidden', 'demo', undefined],
    ['mfa-required', 'mfa', 'mfa-required'],
    ['cancelled', 'cancelled', undefined],
    ['network', 'network', undefined],
    ['http', 'error', undefined],
  ] as const)('maps %s from an amount edit to distinct result %s', async (code, expected, access) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAmountAsync.mockRejectedValue(new ApiError(code))
    await render(<TransactionsRoute />)
    const result = await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string) => Promise<string>)(41, '9.99')
    expect(result).toBe(expected)
    expect(mockMutateAmountAsync).toHaveBeenCalledTimes(1)
    expect(mockMutateAmountAsync).toHaveBeenCalledWith({ transactionId: 41, updatedAmount: '9.99' })
    if (access) expect(mockBlockAccess).toHaveBeenCalledWith(access)
    else expect(mockBlockAccess).not.toHaveBeenCalled()
  })

  it.each([
    ['transaction_date_too_far', 'date-too-far'],
    ['transaction_date_in_future', 'date-in-future'],
  ])('tells the refusal %s of a date apart', async (serverCode, expected) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAmountAsync.mockRejectedValueOnce(new ApiError('http', 400, { serverCode }))
    await render(<TransactionsRoute />)
    const edit = mockCapturedProps.onEditAmount as (id: number, updatedAmount: undefined, description: undefined, transactionDate: string | null) => Promise<string>
    expect(await edit(41, undefined, undefined, '2026-12-30')).toBe(expected)
    mockMutateAmountAsync.mockResolvedValueOnce(undefined)
    expect(await edit(41, undefined, undefined, null)).toBe('success')
    expect(mockMutateAmountAsync).toHaveBeenLastCalledWith({ transactionId: 41, transactionDate: null })
  })

  it.each([
    [409, { serverCode: 'transaction_has_loan_repayment' }, 'loan-repayment'],
    [400, { serverCode: 'transaction_has_loan_repayment' }, 'loan-repayment'],
    [400, { serverCode: 'transaction_amount_above_original', max: 42.5, currency: 'EUR' }, { max: 42.5, currency: 'EUR' }],
    [409, { serverCode: 'transaction_linked_in_own_currency' }, 'linked'],
    [400, { serverCode: 'transaction_currency_mismatch' }, 'changed'],
    [404, { serverCode: 'not_found' }, 'changed'],
    [400, { serverCode: 'transaction_date_not_editable' }, 'changed'],
    [409, { serverCode: 'conflict' }, 'error'],
  ] as const)('says why an edit was refused: %s %o', async (status, options, expected) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAmountAsync.mockRejectedValueOnce(new ApiError('http', status, options))
    await render(<TransactionsRoute />)
    expect(await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string) => Promise<unknown>)(41, '45')).toEqual(expected)
  })

  it.each([[[7], { pathname: '/loans/[loanId]', params: { loanId: '7' } }], [[7, 8], '/loans']])('opens the loans %p a transaction pays', async (loanKeys, href) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    ;(mockCapturedProps.onOpenLoan as (keys: readonly number[]) => void)(loanKeys)
    expect(mockPush).toHaveBeenLastCalledWith(href)
  })

  it('finds out whether a row kept for its unsaved changes was deleted, again on a refresh and after a refused save', async () => {
    mockGone.ids = new Set([41]); mockGone.check.mockClear()
    const refetch = jest.fn()
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch })
    await render(<TransactionsRoute />)
    expect(mockGone.asked).toBeNull()
    expect(mockCapturedProps.keptRowGone).toBe(false)
    await act(async () => { (mockCapturedProps.onKeptRowChange as (id: number) => void)(41) })
    expect(mockCapturedProps.keptRowGone).toBe(true)
    await act(async () => { await (mockCapturedProps.onRefresh as () => Promise<void>)() })
    expect(mockGone.check).toHaveBeenCalledTimes(1)
    refetch.mockClear()
    mockMutateAmountAsync.mockRejectedValueOnce(new ApiError('http', 404, { serverCode: 'not_found' }))
    await act(async () => { await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string) => Promise<unknown>)(41, '45') })
    expect(mockGone.check).toHaveBeenCalledTimes(2)
    // The refusal says to open it again, which has to be the current one.
    expect(refetch).toHaveBeenCalled()
  })

  it('tells the list when the person has joined another household', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    const before = mockCapturedProps.household
    await act(async () => noteHouseholdJoined())
    expect(mockCapturedProps.household).not.toBe(before)
  })

  it('reports amount-edit success and passes the combined pending state through', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAmountAsync.mockResolvedValue(undefined)
    await render(<TransactionsRoute />)
    const result = await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string) => Promise<string>)(41, '9.99')
    expect(result).toBe('success')
    expect(mockCapturedProps.pending).toBe(false)
  })

  it.each([
    [true, 'hidden'],
    [false, 'unhidden'],
  ] as const)('maps onSetHidden(%s) to a %s bulk action', async (hidden, type) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAsync.mockResolvedValue(undefined)
    await render(<TransactionsRoute />)
    const result = await (mockCapturedProps.onSetHidden as (ids: number[], hidden: boolean) => Promise<string>)([7, 4], hidden)
    expect(result).toBe('success')
    expect(mockMutateAsync).toHaveBeenCalledWith({ type, transactionIds: [7, 4] })
  })

  it('sends the list\'s filters, not ids, for every matching row, and a tag change as its own action', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAsync.mockResolvedValue(undefined)
    await render(<TransactionsRoute />)
    await (mockCapturedProps.onSetHidden as (scope: 'matching', hidden: boolean) => Promise<string>)('matching', true)
    // The list's own filters: the date range it opened on.
    expect(mockMutateAsync).toHaveBeenLastCalledWith({ type: 'hidden', filter: (mockUseTransactions.mock.calls.filter(([filters]) => (filters as { limit?: number }).limit !== 1).at(-1) as unknown[])[0], accountId: null })
    await (mockCapturedProps.onBulkTag as (scope: number[], tagId: number, mode: string) => Promise<string>)([7], 5, 'remove')
    expect(mockMutateAsync).toHaveBeenLastCalledWith({ type: 'removeTag', tagId: 5, transactionIds: [7] })
  })

  it('reports what a bulk delete did, with the bank rows it skipped', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockBulkDeleteAsync.mockResolvedValue({ deletedTransactionIds: [7], skipped: [{ reason: 'bank_synced', transactionIds: [4] }] })
    await render(<TransactionsRoute />)
    const outcome = await (mockCapturedProps.onBulkDelete as (scope: number[]) => Promise<unknown>)([7, 4])
    expect(mockBulkDeleteAsync).toHaveBeenCalledWith({ transactionIds: [7, 4] })
    expect(outcome).toEqual({ result: 'success', deletedCount: 1, skippedIds: [4] })
  })

  it('tells a bank row\'s refused delete apart from other failures', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    const deleteOne = mockCapturedProps.onDeleteOne as (id: number) => Promise<string>
    mockDeleteOneAsync.mockRejectedValueOnce(new ApiError('http', 409))
    expect(await deleteOne(41)).toBe('bank-synced')
    mockDeleteOneAsync.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transfer_matching_busy' }))
    expect(await deleteOne(41)).toBe('busy')
    mockDeleteOneAsync.mockRejectedValueOnce(new PairedEntryUndecided())
    expect(await deleteOne(41)).toBe('dismissed')
    mockDeleteOneAsync.mockRejectedValueOnce(new ApiError('http', 500))
    expect(await deleteOne(41)).toBe('error')
    mockDeleteOneAsync.mockResolvedValueOnce(undefined)
    expect(await deleteOne(41)).toBe('success')
  })

  it('says a bulk delete has to wait while transfers are being matched', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    mockBulkDeleteAsync.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transfer_matching_busy' }))
    expect(await (mockCapturedProps.onBulkDelete as (scope: number[]) => Promise<unknown>)([7, 4])).toEqual({ result: 'busy' })
  })

  it('tells a cancelled question about a new amount apart from a failure', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    mockMutateAmountAsync.mockRejectedValueOnce(new PairedEntryUndecided())
    expect(await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string) => Promise<unknown>)(41, '9.99')).toBe('dismissed')
  })

  it('forwards an edited description alongside the amount', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateAmountAsync.mockResolvedValue(undefined)
    await render(<TransactionsRoute />)
    const result = await (mockCapturedProps.onEditAmount as (id: number, updatedAmount: string, description?: string) => Promise<string>)(41, '9.99', 'Corner shop groceries')
    expect(result).toBe('success')
    expect(mockMutateAmountAsync).toHaveBeenCalledWith({ transactionId: 41, updatedAmount: '9.99', description: 'Corner shop groceries' })
  })
  it('drops a deleted tag from the filter once the tags have loaded, not while loading or after an error', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<TransactionsRoute />)
    const filter = () => ({ shown: (mockCapturedProps.filters as { tagIds?: number[] }).tagIds, sent: mockUseTransactions.mock.calls.at(-2)![0].tagIds })
    const show = async (query: Record<string, unknown>) => { mockTagsQuery = query; await view.rerender(<TransactionsRoute />) }
    await show({ isSuccess: false, isLoading: true })
    await act(async () => { (mockCapturedProps.onFiltersChange as (filters: object) => void)({ tagIds: [5, 6] }) })
    expect(filter()).toEqual({ shown: [5, 6], sent: [5, 6] })
    await show({ isSuccess: false, isError: true, data: { tags: [tripTag] } })
    expect(filter()).toEqual({ shown: [5, 6], sent: [5, 6] })
    await show({ isSuccess: true, data: { tags: [tripTag] } })
    expect(filter()).toEqual({ shown: [5], sent: [5] })
    await show({ isSuccess: true, data: { tags: [] } })
    expect(filter()).toEqual({ shown: [], sent: [] })
    mockTagsQuery = { isSuccess: true, data: { tags: [tripTag] } }
  })

  it('passes the household tags through and maps a tag change to its result', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockSetTags.mockReset()
    mockSetTags.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('demo-forbidden'))
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.tags).toEqual({ status: 'loaded', tags: [{ tagKey: 5, name: 'Trip', color: '#ef4444' }] })
    const setTags = mockCapturedProps.onSetTags as (id: number, tagIds: readonly number[]) => Promise<string>
    await expect(setTags(41, [5])).resolves.toBe('success')
    expect(mockSetTags).toHaveBeenCalledWith({ transactionId: 41, tagIds: [5] })
    await expect(setTags(41, [])).resolves.toBe('demo')
  })

  it('passes transfer destinations through and maps a transfer change to its result', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateTransferAsync.mockReset()
    mockMutateTransferAsync.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('demo-forbidden'))
    await render(<TransactionsRoute />)
    expect(mockCapturedProps.transferDestinations).toEqual({ accounts: [], portfolios: [{ key: 3, name: 'ETFs' }], goals: [] })
    const setTransfer = mockCapturedProps.onSetTransfer as (draft: object) => Promise<string>
    const draft = { transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'portfolio', key: 3 } }
    await expect(setTransfer(draft)).resolves.toBe('success')
    expect(mockMutateTransferAsync).toHaveBeenCalledWith(draft)
    await expect(setTransfer(draft)).resolves.toBe('demo')
  })

  it.each([
    ['transfer_already_linked', 409, 'transfer-linked'],
    ['transfer_destination_not_manual', 400, 'destination-not-manual'],
    ['transfer_destination_not_found', 404, 'destination-not-found'],
    ['a_code_from_a_newer_server', 409, 'error'],
    // A server without these codes sends only the one of the status.
    ['not_found', 404, 'error'],
  ])('tells the refusal %s of a destination apart', async (serverCode, status, expected) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockMutateTransferAsync.mockReset()
    mockMutateTransferAsync.mockRejectedValueOnce(new ApiError('http', status, { serverCode }))
    await render(<TransactionsRoute />)
    const setTransfer = mockCapturedProps.onSetTransfer as (draft: object) => Promise<string>
    await expect(setTransfer({ transactionId: 41, direction: 'debit', transfer: true, destination: { type: 'account', key: 8 }, incoming: {} })).resolves.toBe(expected)
  })

  it("keeps another transaction's rule open when an earlier save finishes late", async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    resetRuleSheets()
    await render(<TransactionsRoute />)
    const create = (merchant: string) => act(async () => { (mockCapturedProps.onCreateRule as (row: unknown) => void)({ merchant, description: merchant, categoryId: 9 }) })
    await create('Corner shop')
    const late = mockRuleSheets.editor?.onSaved
    await act(async () => mockRuleSheets.editor?.onClose())
    await create('Bakery')
    await act(async () => late?.({ ruleKey: 1, name: 'Corner shop', active: true }))
    expect(mockRuleSheets.seed).toMatchObject({ name: 'Bakery' })
  })

  it('offers the rule a recategorization suggests, and opens the editor pre-filled with it', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const ruleSuggestion = {
      category: { categoryKey: 9, name: 'Family' },
      fingerprint: 'f'.repeat(64),
      matchCount: 3,
      rule: { name: 'TRF MB WAY', match: 'all', conditions: [{ field: 'description', operator: 'starts_with', source: 'cleaned', value: 'TRF MB WAY' }], actions: [{ type: 'set_category', categoryId: 9 }] },
      windowDays: 90,
    }
    mockMutateAsync.mockResolvedValue({ ruleSuggestion })
    resetRuleSheets()
    const view = await render(<TransactionsRoute />)

    await act(async () => { await expect((mockCapturedProps.onAssignCategory as (ids: number[], categoryId: number) => Promise<string>)([7, 4], 9)).resolves.toBe('success') })
    expect(mockRuleSheets.prompt?.suggestion).toEqual(ruleSuggestion)

    await act(async () => { mockRuleSheets.prompt?.onCreate(ruleSuggestion) })
    expect(mockRuleSheets.seed).toMatchObject({ name: 'TRF MB WAY', conditions: [{ field: 'description', operator: 'starts_with', value: 'TRF MB WAY' }], actions: [{ type: 'set_category', categoryId: '9' }] })
    view.unmount()
  })

  it.each([['split_invalid', 'split-invalid'], ['transaction_has_loan_repayment', 'split-loan-repayment'], ['transaction_in_expense_group', 'in-group']])('says why a split was refused: %s', async (serverCode, expected) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockSetSplitsAsync.mockRejectedValueOnce(new ApiError('http', 409, { serverCode }))
    await render(<TransactionsRoute />)
    expect(await (mockCapturedProps.onSaveSplit as (id: number, lines: readonly object[]) => Promise<string>)(41, [])).toBe(expected)
  })

  it('maps a saved split and a removed split to their results', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockSetSplitsAsync.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('demo-forbidden'))
    mockRemoveSplitsAsync.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('network'))
    await render(<TransactionsRoute />)
    const saveSplit = mockCapturedProps.onSaveSplit as (id: number, lines: readonly object[]) => Promise<string>
    const removeSplit = mockCapturedProps.onRemoveSplit as (id: number) => Promise<string>
    const lines = [{ categoryId: 3, amount: '-60', notes: null }, { categoryId: null, amount: '-40', notes: null }]
    await expect(saveSplit(41, lines)).resolves.toBe('success')
    expect(mockSetSplitsAsync).toHaveBeenCalledWith({ transactionId: 41, lines })
    await expect(saveSplit(41, lines)).resolves.toBe('demo')
    await expect(removeSplit(41)).resolves.toBe('success')
    expect(mockRemoveSplitsAsync).toHaveBeenCalledWith(41)
    await expect(removeSplit(41)).resolves.toBe('network')
  })

  it('maps a split refused because the transaction is shared in a group', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockSetSplitsAsync.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transaction_in_expense_group' }))
    await render(<TransactionsRoute />)
    const saveSplit = mockCapturedProps.onSaveSplit as (id: number, lines: readonly object[]) => Promise<string>
    await expect(saveSplit(41, [])).resolves.toBe('in-group')
  })

  it('opens "Split with group" over the list for the chosen row', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [{ ...transactionFixture, transactionKey: 41 }] }, refetch: jest.fn() })
    const view = await render(<TransactionsRoute />)
    expect(view.queryByText('share 41 write')).not.toBeOnTheScreen()
    await act(async () => { (mockCapturedProps.onSplitWithGroup as (row: { id: number }) => void)({ id: 41 }) })
    expect(view.getByText('share 41 write')).toBeOnTheScreen()
  })

  it('offers no "Split with group" to a household viewer', async () => {
    mockCanWriteGroups = false
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    try {
      await render(<TransactionsRoute />)
      expect(mockCapturedProps.onSplitWithGroup).toBeUndefined()
      expect(mockCapturedProps.onMarkReimbursement).toEqual(expect.any(Function))
    } finally {
      mockCanWriteGroups = true
    }
  })

  it('maps an unlink to its result, by the API’s reason', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockUnlinkAsync
      .mockResolvedValueOnce({ transactionReimbursementKey: 5 })
      .mockRejectedValueOnce(new ApiError('http', 404, { serverCode: 'not_found' }))
      .mockRejectedValueOnce(new ApiError('demo-forbidden', 403))
    await render(<TransactionsRoute />)
    const unlink = mockCapturedProps.onUnlinkReimbursement as (transactionId: number, linkId: number) => Promise<string>
    await expect(unlink(41, 5)).resolves.toBe('success')
    expect(mockUnlinkAsync).toHaveBeenCalledWith({ transactionId: 41, transactionReimbursementKey: 5 })
    await expect(unlink(41, 5)).resolves.toBe('not-found')
    await expect(unlink(41, 5)).resolves.toBe('demo')
  })

  it('opens "Mark as reimbursement" over the list for the chosen row', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [{ ...transactionFixture, transactionKey: 90 }] }, refetch: jest.fn() })
    const view = await render(<TransactionsRoute />)
    expect(view.queryByText('reimburse 90')).not.toBeOnTheScreen()
    await act(async () => { (mockCapturedProps.onMarkReimbursement as (row: { id: number }) => void)({ id: 90 }) })
    expect(view.getByText('reimburse 90')).toBeOnTheScreen()
  })

  it('opens "Fund from goal" over the list for the chosen row, and offers it to no household viewer', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: false, data: { transactions: [{ ...transactionFixture, transactionKey: 90 }] }, refetch: jest.fn() })
    const view = await render(<TransactionsRoute />)
    await act(async () => { (mockCapturedProps.onFundFromGoal as (row: { id: number }) => void)({ id: 90 }) })
    expect(view.getByText('fund 90')).toBeOnTheScreen()
    mockWriteAccess = 'read-only'
    try {
      await render(<TransactionsRoute />)
      expect(mockCapturedProps.onFundFromGoal).toBeUndefined()
    } finally {
      mockWriteAccess = 'allowed'
    }
  })

  it('answers whether the bank\u2019s balance has an entry, and tells a refused answer apart', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    const answer = mockCapturedProps.onAnswerBankWait as (id: number, included: boolean) => Promise<string>
    mockAnswerAsync.mockResolvedValueOnce(undefined)
    expect(await answer(41, false)).toBe('success')
    expect(mockAnswerAsync).toHaveBeenCalledWith({ transactionId: 41, included: false })
    mockAnswerAsync.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'transaction_not_waiting' }))
    expect(await answer(41, true)).toBe('not-waiting')
  })

  it('follows a link to a row that is not loaded into its account’s ledger, on its own day', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    await render(<TransactionsRoute />)
    const open = mockCapturedProps.onOpenTransaction as (linked: object) => void
    open({ transactionKey: 90, accountKey: 8, accountName: 'Card', description: null, merchantName: 'Shop', transactionDate: '2026-07-18T10:00:00.000Z', settlementAmount: 20, currencyCode: 'EUR' })
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/accounts/[accountId]/transactions',
      params: expect.objectContaining({ accountId: '8', focus: '90', fromDate: expect.any(String), toDate: expect.any(String) }),
    })
    open({ transactionKey: 91, accountKey: null, accountName: null, description: null, merchantName: null, transactionDate: null, settlementAmount: null, currencyCode: null })
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/accounts/transactions', params: { focus: '91' } })
  })

  it.each([{ focus: '9e1' }, { focus: '0x5a' }, { focus: '090' }, { focus: ['90', '91'] }])('ignores a noncanonical focus id %j', async ({ focus }) => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockParams = { accountId: '8', focus }
    await render(<TransactionsRoute perAccount />)
    expect(mockCapturedProps.focusTransactionId).toBeNull()
  })

  it('opens on a followed link’s day, in both directions, with that row expanded', async () => {
    mockUseTransactions.mockReturnValue({ isInvalidAccountId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    mockParams = { accountId: '8', focus: '90', fromDate: '2026-07-17T23:00:00.000Z', toDate: '2026-07-18T22:59:59.999Z' }
    await render(<TransactionsRoute perAccount />)
    expect(mockUseTransactions).toHaveBeenCalledWith({ fromDate: '2026-07-17T23:00:00.000Z', toDate: '2026-07-18T22:59:59.999Z', limit: 100 }, 8)
    expect(mockCapturedProps.focusTransactionId).toBe(90)
  })
})
