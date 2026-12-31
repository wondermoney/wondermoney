import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, AppState } from 'react-native'

import { formatCurrency } from '@/lib/formatters/financial'
import { initMobileI18n } from '@/lib/i18n'
import { PrivacyModeProvider, renderedText } from '@/test/privacy-mode'

import { AccountDetailScreen, type AccountDetailData } from './account-detail-screen'
import { touchHeight } from '@/test/touch-target'

jest.mock('@/features/notifications/push-offer', () => ({
  PushOffer: ({ category }: { category: string }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <Native.Text>{category}</Native.Text>
  },
}))

const mockStatementDetail = jest.fn()
jest.mock('./use-credit-card-statement-detail', () => ({
  useCreditCardStatementDetail: () => mockStatementDetail(),
}))

const mockCapture = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))

const openBanking: AccountDetailData = {
  accountId: 42,
  accountName: 'Everyday',
  institutionDisplayName: 'Wonder Bank',
  isOwnedByViewer: true,
  isPrivate: false,
  originalBalance: 100,
  convertedBalance: 90.25,
  originalCurrencyCode: 'USD',
  primaryCurrencyCode: 'EUR',
  refreshedAt: '2026-07-17T10:00:00.000Z',
  source: 'open_banking',
  csvImportFormat: null,
}

async function renderScreen(state: React.ComponentProps<typeof AccountDetailScreen>['state'], extra: Partial<React.ComponentProps<typeof AccountDetailScreen>> = {}, hidden = false) {
  const i18n = await initMobileI18n('en')
  const back = jest.fn()
  const retry = jest.fn()
  const logout = jest.fn()
  const edit = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <AccountDetailScreen
        state={state}
        recentTransactions={{ status: 'loaded', rows: [], stale: false }}
        onBack={back}
        onRetry={retry}
        onRetryRecent={jest.fn()}
        onLogout={logout}
        onViewTransactions={jest.fn()}
        onEdit={edit}
        {...extra}
      />
    </I18nextProvider>,
    hidden ? { wrapper: PrivacyModeProvider } : undefined,
  )
  return { view, back, retry, logout, edit }
}

jest.mock('victory-native', () => ({ Area: () => null, CartesianChart: () => null, Line: () => null, Scatter: () => null }))

describe('AccountDetailScreen', () => {
  it('shows the expected balance right under the bank\u2019s, in the same currency, and opens its entries', async () => {
    const entry = { amount: -20, description: 'Lunch', merchantName: null, transactionDate: '2026-12-28T12:00:00.000Z', transactionKey: 9 }
    const onOpenExpectedEntry = jest.fn()
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, expectedBalance: { appuserCurrencyBalance: 72.2, balance: 80, entries: [entry] } } }, { onOpenExpectedEntry })
    expect(view.getByTestId('account-balance')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: `Expected balance, ${formatCurrency(72.2, { locale: 'en', currency: 'EUR' })}` }))
    await fireEvent.press(view.getByTestId('expected-balance-entry'))
    expect(onOpenExpectedEntry).toHaveBeenCalledWith(entry)
  })

  it('shows no expected balance when there is none', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, expectedBalance: null } })
    expect(view.queryByTestId('account-expected-balance')).toBeNull()
  })

  it('shows a card’s remaining installment commitment and its plans', async () => {
    const onOpenInstallmentPlan = jest.fn()
    const plan = { installmentPlanKey: 11, accountKey: 42, currency: 'USD', description: 'Laptop', purchaseDate: '2026-08-20', totalAmount: 100, installmentCount: 4, paidCount: 2, paidAmount: 50, remainingCount: 2, remainingAmount: 50 }
    const { view } = await renderScreen({ status: 'loaded', data: {
      ...openBanking,
      installmentPlans: {
        commitment: { status: 'loaded', data: { accountKey: 42, currency: 'USD', remainingAmount: 50, remainingCount: 2, activePlanCount: 1, nextInstallment: null } },
        plans: { status: 'loaded', data: [plan] },
        suggestions: { status: 'loaded', data: [] },
      },
    } }, { onOpenInstallmentPlan, onCreateInstallmentPlan: jest.fn(), onAcceptInstallmentSuggestion: jest.fn() })
    const remaining = formatCurrency(50, { locale: 'en', currency: 'USD' })
    expect(view.getByLabelText(`Still to charge, ${remaining}, 2 installments to come · 1 active plan`)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: new RegExp('^Laptop, Remaining') }))
    expect(onOpenInstallmentPlan).toHaveBeenCalledWith(11)
  })

  it('shows no installments section on an account that is not a card', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: openBanking }, { onOpenInstallmentPlan: jest.fn(), onCreateInstallmentPlan: jest.fn(), onAcceptInstallmentSuggestion: jest.fn() })
    expect(view.queryByTestId('installment-plans')).not.toBeOnTheScreen()
  })

  it('matches web: back link, name and institution, the balance figure, Edit and Back', async () => {
    const { view, back, edit } = await renderScreen({ status: 'loaded', data: openBanking })
    const converted = formatCurrency(90.25, { locale: 'en', currency: 'EUR' })
    expect(view.getByRole('header', { name: 'Everyday' })).toBeOnTheScreen()
    expect(view.getByText('Wonder Bank')).toBeOnTheScreen()
    // A USD account read in EUR leads with the EUR figure, the USD one beside it.
    expect(view.getByLabelText(`Account balance, ${converted}`)).toBeOnTheScreen()
    expect(view.getByText(/^Balances updated /)).toBeOnTheScreen()
    const button = view.getByRole('button', { name: 'Back' })
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44)
    await fireEvent.press(button)
    expect(back).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('image')).not.toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'Last transactions' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'View all' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Edit account' }))
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('dates a balance derived without the bank by when the bank last gave one', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, balanceDerivedAt: '2026-07-20T06:00:00.000Z' } })
    const hint = view.getByTestId('account-balance-as-of')
    // The bank's date, not the day the balance was derived.
    expect(hint).toHaveTextContent(/Jul 17, 2026/)
    expect(hint).not.toHaveTextContent(/Jul 20/)
  })

  const unavailable = { ...openBanking, bankUnavailableSince: new Date(2026, 11, 1, 12).toISOString() }

  it('dates the notice and offers a labelled review only on request', async () => {
    const onReviewBankConnection = jest.fn()
    const { view } = await renderScreen({ status: 'loaded', data: unavailable }, { onReviewBankConnection })
    expect(view.getByTestId('account-bank-unavailable')).toHaveTextContent(/Dec 1, 2026.*stopped sharing.*closed/)
    const review = view.getByRole('button', { name: 'Review bank connections' })
    expect(touchHeight(review)).toBeGreaterThanOrEqual(44)
    expect(onReviewBankConnection).not.toHaveBeenCalled()
    await fireEvent.press(review)
    expect(onReviewBankConnection).toHaveBeenCalledTimes(1)
  })

  it.each([
    { myAccess: 'write', isOwnedByViewer: false },
    { myAccess: 'read', isOwnedByViewer: true },
    { myAccess: 'owner', isOwnedByViewer: true },
  ] as const)('gives anonymous guidance without a usable action for %j', async (access) => {
    const data = { ...unavailable, ...access, ownerFirstName: 'Example', isPrivate: true }
    const { view } = await renderScreen({ status: 'loaded', data })
    const notice = view.getByTestId('account-bank-unavailable')
    expect(notice).toHaveTextContent(/Check with the bank/)
    expect(notice).not.toHaveTextContent(/Example|100|Wonder Bank/)
    expect(view.queryByRole('button', { name: /bank connections/i })).toBeNull()
  })

  it('allows a member to review their own connection while their account share stays read-only', async () => {
    const data = { ...unavailable, isOwnedByViewer: false, myAccess: 'read' as const }
    const { view } = await renderScreen({ status: 'loaded', data }, { onReviewBankConnection: jest.fn(), onCreateTransaction: jest.fn() })
    expect(view.getByRole('button', { name: 'Review bank connections' })).toBeOnTheScreen()
    expect(view.queryByTestId('account-add-transaction')).toBeNull()
  })

  it('keeps the review action accessible without revealing masked amounts', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: unavailable }, { onReviewBankConnection: jest.fn() }, true)
    await waitFor(() => expect(renderedText(view.toJSON())).not.toMatch(/90[.,]25|100[.,]00/))
    expect(view.getByRole('button', { name: 'Review bank connections' })).toBeOnTheScreen()
  })

  it.each([null, undefined, 'garbage'])('hides the notice and action without a valid date (%s)', async (bankUnavailableSince) => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, bankUnavailableSince } }, { onReviewBankConnection: jest.fn() })
    expect(view.queryByTestId('account-bank-unavailable')).toBeNull()
    expect(view.queryByRole('button', { name: /bank connections/i })).toBeNull()
  })

  it('shows no as-of line while the balance is the bank\u2019s own', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, balanceDerivedAt: null } })
    expect(view.queryByTestId('account-balance-as-of')).toBeNull()
  })

  it('leads an account with no exchange rate with its own balance, marked not converted', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, convertedBalance: null, fx: { status: 'missing', amount: 100, currency: 'USD' } } })
    const original = formatCurrency(100, { locale: 'en', currency: 'USD' })
    expect(view.getByLabelText(`Account balance, ${original}, Not converted. No exchange rate for USD yet, so this amount is shown in USD and left out of totals.`)).toBeOnTheScreen()
    expect(view.getByTestId('account-balance-fx-status')).toHaveTextContent('Not converted')
    expect(view.queryByText('Balance unavailable')).not.toBeOnTheScreen()
  })

  it('marks a balance converted at an old rate as estimated, with the rate date', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, fx: { status: 'provisional', rateDate: '2026-01-15' } } })
    expect(view.getByTestId('account-balance-fx-status')).toHaveTextContent(/Estimated.*Rate of Jan 15, 2026/)
  })

  it('marks nothing on a balance converted at a current rate', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, fx: { status: 'exact' } } })
    expect(view.queryByTestId('account-balance-fx-status')).not.toBeOnTheScreen()
  })

  it('adds a transaction from the title row and keeps edit and import behind the overflow menu', async () => {
    const onCreateTransaction = jest.fn()
    const onImportTransactions = jest.fn()
    const { view, edit } = await renderScreen({ status: 'loaded', data: openBanking }, { onCreateTransaction, onImportTransactions })
    const add = view.getByTestId('account-add-transaction')
    expect(add.props.accessibilityLabel).toBe('Add transaction')
    expect(touchHeight(add)).toBeGreaterThanOrEqual(44)
    await fireEvent.press(add)
    expect(onCreateTransaction).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('button', { name: 'Import transactions' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Import transactions' }))
    expect(onImportTransactions).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit account' }))
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('a manual account with no transactions lists the ways to fill it: a statement to import, one to add, or the bank instead', async () => {
    const handlers = { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn() }
    const { view } = await renderScreen({
      status: 'loaded',
      data: {
        ...openBanking,
        source: 'manual',
        balance: { status: 'loaded', data: [] },
        metrics: { status: 'loaded', summary: null },
        forecast: { status: 'unavailable' },
      },
    }, { ...handlers, measureEmptyActions: true })
    const card = view.getByTestId('account-first-transactions')
    let scroll = card.parent
    while (scroll && !scroll.props.onScroll) scroll = scroll.parent
    if (!scroll) throw new Error('Missing account scroll view')
    const initial = AppState.currentState
    try {
      AppState.currentState = 'active'
      await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
      // The card is in the lead section. Its own offset alone would put it in view.
      await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 180, height: 100 } } })
      expect(mockCapture).not.toHaveBeenCalled()
      if (!card.parent) throw new Error('Missing lead section')
      await fireEvent(card.parent, 'layout', { nativeEvent: { layout: { y: 500, height: 300 } } })
      expect(mockCapture).not.toHaveBeenCalled()
      for (const y of [400, 0, 400]) await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y } } })
      expect(mockCapture).toHaveBeenCalledTimes(1)
    } finally {
      AppState.currentState = initial
    }
    expect(view.getByText('This fills in once there are transactions.')).toBeOnTheScreen()
    expect(view.queryByTestId('account-metrics')).toBeNull()
    expect(view.queryByTestId('account-forecast')).toBeNull()
    await fireEvent.press(view.getByTestId('no-account-option-import'))
    expect(handlers.onImportTransactions).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('no-account-option-add'))
    expect(handlers.onCreateTransaction).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('no-account-option-connect'))
    expect(mockCapture.mock.calls.slice(-4)).toEqual([
      ['in_app_nudge_interacted', { action: 'shown', nudge: 'empty_account_actions' }],
      ['in_app_nudge_interacted', { nudge: 'empty_account_actions', action: 'clicked', choice: 'import' }],
      ['in_app_nudge_interacted', { nudge: 'empty_account_actions', action: 'clicked', choice: 'add' }],
      ['in_app_nudge_interacted', { nudge: 'empty_account_actions', action: 'clicked', choice: 'connect' }],
    ])
    expect(handlers.onConnectBank).toHaveBeenCalledTimes(1)
  })

  it('keeps section failures visible while a manual account is waiting for its first transaction', async () => {
    const { view } = await renderScreen({
      status: 'loaded',
      data: {
        ...openBanking,
        source: 'manual',
        balance: { status: 'loaded', data: [] },
        metrics: { status: 'error' },
        forecast: { status: 'error' },
      },
    })
    expect(view.getByTestId('account-metrics')).toBeOnTheScreen()
    expect(view.getByTestId('account-forecast')).toHaveTextContent('Could not load this section. Pull down to try again.')
  })

  it('names PDF alongside CSV when the import can read both', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, source: 'manual' } }, { onImportTransactions: jest.fn(), pdfAvailable: true })
    expect(view.getByTestId('no-account-option-import').props.accessibilityLabel).toMatch(/PDF.*CSV/)
  })

  it('without a statement import, the empty manual account leaves importing out', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, source: 'manual' } }, { onCreateTransaction: jest.fn(), onConnectBank: jest.fn() })
    expect(view.getByTestId('no-account-option-add')).toBeOnTheScreen()
    expect(view.getByTestId('no-account-option-connect')).toBeOnTheScreen()
    expect(view.queryByTestId('no-account-option-import')).not.toBeOnTheScreen()
  })

  it('an account with no transactions that is not manual keeps adding one, and no bank to connect', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: openBanking }, { onCreateTransaction: jest.fn(), onConnectBank: jest.fn() })
    expect(view.getByTestId('first-transactions-add')).toBeOnTheScreen()
    expect(view.queryByTestId('empty-account-actions')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Import a statement' })).not.toBeOnTheScreen()
  })

  it('a manual account with only its opening balance lists the three ways to fill it, each with one line', async () => {
    const opening = { kind: 'synthetic-initial-balance' as const, occurredAt: '2026-07-17T10:00:00.000Z', amount: 100, currencyCode: 'EUR' }
    const handlers = { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn() }
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, source: 'manual' } }, { ...handlers, recentTransactions: { status: 'loaded', rows: [opening], stale: false } })
    const section = view.getByTestId('account-first-transactions')
    expect(within(section).getAllByRole('button').map((button) => button.props.testID)).toEqual([
      'no-account-option-add', 'no-account-option-import', 'no-account-option-connect',
    ])
    expect(view.getByTestId('no-account-option-import').props.accessibilityLabel).toMatch(/CSV/)
    expect(view.getByTestId('no-account-option-import').props.accessibilityLabel).not.toMatch(/PDF/)
    await fireEvent.press(view.getByTestId('no-account-option-import'))
    expect(handlers.onImportTransactions).toHaveBeenCalledTimes(1)
  })

  it('a closed manual account, or one that holds an investment portfolio, gets none of them', async () => {
    const opening = { kind: 'synthetic-initial-balance' as const, occurredAt: '2026-07-17T10:00:00.000Z', amount: 100, currencyCode: 'EUR' }
    const handlers = { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn() }
    for (const [data, extra] of [
      [{ ...openBanking, source: 'manual' as const, closed: true }, {}],
      [{ ...openBanking, source: 'manual' as const }, { holdsPortfolio: true }],
    ] as const) {
      for (const rows of [[opening], []]) {
        const { view } = await renderScreen({ status: 'loaded', data }, { ...handlers, ...extra, recentTransactions: { status: 'loaded', rows, stale: false } })
        expect(view.queryByTestId('account-first-transactions')).not.toBeOnTheScreen()
        expect(view.queryByTestId('no-account-option-connect')).not.toBeOnTheScreen()
        await view.unmount()
      }
    }
  })

  it('a household viewer, or someone the account is shared with to view, gets none of them', async () => {
    const opening = { kind: 'synthetic-initial-balance' as const, occurredAt: '2026-07-17T10:00:00.000Z', amount: 100, currencyCode: 'EUR' }
    const handlers = { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn() }
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, source: 'manual', myAccess: 'read', isOwnedByViewer: false } }, { ...handlers, recentTransactions: { status: 'loaded', rows: [opening], stale: false } })
    expect(view.queryByTestId('account-first-transactions')).not.toBeOnTheScreen()
    expect(view.queryByTestId('no-account-option-connect')).not.toBeOnTheScreen()
  })

  it('a bank-linked account before its first sync is not asked for rows the sync will bring', async () => {
    const opening = { kind: 'synthetic-initial-balance' as const, occurredAt: '2026-07-17T10:00:00.000Z', amount: 100, currencyCode: 'EUR' }
    const { view } = await renderScreen({ status: 'loaded', data: openBanking }, { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn(), recentTransactions: { status: 'loaded', rows: [opening], stale: false } })
    expect(view.queryByTestId('account-first-transactions')).not.toBeOnTheScreen()
    expect(view.queryByTestId('no-account-option-connect')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Import a statement' })).not.toBeOnTheScreen()
  })

  it('a real transaction ends the offer of first transactions', async () => {
    const opening = { kind: 'synthetic-initial-balance' as const, occurredAt: '2026-07-17T10:00:00.000Z', amount: 100, currencyCode: 'EUR' }
    const handlers = { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onConnectBank: jest.fn() }
    const persisted = { kind: 'persisted' as const, displayName: 'Coffee', occurredAt: '2026-07-18T10:00:00.000Z', amount: -3, currencyCode: 'EUR', direction: 'debit' as const }
    const withReal = await renderScreen({ status: 'loaded', data: { ...openBanking, source: 'manual' } }, { ...handlers, recentTransactions: { status: 'loaded', rows: [persisted, opening], stale: false } })
    expect(withReal.view.queryByTestId('account-first-transactions')).not.toBeOnTheScreen()
  })

  it('on an account the caller can only view, offers no change: only its sharing, marked View only', async () => {
    const handlers = {
      onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onRecalculate: jest.fn(),
      onOpenInstallmentPlan: jest.fn(), onCreateInstallmentPlan: jest.fn(), onAcceptInstallmentSuggestion: jest.fn(),
    }
    const suggestion = { key: 's1', description: 'Phone', currency: 'USD', installmentAmount: 25, installmentCount: 4, matchedCount: 2, firstDate: '2026-08-01', lastDate: '2026-09-01', transactionKeys: [1, 2] }
    const plan = { installmentPlanKey: 11, accountKey: 42, currency: 'USD', description: 'Laptop', purchaseDate: '2026-08-20', totalAmount: 100, installmentCount: 4, paidCount: 2, paidAmount: 50, remainingCount: 2, remainingAmount: 50 }
    const { view, edit } = await renderScreen({ status: 'loaded', data: {
      ...openBanking,
      isOwnedByViewer: false,
      myAccess: 'read',
      installmentPlans: {
        commitment: { status: 'loaded', data: null },
        plans: { status: 'loaded', data: [plan] },
        suggestions: { status: 'loaded', data: [suggestion] as never },
      },
    } }, { ...handlers, recalculation: { phase: 'idle' } })
    expect(view.getByTestId('account-view-only')).toHaveTextContent('View only')
    expect(view.queryByTestId('account-add-transaction')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Add transaction' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit account' })).not.toBeOnTheScreen()
    // The plans still open (their own screen is view-only too); nothing adds or accepts one.
    expect(view.getByRole('button', { name: new RegExp('^Laptop, Remaining') })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Add plan' })).not.toBeOnTheScreen()
    expect(view.queryByTestId('installment-suggestions')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    expect(view.getAllByRole('menuitem').map((item) => item.props.accessibilityLabel)).toEqual(['Sharing'])
    await fireEvent.press(view.getByRole('menuitem', { name: 'Sharing' }))
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('recalculates balances from the overflow menu after a confirmation', async () => {
    const onRecalculate = jest.fn()
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const { view } = await renderScreen({ status: 'loaded', data: openBanking }, { onRecalculate, recalculation: { phase: 'idle' } })

    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Recalculate balances' }))
    expect(onRecalculate).not.toHaveBeenCalled()
    const buttons = alert.mock.calls[0]?.[2] ?? []
    buttons.find((button) => button.text === 'Recalculate')?.onPress?.()
    expect(onRecalculate).toHaveBeenCalledTimes(1)
    alert.mockRestore()
  })

  it('shows a recalculation running, then what it corrected', async () => {
    const running = await renderScreen({ status: 'loaded', data: openBanking }, { onRecalculate: jest.fn(), recalculation: { phase: 'running' } })
    expect(running.view.getByRole('alert', { name: 'Recalculating balances…' })).toBeOnTheScreen()

    const onDismissRecalculation = jest.fn()
    const done = await renderScreen({ status: 'loaded', data: openBanking }, {
      onRecalculate: jest.fn(),
      onDismissRecalculation,
      recalculation: { phase: 'done', result: { balanceAfter: 140, balanceBefore: 500, currency: 'USD', rowsChanged: 2 } },
    })
    const notice = done.view.getByTestId('account-recalculation')
    expect(within(notice).getByText('Balances recalculated: 2 transactions corrected')).toBeOnTheScreen()
    const before = formatCurrency(500, { locale: 'en', currency: 'USD' })
    const after = formatCurrency(140, { locale: 'en', currency: 'USD' })
    expect(within(notice).getByText(`Balance: ${before} → ${after}`)).toBeOnTheScreen()
    await fireEvent.press(within(notice).getByRole('button', { name: 'Dismiss' }))
    expect(onDismissRecalculation).toHaveBeenCalledTimes(1)

    const tooSoon = await renderScreen({ status: 'loaded', data: openBanking }, { onRecalculate: jest.fn(), recalculation: { phase: 'error', reason: 'too-soon' } })
    expect(tooSoon.view.getByRole('alert', { name: 'This account was recalculated less than a minute ago. Try again shortly.' })).toBeOnTheScreen()
  })

  it('preserves zero and null, avoids same-currency duplication, and omits freshness for manual accounts', async () => {
    const manual: AccountDetailData = {
      ...openBanking,
      accountName: null,
      institutionDisplayName: null,
      originalBalance: 0,
      convertedBalance: 0,
      originalCurrencyCode: 'EUR',
      source: 'manual',
      refreshedAt: null,
    }
    const { view } = await renderScreen({ status: 'loaded', data: manual })
    expect(view.getByRole('header', { name: 'Unnamed account' })).toBeOnTheScreen()
    expect(view.getByLabelText(/Account balance,.*0\.00/)).toBeOnTheScreen()
    expect(view.queryByText(/updated/i)).not.toBeOnTheScreen()

    const unavailable = await renderScreen({
      status: 'loaded',
      data: { ...openBanking, originalBalance: null, convertedBalance: null, refreshedAt: null },
    })
    expect(unavailable.view.getAllByText('Balance unavailable').length).toBeGreaterThan(0)
  })

  it('shows the forecast with the low point and the next projected payments', async () => {
    const low = formatCurrency(880, { locale: 'en', currency: 'USD' })
    const projected = formatCurrency(-120, { locale: 'en', currency: 'USD' })
    const { view } = await renderScreen({
      status: 'loaded',
      data: {
        ...openBanking,
        forecast: {
          status: 'loaded',
          series: {
            accountKey: 42,
            complete: true,
            currency: 'USD',
            lowPoint: { balance: 880, date: '2026-03-06' },
            openingBalance: 1000,
            points: [
              { balance: 1000, date: '2026-03-01' },
              { balance: 880, date: '2026-03-06' },
            ],
            projected: [
              { accountKey: 42, amount: 120, currency: 'USD', date: '2026-03-06', name: 'Rent', seriesKey: 1 },
            ],
          },
        },
      },
    })

    expect(view.getByRole('header', { name: 'Next expected payments' })).toBeOnTheScreen()
    expect(view.getByText('Low point in the next 30 days')).toBeOnTheScreen()
    expect(view.getByLabelText(low)).toBeOnTheScreen()
    expect(view.getByText('Rent')).toBeOnTheScreen()
    expect(view.getByLabelText(projected)).toBeOnTheScreen()
    expect(view.getByText('Not counted in reports')).toBeOnTheScreen()
  })

  it.each([
    ['after the line itself failed to refresh', 'USD', { balanceStale: true }, {}, /^Balance growth$/],
    ['in the chart’s currency', 'USD', {}, {}, /Balance growth, Today: \$950\.00, Projected balance, Mar 6, 2026: \$880\.00/],
    ['in another currency than the chart', 'EUR', {}, {}, /^Balance growth$/],
    ['after a failed refresh', 'USD', {}, { stale: true }, /^Balance growth$/],
  ])('draws the forecast the low point reads: %s', async (_name, balanceCurrencyCode, line, forecast, name) => {
    const day = (date: string, balance: number) => ({ x: new Date(`${date}T12:00:00`).getTime(), balance })
    const points = [{ balance: 950, date: '2026-03-02' }, { balance: 880, date: '2026-03-06' }]
    const { view } = await renderScreen({
      status: 'loaded',
      data: {
        ...openBanking,
        balance: { status: 'loaded', data: [day('2026-03-01', 1000), day('2026-03-02', 950)] },
        balanceCurrencyCode,
        ...line,
        forecast: { status: 'loaded', series: { accountKey: 42, complete: true, currency: 'USD', lowPoint: points[1], openingBalance: 950, points, projected: [] }, ...forecast },
      },
    })
    expect(within(view.getByTestId('account-balance-chart')).getByRole('image')).toHaveAccessibleName(name)
  })

  it('says the account cannot be projected yet instead of showing a zero', async () => {
    const { view } = await renderScreen({
      status: 'loaded',
      data: { ...openBanking, forecast: { status: 'unavailable' } },
    })

    expect(view.getByText('Not enough data to project this account yet.')).toBeOnTheScreen()
    expect(view.queryByText('Low point in the next 30 days')).not.toBeOnTheScreen()
  })

  it('shows the inflow, outflow and savings of the current month, compared with nothing', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, metrics: { status: 'loaded', summary: { inflowCurrent: 100, inflowPast: 50, outflowCurrent: 40, outflowPast: 20, inflowPct: 1, outflowPct: 1, netSavings: 60, netSavingsPast: 30, savingsRate: 0.6 } } } })
    for (const label of ['Inflow', 'Outflow', 'Saved', 'Current month']) expect(view.getByText(label)).toBeOnTheScreen()
    expect(view.queryByText('vs last period')).toBeNull()
  })

  it('handles loading, not found, stale, invalid, and access transition states', async () => {
    const loading = await renderScreen({ status: 'loading' })
    expect(loading.view.getByRole('progressbar', { name: 'Loading account' })).toBeOnTheScreen()

    const stale = await renderScreen({ status: 'refresh-error', data: openBanking })
    expect(stale.view.getByRole('alert', { name: 'Could not refresh. Showing previously loaded account details' })).toBeOnTheScreen()
    expect(stale.view.getByText('Everyday')).toBeOnTheScreen()

    for (const status of ['not-found', 'invalid-id', 'invalid-response', 'error'] as const) {
      const failed = await renderScreen({ status })
      expect(failed.view.queryByText('Everyday')).not.toBeOnTheScreen()
      expect(failed.view.getByRole('button', { name: 'Back' })).toBeOnTheScreen()
    }

    const access = await renderScreen({ status: 'access-transition' })
    expect(access.view.toJSON()).toBeNull()
  })

  it('keeps action text scalable', async () => {
    const { view } = await renderScreen({ status: 'error' })
    for (const [name, text] of [['Back', 'Accounts'], ['Retry', 'Retry'], ['Sign out', 'Sign out']] as const) {
      expect(within(view.getByRole('button', { name })).getByText(text).props.allowFontScaling).not.toBe(false)
    }
  })
})

describe('credit card statement', () => {
  const statement = {
    periodStart: '2026-01-01',
    periodEnd: '2026-01-31',
    dueDate: '2026-02-10',
    charges: 300,
    payments: 100,
    balance: 200,
    availableCredit: 800,
    isCurrent: true,
    status: 'closed' as const,
  }

  beforeEach(() => {
    mockStatementDetail.mockReturnValue({ isLoading: false, error: null, data: { statement: { ...statement, transactions: [{ transactionKey: 1, amount: 42, description: 'Cafe', merchantName: 'North Cafe', transactionDate: '2026-01-12' }] } }, refetch: jest.fn() })
  })

  it('lets the user retry a failed statement list without reloading the account', async () => {
    const onRetryStatements = jest.fn()
    const { view, retry } = await renderScreen(
      { status: 'loaded', data: { ...openBanking, creditCardStatement: { status: 'error' } } },
      { onRetryStatements },
    )
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryStatements).toHaveBeenCalledTimes(1)
    expect(retry).not.toHaveBeenCalled()
  })

  it('keeps the offer for the card owner when a household member views a statement', async () => {
    const { view } = await renderScreen({
      status: 'loaded',
      data: { ...openBanking, isOwnedByViewer: false, creditCardStatement: { status: 'loaded', statement, statements: [statement], creditLimit: null } },
    })
    expect(view.getByTestId('credit-card-statement')).toBeOnTheScreen()
    expect(view.queryByText('creditCardDueReminders')).toBeNull()
  })

  it('labels previously loaded statements after a refresh fails and retries the statement list', async () => {
    const onRetryStatements = jest.fn()
    const { view, retry } = await renderScreen(
      { status: 'loaded', data: { ...openBanking, creditCardStatement: { status: 'loaded', statement, statements: [statement], creditLimit: 1000, stale: true } } },
      { onRetryStatements },
    )
    expect(view.getByText('Statement balance')).toBeOnTheScreen()
    expect(view.getByText('Could not refresh. Showing previously loaded statements.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryStatements).toHaveBeenCalledTimes(1)
    expect(retry).not.toHaveBeenCalled()
  })

  it('shows the current statement balance, due date and available credit', async () => {
    const { view } = await renderScreen(
      { status: 'loaded', data: { ...openBanking, creditCard: { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null }, creditCardStatement: { status: 'loaded', statement, statements: [statement], creditLimit: 1000 } } },
    )
    expect(view.getByText('creditCardDueReminders')).toBeOnTheScreen()
    expect(view.getByTestId('credit-card-statement')).toBeOnTheScreen()
    expect(view.getByText('Statement balance')).toBeOnTheScreen()
    expect(view.getAllByText(formatCurrency(200, { locale: 'en', currency: 'USD' })).length).toBeGreaterThan(0)
    expect(view.getByText('Due date')).toBeOnTheScreen()
    expect(view.getAllByText(/Feb 10, 2026/).length).toBeGreaterThan(0)
    expect(view.getByText('Available credit')).toBeOnTheScreen()
    expect(view.getAllByText(formatCurrency(800, { locale: 'en', currency: 'USD' })).length).toBeGreaterThan(0)
    expect(view.getByTestId('credit-card-statement-history')).toBeOnTheScreen()
    expect(view.getByTestId('credit-card-statement-row-2026-01-31')).toBeOnTheScreen()
    expect(view.getByText('North Cafe')).toBeOnTheScreen()
    expect(view.getByText('Jan 12, 2026')).toBeOnTheScreen()
  })

  it('opens a chosen statement and shows a recoverable detail error without leaking rows', async () => {
    mockStatementDetail.mockReturnValue({ isLoading: false, error: new Error('offline'), data: undefined, refetch: jest.fn() })
    const older = { ...statement, periodStart: '2025-12-01', periodEnd: '2025-12-31', isCurrent: false, status: 'paid' as const }
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, creditCardStatement: { status: 'loaded', statement, statements: [older, statement], creditLimit: null } } })
    expect(view.getByTestId('credit-card-statement-row-2026-01-31').props.accessibilityState).toEqual({ selected: true })
    await fireEvent.press(view.getByTestId('credit-card-statement-row-2025-12-31'))
    expect(view.getByTestId('credit-card-statement-row-2025-12-31').props.accessibilityState).toEqual({ selected: true })
    expect(view.getByTestId('credit-card-statement-row-2026-01-31').props.accessibilityState).toEqual({ selected: false })
    expect(view.getByText('Could not load these transactions. Try again.')).toBeOnTheScreen()
    expect(view.queryByText('North Cafe')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })

  it('keeps already-loaded statement transactions visible if their refresh fails', async () => {
    mockStatementDetail.mockReturnValue({
      isLoading: false,
      error: new Error('offline'),
      data: { statement: { ...statement, transactions: [{ transactionKey: 1, amount: 42, description: 'Cafe', merchantName: 'North Cafe', transactionDate: '2026-01-12' }] } },
      refetch: jest.fn(),
    })
    const { view } = await renderScreen({ status: 'loaded', data: { ...openBanking, creditCardStatement: { status: 'loaded', statement, statements: [statement], creditLimit: null } } })
    expect(view.getByText('North Cafe')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })

  it('omits the section for an account that is not a card', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: openBanking })
    expect(view.queryByTestId('credit-card-statement')).not.toBeOnTheScreen()
  })
})
