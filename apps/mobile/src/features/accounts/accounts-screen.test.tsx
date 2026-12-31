import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { NO_HOUSEHOLD_MEMBERS } from '@/features/household/member-attribution'
import { formatCurrency } from '@/lib/formatters/financial'
import { initMobileI18n } from '@/lib/i18n'
import { touchHeight } from '@/test/touch-target'

import { accountsResponseSchema } from './accounts-contract'
import { AccountsScreen, type AccountsData, type AccountsInsights } from './accounts-screen'
import { mapAccounts } from './accounts-view-model'
import { estimatedTransactionFixture, transactionFixture, unconvertedTransactionFixture } from '@/features/transactions/test-fixtures'
import { mapTransactions } from '@/features/transactions/transactions-view-model'

// The charts draw on a Skia canvas this jest environment can't host; a stand-in keeps the
// screen's own logic under test (see portfolio-performance-chart.test.tsx).
jest.mock('victory-native', () => ({
  CartesianChart: (props: { children: (args: { points: Record<string, unknown>; chartBounds: { bottom: number }; yScale: () => number }) => React.ReactNode }) =>
    props.children({ points: { value: [], gain: [], loss: [] }, chartBounds: { bottom: 0 }, yScale: () => 0 }),
  Area: () => null,
  Bar: () => null,
  Line: () => null,
}))

const data: AccountsData = {
  accounts: [
    { accountId: 1, accountName: 'Current account', institutionDisplayName: 'Bank One', isOwnedByViewer: true, isPrivate: false, source: 'open_banking', csvImportFormat: null, originalBalance: 0, originalCurrencyCode: 'EUR', primaryCurrencyCode: 'EUR', convertedBalance: 0, refreshedAt: '2026-07-17T10:00:00Z' },
    { accountId: 2, accountName: null, institutionDisplayName: null, isOwnedByViewer: true, isPrivate: true, source: 'manual', csvImportFormat: null, originalBalance: null, originalCurrencyCode: 'EUR', primaryCurrencyCode: 'EUR', convertedBalance: null, refreshedAt: null },
    { accountId: 3, accountName: 'Yen savings', institutionDisplayName: 'Bank Two', isOwnedByViewer: false, ownerFirstName: 'Ana', isPrivate: false, source: 'open_banking', csvImportFormat: null, originalBalance: 1200, originalCurrencyCode: 'JPY', primaryCurrencyCode: 'EUR', convertedBalance: 7.2, refreshedAt: 'invalid' },
  ],
  currencyCode: 'EUR',
}

const complete: AccountsData = {
  currencyCode: 'EUR',
  accounts: [
    { ...data.accounts[0]!, convertedBalance: 1000, originalBalance: 1000 },
    { ...data.accounts[2]!, convertedBalance: 7.2 },
  ],
}

const insights: AccountsInsights = {
  timeframe: 'YTD',
  metrics: { status: 'loaded', summary: { inflowCurrent: 300, inflowPast: 100, outflowCurrent: 120, outflowPast: 60, inflowPct: 2, outflowPct: 1, netSavings: 180, netSavingsPast: 40, savingsRate: 0.6 } },
  categories: { status: 'loaded', data: [{ id: 4, name: 'Groceries', amount: -75, currency: 'EUR', transactionCount: 3 }] },
  balance: { status: 'loaded', data: [] },
  transactions: { status: 'loaded', data: [] },
  cashflow: { status: 'loaded', data: { months: [], currency: 'EUR' } },
}

async function renderScreen(state: React.ComponentProps<typeof AccountsScreen>['state'], extra: Partial<React.ComponentProps<typeof AccountsScreen>> = {}) {
  const i18n = await initMobileI18n('en')
  const refresh = jest.fn()
  const logout = jest.fn()
  const selectAccount = jest.fn()
  const createAccount = jest.fn()
  const props = { state, onRefresh: refresh, onLogout: logout, onSelectAccount: selectAccount, onCreateAccount: createAccount, onViewTransactions: jest.fn(), ...extra }
  const screen = (changes: Partial<typeof props> = {}) => (
    <I18nextProvider i18n={i18n}><AccountsScreen {...props} {...changes} /></I18nextProvider>
  )
  const view = await render(screen())
  const rerender = (changes: Partial<typeof props>) => view.rerender(screen(changes))
  return { view, refresh, logout, selectAccount, createAccount, rerender }
}

describe('AccountsScreen', () => {
  it('leads with the total, what it covers and how it moved, then the flows, with one add action', async () => {
    const onTimeframeChange = jest.fn()
    const onCreateTransaction = jest.fn()
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights } }, { onTimeframeChange, onCreateTransaction })
    expect(view.getByRole('header', { name: 'Accounts' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add account' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Add transaction' }))
    expect(onCreateTransaction).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('accounts-total-balance')).toHaveTextContent(/in 2 accounts/)
    // Money in less money out, over the period the calendar button names.
    expect(view.getByTestId('accounts-change')).toHaveTextContent('+€180.00this year')
    expect(view.getByTestId('accounts-metrics')).toHaveTextContent('Inflow€300.00Outflow€120.00Saved€180.00')
    const headers = view.getAllByRole('header').map((node) => node.props.children)
    expect(headers).toEqual(['Accounts', 'Balances', 'Last transactions', 'Spending by category'])
    expect(view.queryByText('This fills in once there are transactions.')).toBeNull()
    expect(view.getByText('Groceries')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Period, Year to Date' }))
    await fireEvent.press(view.getByRole('radio', { name: '1 Month' }))
    expect(onTimeframeChange).toHaveBeenCalledWith('1M')
  })

  it('compares nothing over all time, and says nothing of the change while some money is unconverted', async () => {
    const all = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, timeframe: 'ALL' } } })
    expect(all.view.queryByTestId('accounts-change')).toBeNull()
    all.view.unmount()
    const metrics = { ...insights.metrics, completeness: { currencyCode: 'EUR', isComplete: false, unconvertedTransactions: 1, unconvertedCurrencies: ['USD'] } } as AccountsInsights['metrics']
    const partial = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, metrics } } })
    expect(partial.view.queryByTestId('accounts-change')).toBeNull()
    expect(partial.view.getByTestId('account-metrics-unconverted')).toBeOnTheScreen()
  })

  it('draws what was left each month oldest first, a year at most, with every month read out', async () => {
    const months = Array.from({ length: 14 }, (_, index) => ({ date: new Date(Date.UTC(2026, 11 - index, 1)).toISOString(), amount: index === 0 ? -50 : 100 }))
    const cashflow = { status: 'loaded' as const, data: { months, currency: 'EUR' } }
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, cashflow } } }, { today: new Date(2026, 11, 24) })
    expect(view.getByText('Last 12 months')).toBeOnTheScreen()
    const read = view.getAllByLabelText(/^[A-Z][a-z]{2}, -?€/).map((node) => node.props.accessibilityLabel)
    expect(read).toHaveLength(12)
    expect(read[0]).toBe('Jan, €100')
    expect(read[11]).toBe('Dec, -€50')
    // On a long range only this month's figure is drawn.
    expect(view.getByTestId('accounts-months')).toHaveTextContent('JanFebMarAprMayJunJulAugSepOctNov-€50Dec')
  })

  it('dates a connection only when it has fallen behind, since the total is dated', async () => {
    const account = { ...complete.accounts[0]!, syncStaleness: 'fresh' as const }
    const fresh = await renderScreen({ status: 'loaded', data: { ...complete, accounts: [account] } })
    expect(fresh.view.getByTestId('account-row')).not.toHaveTextContent(/Updated/)
    fresh.view.unmount()
    const stale = await renderScreen({ status: 'loaded', data: { ...complete, accounts: [{ ...account, syncStaleness: 'stale' }] } })
    expect(stale.view.getByTestId('account-row')).toHaveTextContent(/Updated/)
  })

  it('shows the reader-currency balance per row, the account currency beside it, and a total', async () => {
    const { view, selectAccount } = await renderScreen({ status: 'loaded', data })
    const rows = view.getAllByTestId('account-row')
    const eurZero = formatCurrency(0, { locale: 'en', currency: 'EUR' })
    const yen = formatCurrency(1200, { locale: 'en', currency: 'JPY' })
    const converted = formatCurrency(7.2, { locale: 'en', currency: 'EUR' })
    expect(rows).toHaveLength(3)
    expect(rows[0].props.accessibilityLabel).toMatch(new RegExp(`^Current account, Bank One, ${eurZero.replace('.', '\\.')}`))
    expect(rows[1].props.accessibilityLabel).toBe('Unnamed account, Private, Balance unavailable')
    expect(rows[2].props.accessibilityLabel).toBe(`Yen savings, Shared by Ana, Bank Two, ${converted}, ${yen}`)
    expect(view.getByText(yen)).toBeOnTheScreen()
    expect(view.queryByText(/invalid/i)).not.toBeOnTheScreen()
    // One balance is missing, so the total is unknown rather than smaller.
    expect(view.getAllByText('Unavailable — some balances are missing').length).toBeGreaterThan(0)
    expect(touchHeight(rows[0])).toBeGreaterThanOrEqual(44)
    await fireEvent.press(rows[0])
    expect(selectAccount).toHaveBeenCalledWith(1)
  })

  it('shows a long account name whole', async () => {
    const name = 'Shared household current account for the house in Vila Nova de Gaia'
    const { view } = await renderScreen({ status: 'loaded', data: { accounts: [{ ...data.accounts[2]!, accountName: name }] } })
    expect(within(view.getByTestId('account-row')).getByText(name).props.numberOfLines).toBeUndefined()
  })

  it('leads an account with no exchange rate with its own balance, marked not converted', async () => {
    const yen = data.accounts[2]!
    const { view } = await renderScreen({ status: 'loaded', data: { accounts: [{ ...yen, convertedBalance: null, fx: { status: 'missing', amount: 1200, currency: 'JPY' } }] } })
    const [row] = view.getAllByTestId('account-row')
    const original = formatCurrency(1200, { locale: 'en', currency: 'JPY' })
    expect(row!.props.accessibilityLabel).toBe(`Yen savings, Shared by Ana, Bank Two, ${original}, Not converted. No exchange rate for JPY yet, so this amount is shown in JPY and left out of totals.`)
    expect(view.getByTestId('account-fx-status')).toHaveTextContent('Not converted')
    expect(view.queryByText('Balance unavailable')).not.toBeOnTheScreen()
  })

  it('marks an account converted at an old rate as estimated, with the rate date', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { accounts: [{ ...data.accounts[2]!, fx: { status: 'provisional', rateDate: '2026-01-15' } }] } })
    expect(view.getByTestId('account-fx-status')).toHaveTextContent(/Estimated.*Rate of Jan 15, 2026/)
    expect(view.getAllByTestId('account-row')[0]!.props.accessibilityLabel).toMatch(/Estimated\. Converted at the rate from Jan 15, 2026/)
  })

  it('marks nothing on an account converted at a current rate', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { accounts: [{ ...data.accounts[2]!, fx: { status: 'exact' } }] } })
    expect(view.queryByTestId('account-fx-status')).not.toBeOnTheScreen()
  })

  it('shows a date-only bank booking on its calendar day in the overview', async () => {
    const transactions = { status: 'loaded' as const, data: mapTransactions({
      transactions: [{ ...transactionFixture, transactionDate: '2026-03-01T00:00:00.000Z' }],
    }) }
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, transactions } } })
    expect(view.getByLabelText('March 1')).toBeOnTheScreen()
  })

  it('shows a last transaction with no exchange rate in its own currency, marked, and an estimated one with its rate date', async () => {
    const transactions = { status: 'loaded' as const, data: mapTransactions({ transactions: [unconvertedTransactionFixture, estimatedTransactionFixture, transactionFixture] }) }
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, transactions } } })
    const labels = view.getAllByTestId('latest-transaction-fx-status')
    expect(labels).toHaveLength(2)
    expect(labels[0]).toHaveTextContent('Not converted')
    expect(labels[1]).toHaveTextContent(/Estimated.*Nov 3, 2026/)
    expect(view.getByText(/10,000/)).toBeOnTheScreen()
  })

  it('opens the row menu for edit and delete', async () => {
    const onEditAccount = jest.fn()
    const { view } = await renderScreen({ status: 'loaded', data }, { onEditAccount })
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Current account' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit' }))
    expect(onEditAccount).toHaveBeenCalledWith(1)
  })

  it('marks an account the caller can only view, which has no menu: a tap opens it', async () => {
    const onEditAccount = jest.fn()
    const viewOnly: AccountsData = { accounts: [{ ...data.accounts[2]!, myAccess: 'read' }] }
    const { view, selectAccount } = await renderScreen({ status: 'loaded', data: viewOnly }, { onEditAccount })
    expect(view.getByTestId('account-view-only')).toHaveTextContent('View only')
    expect(view.queryByRole('button', { name: 'Actions for Yen savings' })).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: /^Yen savings,/ }))
    expect(selectAccount).toHaveBeenCalledWith(viewOnly.accounts[0]!.accountId)
  })

  it('adds a manual account from the title row, and keeps linking a bank and import behind the overflow menu', async () => {
    const onConnectBank = jest.fn()
    const onImportTransactions = jest.fn()
    const { view, createAccount } = await renderScreen({ status: 'loaded', data }, { onConnectBank, onImportTransactions, onCreateTransaction: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Add account' }))
    expect(createAccount).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: /^Link a bank account/ }))
    expect(onConnectBank).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Import transactions' }))
    expect(onImportTransactions).toHaveBeenCalledTimes(1)
  })

  it('with no transactions yet, Last transactions offers adding one or importing a statement', async () => {
    const onCreateTransaction = jest.fn()
    const onImportTransactions = jest.fn()
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights } }, { onCreateTransaction, onImportTransactions })
    await fireEvent.press(view.getByRole('button', { name: 'Import a statement' }))
    expect(onImportTransactions).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('first-transactions-add'))
    expect(onCreateTransaction).toHaveBeenCalledTimes(1)
  })

  it('offers a view-only member no first transactions to add or import', async () => {
    const viewOnly: AccountsData = { accounts: complete.accounts.map((account) => ({ ...account, myAccess: 'read' as const })) }
    const { view, rerender } = await renderScreen({ status: 'loaded', data: { ...viewOnly, insights } }, { onCreateTransaction: jest.fn(), onImportTransactions: jest.fn() })
    expect(view.getByRole('button', { name: 'Add account' })).toBeOnTheScreen()
    expect(view.queryByTestId('accounts-more')).toBeNull()
    expect(view.queryByTestId('first-transactions-add')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Import a statement' })).not.toBeOnTheScreen()
    await rerender({ members: { members: [], multiMember: true, readOnly: true, viewerAppuserKey: 1, viewerRole: 'viewer' } })
    expect(view.queryByTestId('accounts-add')).toBeNull()
  })

  it('updates account creation when the active household changes and keeps the viewer’s period picker', async () => {
    const { view, rerender } = await renderScreen({ status: 'loaded', data: { ...complete, insights } }, {
      members: { members: [], multiMember: true, readOnly: false, viewerAppuserKey: 1, viewerRole: 'member' },
      onConnectBank: jest.fn(), onCreateTransaction: jest.fn(), onImportTransactions: jest.fn(), onTimeframeChange: jest.fn(),
    })
    expect(view.getByTestId('accounts-add')).toBeOnTheScreen()
    await rerender({ members: { ...NO_HOUSEHOLD_MEMBERS, roleConfirmed: false } })
    expect(view.queryByTestId('accounts-add')).toBeNull()
    await rerender({ members: { members: [], multiMember: true, readOnly: true, viewerAppuserKey: 1, viewerRole: 'viewer', roleConfirmed: true } })
    expect(view.queryByTestId('accounts-add')).toBeNull()
    await fireEvent.press(view.getByTestId('accounts-more'))
    expect(view.getAllByRole('menuitem')).toHaveLength(1)
    expect(view.getByRole('menuitem', { name: /^Period/ })).toBeOnTheScreen()
  })

  it('waits for a household response before offering first-account actions, including on an older API', async () => {
    const { view, rerender } = await renderScreen({ status: 'loaded', data: { accounts: [] } }, {
      members: { ...NO_HOUSEHOLD_MEMBERS, roleConfirmed: false },
      onConnectBank: jest.fn(), onImportTransactions: jest.fn(),
    })
    expect(view.queryByTestId('accounts-add')).toBeNull()
    expect(view.queryByTestId('accounts-more')).toBeNull()
    expect(view.queryByTestId('no-account-option-manual')).toBeNull()
    expect(view.queryByTestId('no-account-option-import')).toBeNull()
    expect(view.queryByText('No accounts are visible to you yet.')).toBeNull()
    await rerender({ members: { ...NO_HOUSEHOLD_MEMBERS, roleConfirmed: true } })
    expect(view.getByTestId('accounts-add')).toBeOnTheScreen()
    expect(view.getByTestId('accounts-more')).toBeOnTheScreen()
    expect(view.getByTestId('no-account-option-manual')).toBeOnTheScreen()
    expect(view.getByTestId('no-account-option-import')).toBeOnTheScreen()
  })

  it('has no overflow menu when there is nothing secondary to offer', async () => {
    const { view } = await renderScreen({ status: 'loaded', data })
    expect(view.queryByRole('button', { name: 'More actions' })).not.toBeOnTheScreen()
  })

  it('makes the add action Add account itself when there is nothing else to add', async () => {
    const { view, createAccount } = await renderScreen({ status: 'loaded', data })
    await fireEvent.press(view.getByRole('button', { name: 'Add account' }))
    expect(createAccount).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('menuitem')).not.toBeOnTheScreen()
  })

  it('keeps each insight section independent of the others', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...complete, insights: { ...insights, categories: { status: 'error' }, metrics: { status: 'loading' } } } })
    expect(view.getByText('Could not load this section. Pull down to try again.')).toBeOnTheScreen()
    expect(view.getByText('Yen savings')).toBeOnTheScreen()
  })

  it('renders empty, loading, stale, initial error, and invalid states safely', async () => {
    const empty = await renderScreen({ status: 'loaded', data: { ...data, accounts: [] } })
    expect(empty.view.getByText('No accounts yet')).toBeOnTheScreen()
    await fireEvent.press(empty.view.getByRole('button', { name: 'Add account' }))
    expect(empty.createAccount).toHaveBeenCalledTimes(1)

    const loading = await renderScreen({ status: 'loading' })
    expect(loading.view.getByRole('progressbar', { name: 'Loading accounts' })).toBeOnTheScreen()

    const stale = await renderScreen({ status: 'refresh-error', data })
    expect(stale.view.getByRole('alert', { name: 'Could not refresh. Showing previously loaded balances' })).toBeOnTheScreen()
    expect(stale.view.getByText('Current account')).toBeOnTheScreen()

    for (const status of ['error', 'invalid-response'] as const) {
      const failed = await renderScreen({ status })
      expect(failed.view.queryByText('Current account')).not.toBeOnTheScreen()
      await fireEvent.press(failed.view.getByRole('button', { name: 'Retry' }))
      await fireEvent.press(failed.view.getByRole('button', { name: 'Sign out' }))
      expect(failed.refresh).toHaveBeenCalledTimes(1)
      expect(failed.logout).toHaveBeenCalledTimes(1)
    }
  })

  it('exposes no images to screen readers (marks are decorative) and keeps sign-out in the account menu', async () => {
    const { view } = await renderScreen({ status: 'loaded', data })
    expect(view.queryByRole('image')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Sign out' })).not.toBeOnTheScreen()
  })

  it("leads each account row with its institution's logo, else the institution's letters, else a type glyph", async () => {
    const withLogo = { ...data, accounts: [{ ...data.accounts[0]!, institutionLogoUrl: 'https://cdn.example/bank-one.png' }, data.accounts[1]!, data.accounts[2]!] }
    const { view } = await renderScreen({ status: 'loaded', data: withLogo })
    const marks = view.getAllByTestId('account-mark', { includeHiddenElements: true })
    expect(marks).toHaveLength(3)
    expect(view.getAllByTestId('account-mark-image', { includeHiddenElements: true })).toHaveLength(1)
    expect(view.getByText('BT', { includeHiddenElements: true })).toBeOnTheScreen()
    // The row's own label still names the account; the mark adds nothing to it.
    expect(view.getAllByRole('button', { name: /^Current account, Bank One/ })).toHaveLength(1)
  })

  it('hides all account chrome during an access transition', async () => {
    const { view } = await renderScreen({ status: 'access-transition' })
    expect(view.toJSON()).toBeNull()
  })

  it('keeps primary actions scalable and at least 44dp to the finger', async () => {
    const { view } = await renderScreen({ status: 'loaded', data }, { onCreateTransaction: jest.fn() })
    expect(touchHeight(view.getByRole('button', { name: 'Add account' }))).toBeGreaterThanOrEqual(44)
  })

  it('uses pull-to-refresh instead of a persistent refresh button', async () => {
    const { view } = await renderScreen({ status: 'loaded', data, refreshing: true })
    expect(view.queryByRole('button', { name: 'Refresh' })).not.toBeOnTheScreen()
  })

  it('reorders accounts with the up and down buttons and saves the new order', async () => {
    const onReorderAccounts = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ status: 'loaded', data }, { onReorderAccounts })

    await fireEvent.press(view.getByRole('button', { name: 'Reorder' }))
    expect(view.getByRole('button', { name: 'Move Current account up' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Move Yen savings down' })).toBeDisabled()

    await fireEvent.press(view.getByRole('button', { name: 'Move Current account down' }))
    expect(onReorderAccounts).toHaveBeenCalledWith([2, 1, 3])
    // The list follows the new order immediately.
    expect(view.getAllByTestId('account-row')[1]!.props.accessibilityLabel).toMatch(/^Current account/)

    await fireEvent.press(view.getByRole('button', { name: 'Done' }))
    expect(view.queryByRole('button', { name: 'Move Current account up' })).not.toBeOnTheScreen()
  })

  it('puts the order back when the API refuses it', async () => {
    const onReorderAccounts = jest.fn().mockRejectedValue(new Error('refused'))
    const { view } = await renderScreen({ status: 'loaded', data }, { onReorderAccounts })

    await fireEvent.press(view.getByRole('button', { name: 'Reorder' }))
    await fireEvent.press(view.getByRole('button', { name: 'Move Current account down' }))

    await waitFor(() => expect(view.getByText('The new order could not be saved.')).toBeOnTheScreen())
    expect(view.getAllByTestId('account-row')[0]!.props.accessibilityLabel).toMatch(/^Current account/)
  })
})

describe('AccountsScreen with values this build does not know', () => {
  it('renders an account whose source is new to this build', async () => {
    const response = accountsResponseSchema.parse({ accounts: [{
      accountFinancialInstitutionKey: null, accountKey: 4, accountName: 'Imported account', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
      appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false,
      refreshedAt: null, source: 'csv_import', syncState: 'idle', syncStatus: { staleness: 'mystery', lastSyncedAt: 'not a date' },
    }] })
    const { view } = await renderScreen({ status: 'loaded', data: { accounts: mapAccounts(response) } })
    expect(view.getByText('Imported account')).toBeOnTheScreen()
  })
})

  it('offers manual add and statement import directly on the empty account screen', async () => {
    const onImportTransactions = jest.fn()
    const { view, createAccount } = await renderScreen({ status: 'loaded', data: { accounts: [] } }, { onImportTransactions })
    await fireEvent.press(view.getByTestId('no-account-option-manual'))
    expect(createAccount).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('no-account-option-import'))
    expect(onImportTransactions).toHaveBeenCalledTimes(1)
  })

  it('hides empty-account import when unavailable and the choices for read-only households', async () => {
    const hiddenImport = await renderScreen({ status: 'loaded', data: { accounts: [] } })
    expect(hiddenImport.view.queryByTestId('no-account-option-import')).toBeNull()
    expect(hiddenImport.view.getByTestId('no-account-option-manual')).toBeOnTheScreen()
    hiddenImport.view.unmount()
    const readOnly = await renderScreen({ status: 'loaded', data: { accounts: [] } }, {
      members: { readOnly: true, members: [], multiMember: false, viewerAppuserKey: 1, viewerRole: 'viewer' },
      onConnectBank: jest.fn(), onImportTransactions: jest.fn(),
    })
    expect(readOnly.view.queryByTestId('no-account-option-manual')).toBeNull()
    expect(readOnly.view.queryByTestId('no-account-option-import')).toBeNull()
    expect(readOnly.view.queryByTestId('accounts-add')).toBeNull()
    expect(readOnly.view.queryByTestId('accounts-more')).toBeNull()
    expect(readOnly.view.getByText('No accounts are visible to you yet.')).toBeOnTheScreen()
  })

  it('does not add first-account choices for people with existing accounts', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: complete })
    expect(view.queryByTestId('no-account-option-manual')).toBeNull()
    expect(view.queryByTestId('no-account-option-import')).toBeNull()
  })

  it('shows a total whose response names no currency as a plain figure, not in the first account\'s currency', async () => {
    // An older API: no currencyCode. The first account is a partner's, in EUR.
    const older: AccountsData = {
      accounts: [
        { ...data.accounts[0]!, accountId: 1, isOwnedByViewer: false, ownerFirstName: 'Owner', originalBalance: 1000, convertedBalance: 1000 },
        { ...data.accounts[0]!, accountId: 2, isOwnedByViewer: true, originalBalance: 750, convertedBalance: 750, originalCurrencyCode: 'USD', primaryCurrencyCode: 'USD' },
      ],
      insights: { ...insights, categories: { status: 'loaded', data: [{ id: 4, name: 'Groceries', amount: -75, currency: null, transactionCount: 3 }] } },
    }
    const { view } = await renderScreen({ status: 'loaded', data: older })
    expect(view.getByTestId('accounts-total-balance')).not.toHaveTextContent(/€/)
    expect(view.getByTestId('accounts-metrics')).not.toHaveTextContent(/€/)
  })

  it('labels the flow stats and categories with the currency their responses name', async () => {
    const usd: AccountsData = {
      ...complete,
      currencyCode: 'USD',
      insights: {
        ...insights,
        metrics: { ...insights.metrics, currencyCode: 'USD' } as AccountsInsights['metrics'],
        categories: { status: 'loaded', data: [{ id: 4, name: 'Groceries', amount: -75, currency: null, transactionCount: 3 }] },
        categoriesCompleteness: { currencyCode: 'USD' },
      },
    }
    const { view } = await renderScreen({ status: 'loaded', data: usd })
    expect(view.getByTestId('accounts-metrics')).toHaveTextContent(/\$/)
    expect(view.getByTestId('accounts-metrics')).not.toHaveTextContent(/€/)
    expect(view.getByText(formatCurrency(75, { locale: 'en', currency: 'USD' }))).toBeOnTheScreen()
  })

  it('shows the viewer-currency total balance and currency for a member whose currency differs from the owner', async () => {
    const mixed: AccountsData = {
      accounts: [
        { ...data.accounts[0]!, accountId: 1, isOwnedByViewer: false, ownerFirstName: 'Owner', originalBalance: 1000, convertedBalance: 1000, originalCurrencyCode: 'EUR', primaryCurrencyCode: 'EUR' },
        { ...data.accounts[0]!, accountId: 2, isOwnedByViewer: true, originalBalance: 500, convertedBalance: 500, originalCurrencyCode: 'USD', primaryCurrencyCode: 'USD' },
      ],
      currencyCode: 'USD',
      totalBalance: 1750,
      completeness: { currencyCode: 'USD', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
      insights: {
        ...insights,
        balance: { status: 'loaded', data: [{ x: 1, balance: 1750 }, { x: 2, balance: 1750 }] },
        balanceCompleteness: { currencyCode: 'USD', isComplete: true, partialDays: false, unconvertedAccounts: 0, unconvertedCurrencies: [] },
      },
    }
    const { view } = await renderScreen({ status: 'loaded', data: mixed })
    const expected = formatCurrency(1750, { locale: 'en', currency: 'USD' })
    expect(view.getByText(expected)).toBeOnTheScreen()
    expect(view.queryByTestId('accounts-total-unconverted')).toBeNull()
    expect(view.queryByTestId('balance-chart-unconverted')).toBeNull()
  })

  it('keeps the header complete when only a historical rate is missing, and notes the affected days under the chart', async () => {
    const partial: AccountsData = {
      accounts: complete.accounts,
      currencyCode: 'EUR',
      totalBalance: 1400,
      completeness: { currencyCode: 'EUR', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] },
      insights: {
        ...insights,
        balance: { status: 'loaded', data: [{ x: 1, balance: 1000 }, { x: 2, balance: 1400 }] },
        balanceCompleteness: { currencyCode: 'EUR', isComplete: false, partialDays: true, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] },
      },
    }
    const { view } = await renderScreen({ status: 'loaded', data: partial })
    expect(view.queryByTestId('accounts-total-unconverted')).toBeNull()
    expect(view.getByTestId('balance-chart-unconverted')).toHaveTextContent('1 account in USD is left out of this chart on days without an exchange rate.')
  })

  it('shows the partial viewer-currency total with a completeness note when an account cannot be converted today', async () => {
    const unconverted: AccountsData = {
      accounts: complete.accounts,
      currencyCode: 'EUR',
      totalBalance: 1000,
      completeness: { currencyCode: 'EUR', isComplete: false, unconvertedAccounts: 1, unconvertedCurrencies: ['JPY'] },
      insights: {
        ...insights,
        balance: { status: 'loaded', data: [{ x: 1, balance: 1000 }, { x: 2, balance: 1000 }] },
        balanceCompleteness: { currencyCode: 'EUR', isComplete: false, partialDays: false, unconvertedAccounts: 1, unconvertedCurrencies: ['JPY'] },
      },
    }
    const { view } = await renderScreen({ status: 'loaded', data: unconverted })
    expect(view.getByTestId('accounts-total-unconverted')).toHaveTextContent('1 account in JPY is left out of this total until an exchange rate is available.')
    expect(view.getByTestId('balance-chart-unconverted')).toHaveTextContent('1 account in JPY is left out of this chart until an exchange rate is available.')
  })
