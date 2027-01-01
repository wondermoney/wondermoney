import { router } from 'expo-router'
import { act, fireEvent, screen } from 'expo-router/testing-library'
import { Alert } from 'react-native'

import ProductTabsLayout from '@/app/(app)/(tabs)/_layout'
import { MoreRoute } from '@/features/more/more-route'
import { TransactionsRoute } from '@/features/transactions/transactions-route'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'
import { openRoute, page, pathname, swipe } from '@/test/real-router'

/** A form on a page that has other things on it, in the real router: a transaction in the list, and the feedback sheet over More. */

const mockEdit = jest.fn()
let mockSaving = false
const mockOther = { mutateAsync: jest.fn(), mutate: jest.fn(), isPending: false, isError: false, reset: jest.fn() }
const mockRead = (data: unknown) => ({ data, isSuccess: true, isLoading: false, refetch: jest.fn(async () => ({ data })) })

jest.mock('expo-linking', () => ({ ...jest.requireActual('expo-linking'), openURL: jest.fn(async () => true) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: null, signOut: jest.fn(), blockAccess: jest.fn() }), useOptionalProductRuntime: () => null }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: () => false, useFeature: () => false, useServerBuildInfo: () => null }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => mockRead(undefined) }))
jest.mock('@/features/preferences/use-ai-hidden', () => ({ useAiHiddenPreference: () => true }))
jest.mock('@/features/assistant/use-assistant-consent', () => ({ useAssistantAvailable: () => false }))
jest.mock('@/features/assistant-proposals/use-assistant-proposals', () => ({ usePendingProposalCount: () => ({ available: false, count: 0 }) }))
jest.mock('@/features/more/app-display-info', () => ({ getRuntimeAppDisplayInfo: () => ({ version: '1.0.0', environment: 'local' }), getRuntimeAppVersion: () => null }))

jest.mock('@/components/ui/date-field', () => jest.requireActual('@/features/transactions/test-date-field'))
jest.mock('@/features/transactions/transaction-attachments-section', () => ({ TransactionAttachmentsSection: () => null }))
jest.mock('@/features/transactions/use-transactions', () => ({ useTransactions: () => {
  const { transactionFixture } = jest.requireActual<typeof import('@/features/transactions/test-fixtures')>('@/features/transactions/test-fixtures')
  const card = { ...transactionFixture, dateEditable: true }
  const bakery = { ...card, transactionKey: 42, description: 'Bread', transactionMerchantKey: { name: 'Bakery' } }
  return mockRead({ transactions: [card, bakery], total: 2, hasMore: false })
} }))
jest.mock('@/features/transactions/use-edit-transaction-amount', () => ({ useEditTransactionAmount: () => ({ mutateAsync: mockEdit, isPending: mockSaving }) }))
jest.mock('@/features/transactions/use-transaction-types', () => ({ useTransactionTypeNames: () => [] }))
jest.mock('@/features/transactions/use-transactions-lead', () => ({ useTransactionsLead: () => ({ flows: { status: 'loading' }, reviewCount: { status: 'loading' } }) }))
jest.mock('@/features/transactions/use-mark-reviewed', () => ({ useTransactionBulkActions: () => mockOther }))
jest.mock('@/features/transactions/use-delete-transactions', () => ({ useDeleteTransactions: () => ({ bulk: mockOther, single: mockOther }), skippedBankSyncedIds: () => [] }))
jest.mock('@/features/transactions/use-answer-bank-wait', () => ({ useAnswerBankWait: () => mockOther }))
jest.mock('@/features/transactions/use-edit-transaction-transfer', () => ({ useEditTransactionTransfer: () => mockOther }))
jest.mock('@/features/transactions/use-edit-transaction-attribution', () => ({ useEditTransactionAttribution: () => mockOther }))
jest.mock('@/features/transactions/use-transaction-splits', () => ({ useSetTransactionSplits: () => mockOther, useRemoveTransactionSplits: () => mockOther }))
jest.mock('@/features/transactions/use-transaction-reimbursements', () => ({ useUnlinkReimbursement: () => mockOther }))
jest.mock('@/features/transactions/use-transaction-gone', () => ({ useTransactionGone: () => ({ gone: false, check: jest.fn() }) }))
jest.mock('@/features/transactions/use-transfer-destinations', () => ({ useTransferDestinations: () => ({ accounts: [], portfolios: [], goals: [] }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockRead({ accounts: [] }) }))
jest.mock('@/features/accounts/use-opening-balance', () => ({ useOpeningBalance: () => jest.fn() }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ isLoading: true }) }))
jest.mock('@/features/tags/use-tags', () => ({ ...jest.requireActual('@/features/tags/use-tags'), useTags: () => mockRead({ tags: [] }), useSetTransactionTags: () => mockOther, useCreateTagForPicker: () => jest.fn() }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/features/expense-groups/use-group-access', () => ({ useGroupAccess: () => ({ canWrite: false, household: null, candidates: [] }) }))
jest.mock('@/features/rules/rule-editor-sheet', () => ({ RuleEditorSheet: () => null }))
jest.mock('@/features/net-worth/return-visit-provider', () => ({ useReturnVisit: () => null }))

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }))
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)

const LEDGER = '/accounts/7/transactions'
const openTransaction = async () => {
  await openRoute({ 'accounts/[accountId]/index': page('Account'), 'accounts/[accountId]/transactions': function Ledger() { return <TransactionsRoute perAccount /> } }, LEDGER)
  await press(/^Corner shop,/)
  await press('Edit transaction')
}
const editing = (name = 'Card purchase') => () => screen.queryByLabelText('Transaction description')?.props.value === name
const ledgerOpen = () => pathname() === LEDGER

beforeEach(() => { mockEdit.mockReset().mockResolvedValue(undefined); mockSaving = false })

describe('editing a transaction in the list', () => {
  it.each([
    ['the swipe back', swipe],
    ["the page's own way back", () => press('Back')],
  ])('asks once through %s', async (_way, leave) => {
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await expectAskedBeforeClosing(leave, ledgerOpen)
  })

  it.each([
    ['Cancel', async () => { await press('Cancel') }],
    ['editing another one', async () => { await press('Actions for Bakery'); await fireEvent.press(screen.getByRole('menuitem', { name: 'Edit transaction' })) }],
  ])('asks before %s closes a changed one', async (_what, leave) => {
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await expectAskedBeforeClosing(leave, editing('Team lunch'))
    expect(ledgerOpen()).toBe(true)
  })

  it('asks for a changed amount too', async () => {
    await openTransaction()
    await fireEvent.changeText(screen.getByTestId('transaction-edit-amount'), '11')
    await expectAskedBeforeClosing(() => press('Cancel'), () => screen.queryByTestId('transaction-edit-amount') !== null)
  })

  it.each([['untouched', false], ['changed back', true]])('closes at once %s', async (_state, changed) => {
    for (const [leave, isOpen] of [[() => press('Cancel'), editing()], [swipe, ledgerOpen]] as const) {
      await openTransaction()
      if (changed) { await type('Transaction description', 'Team lunch'); await type('Transaction description', 'Card purchase') }
      await expectClosedAtOnce(leave, isOpen)
    }
  })

  it('leaves at once after a save, and asks after a refused one', async () => {
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await press('Save changes')
    expect(mockEdit).toHaveBeenCalledTimes(1)
    await expectClosedAtOnce(swipe, ledgerOpen)

    mockEdit.mockRejectedValue(new Error('refused'))
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await press('Save changes')
    await expectAskedBeforeClosing(swipe, ledgerOpen)
  })

  it('keeps what was typed while its details are hidden', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await press(/^Corner shop,/)
    expect(editing('Team lunch')()).toBe(false)
    await press('Actions for Corner shop')
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Edit transaction' }))
    expect(editing('Team lunch')()).toBe(true)
    expect(alert).not.toHaveBeenCalled()
  })

  it('keeps what was typed over another date range, and still asks before the page is left', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    await openTransaction()
    await type('Transaction description', 'Team lunch')
    await press(/^Date range,/)
    await fireEvent.press(screen.getByRole('radio', { name: 'All dates' }))
    expect(alert).not.toHaveBeenCalled()
    expect(editing('Team lunch')()).toBe(true)
    await expectAskedBeforeClosing(swipe, ledgerOpen)
  })

  it('stays without asking while its save runs', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    mockSaving = true
    await openRoute({ 'accounts/[accountId]/index': page('Account'), 'accounts/[accountId]/transactions': function Ledger() { return <TransactionsRoute perAccount /> } }, LEDGER)
    await swipe()
    expect(ledgerOpen()).toBe(true)
    expect(alert).not.toHaveBeenCalled()
  })
})

describe('feedback over the More page', () => {
  const openFeedback = async () => {
    await openRoute({
      '(app)/(tabs)/_layout': ProductTabsLayout, '(app)/(tabs)/more': MoreRoute,
      ...Object.fromEntries(['accounts', 'budgets', 'portfolio'].map((tab) => [`(app)/(tabs)/${tab}`, page(tab)])),
    }, '/more')
    await press('Share feedback, opens in the app')
  }
  const moreOpen = () => pathname() === '/more'
  const message = () => screen.queryByLabelText('Your feedback', { includeHiddenElements: true })

  // It is a sheet: the page under it can't be swiped back while it is open.
  const close = () => fireEvent.press(screen.getAllByRole('button', { name: 'Close' })[0]!)

  it.each([
    ['Close', close],
    ['Android Back', () => fireEvent(screen.getByTestId('feedback-sheet'), 'requestClose')],
  ])('asks once through %s, which closes only the feedback', async (_way, leave) => {
    await openFeedback()
    await type('Your feedback', 'The chart is slow')
    await expectAskedBeforeClosing(leave, () => message() !== null)
    expect(moreOpen()).toBe(true)
  })

  it.each([['untouched', false], ['changed back', true]])('closes at once %s', async (_state, changed) => {
    await openFeedback()
    if (changed) { await type('Your feedback', 'The'); await type('Your feedback', '') }
    await expectClosedAtOnce(close, () => message() !== null)
    expect(moreOpen()).toBe(true)
  })

  it('leaves at once after it was sent', async () => {
    await openFeedback()
    await fireEvent.press(screen.getByRole('radio', { name: 'Bug' }))
    await type('Your feedback', 'The chart is slow')
    await press('Send feedback')
    expect(captureAnalyticsEvent).toHaveBeenCalledWith('feedback_submitted', { category: 'bug' })
    expect(message()).toBeNull()
    await expectClosedAtOnce(swipe, moreOpen)
  })

  it('keeps the message while another tab is open', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    await openFeedback()
    await type('Your feedback', 'The chart is slow')
    await act(async () => router.navigate('/accounts'))
    expect(pathname()).toBe('/accounts')
    await act(async () => router.navigate('/more'))
    expect(message()?.props.value).toBe('The chart is slow')
    expect(alert).not.toHaveBeenCalled()
  })
})
