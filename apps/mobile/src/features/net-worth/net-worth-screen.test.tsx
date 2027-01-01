import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { mapGoalListItem } from '@/features/goals/goals-view-model'
import { goalFixture } from '@/features/goals/test-fixtures'
import { PrivacyToggle } from '@/features/preferences/privacy-toggle'
import type { PreferenceStorage } from '@/features/preferences/preference-storage'
import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { memoryPreferenceStorage, PrivacyModeProvider, renderedText } from '@/test/privacy-mode'
import { inTimeZone } from '@/test/time-zone'
import { themeTokens } from '@/theme/tokens'

import { estimatedTransactionFixture, transactionFixture, unconvertedTransactionFixture } from '@/features/transactions/test-fixtures'

import type { BudgetMonthRow } from './home-sections'
import { dayKey, timelineDays } from './home-timeline'
import { NetWorthScreen, type HomeSections, type NetWorthData, type NetWorthScreenProps } from './net-worth-screen'

// The Skia canvas needs a native backend jest doesn't have.
jest.mock('@/lib/telemetry/analytics', () => ({ ...jest.requireActual('@/lib/telemetry/analytics'), captureAnalyticsEvent: jest.fn() }))
jest.mock('victory-native', () => ({ CartesianChart: () => null, Area: () => null, Line: () => null }))
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined) }))

// The option has its own test (`example-data-option.test.tsx`); here only where it stands, and what for.
jest.mock('@/features/example-data/example-data-option', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native')
  return { ExampleDataOption: ({ source }: { source: string }) => createElement(Text, null, `example option: ${source}`) }
})

const today = new Date(2026, 10, 5)

const data: NetWorthData = {
  primaryCurrency: 'EUR',
  total: 1200,
  completeness: 'unknown',
  unsupportedLoanCount: 0,
  unsupportedPortfolioCount: 0,
  rows: [
    { type: 'accounts', name: 'Main account', balance: 1500 },
    { type: 'accounts', name: 'Credit card', balance: -500 },
    { type: 'portfolios', name: 'Brokerage', balance: 325 },
    { type: 'loans', name: 'Car loan', balance: 125 },
  ],
}

const sections: HomeSections = {
  history: { status: 'loaded', data: [
    { date: '2025-12-31', value: 900 },
    ...Array.from({ length: 9 }, (_, index) => ({ date: new Date(Date.UTC(2026, index + 1, 0)).toISOString().slice(0, 10), value: 1300 })),
    { date: '2026-10-31', value: 1300 },
    { date: '2026-11-05', value: 1200 },
  ] },
  freshness: new Date(Date.now() - 26 * 3_600_000),
  setup: null,
  month: { status: 'loaded', data: [] },
  cashflow: { status: 'loaded', data: { zero: 0, bars: [] } },
  loans: { status: 'loaded', data: { upcoming: [], hasLoans: false } },
  latest: { status: 'loaded', data: { review: null, transactions: [] } },
  timeline: { status: 'loaded', data: { currency: 'EUR', days: [] } },
  upcoming: { payments: [], busy: false, failed: false },
  insights: { status: 'hidden' },
  insight: { status: 'hidden' },
}

async function renderScreen(overrides: Partial<NetWorthScreenProps> = {}, sectionOverrides: Partial<HomeSections> = {}, privacy?: PreferenceStorage, locale: 'en' | 'pt-PT' | 'es' = 'en') {
  const i18n = await initMobileI18n(locale)
  const props: NetWorthScreenProps = {
    state: { status: 'loaded', data },
    sections: { ...sections, ...sectionOverrides },
    today,
    onRefresh: jest.fn(),
    onLogout: jest.fn(),
    onViewHistory: jest.fn(),
    onNavigate: jest.fn(),
    onRetryHistory: jest.fn(),
    onRetryBudgets: jest.fn(),
    onRetryCashflow: jest.fn(),
    onRetryLoans: jest.fn(),
    onRetryLatest: jest.fn(),
    onDismissSetup: jest.fn(),
    ...overrides,
  }
  const screen = <><PrivacyToggle /><NetWorthScreen {...props} /></>
  const view = await render(<I18nextProvider i18n={i18n}>{privacy ? <PrivacyModeProvider storage={privacy}>{screen}</PrivacyModeProvider> : screen}</I18nextProvider>)
  return { view, props }
}

describe('NetWorthScreen (Home)', () => {
  it('draws one placeholder, and none of the sections, until it knows what stands on the page', async () => {
    const { view } = await renderScreen({ arranged: false })
    expect(view.getByTestId('home-skeleton')).toBeOnTheScreen()
    expect(view.queryAllByRole('header')).toHaveLength(0)
  })

  it('leads with net worth, its freshness, the changes since last month and over the history, and own/owe', async () => {
    const { view } = await renderScreen()
    expect(view.getByRole('header', { name: 'Net worth' })).toBeOnTheScreen()
    expect(view.getByText('Balances updated 1 day ago')).toBeOnTheScreen()
    expect(view.getByLabelText(/^Net worth, €1,200\.00, EUR/)).toBeOnTheScreen()
    expect(view.getByTestId('net-worth-total')).toBeOnTheScreen()
    // 1200 − 1300 at the end of October; 1200 − 900 since December 2025.
    expect(view.getByText('since the end of October')).toBeOnTheScreen()
    expect(view.getByText('since the end of December 2025')).toBeOnTheScreen()
    expect(view.getByLabelText('-€100.00')).toBeOnTheScreen()
    expect(view.getByLabelText('+€300.00')).toBeOnTheScreen()
    // Owned: 1500 + 325; owed: the negative account and the loan, as positives.
    expect(view.getByTestId('net-worth-own')).toHaveAccessibleName('You own, €1,825.00')
    expect(view.getByTestId('net-worth-owe')).toHaveAccessibleName('You owe, €625.00')
    expect(view.getByTestId('net-worth-chart')).toBeOnTheScreen()
  })

  it('titles the page, and switches the chart between the ranges the history covers', async () => {
    const months = Array.from({ length: 13 }, (_, index) => {
      const end = new Date(Date.UTC(2025, 10 + index, 0))
      return { date: end.toISOString().slice(0, 10), value: 1000 + index * 10 }
    })
    const { view } = await renderScreen({}, { history: { status: 'loaded', data: months } })
    expect(view.queryByRole('header', { name: 'Home' })).not.toBeOnTheScreen()
    expect(view.getAllByRole('header', { name: 'Net worth' })).toHaveLength(1)
    expect(view.getByLabelText(/to October 2026$/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Net worth at the close of each month, October 2025/)).toBeOnTheScreen()
    expect(view.getByRole('tab', { name: '1Y' })).toBeSelected()
    await fireEvent.press(view.getByRole('tab', { name: '3M' }))
    expect(view.getByLabelText('Net worth at the close of each month, July 2026 to October 2026')).toBeOnTheScreen()
  })

  it('reads loans of which none could be converted as not available, never as nothing owed', async () => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, completeness: 'partial', rows: [{ type: 'accounts', name: 'Main account', balance: 1500 }], unsupportedLoanCount: 1 } } })
    expect(view.getByTestId('net-worth-owe')).toHaveAccessibleName('You owe, Not available')
    expect(view.getByTestId('net-worth-own')).toHaveAccessibleName('You own, €1,500.00')
    expect(view.queryByText('€0.00')).toBeNull()
  })

  it('names the months in the chart that are known only in part, once', async () => {
    const months = [
      { date: '2026-08-31', isComplete: true, value: 1000 },
      { date: '2026-09-30', isComplete: false, value: 700 },
      { date: '2026-10-31', isComplete: false, value: 750 },
    ]
    const { view } = await renderScreen({}, { history: { status: 'loaded', data: months } })
    expect(view.getAllByTestId('incomplete-months-note')).toHaveLength(1)
    expect(view.getByText(/^Incomplete: Sep 2026 – Oct 2026\./)).toBeOnTheScreen()
    expect(view.queryByText(/since the end of/)).not.toBeOnTheScreen()
  })

  it('withholds changes from complete history when today’s net worth is partial', async () => {
    const { view } = await renderScreen({
      state: { status: 'loaded', data: { ...data, completeness: 'partial', unsupportedLoanCount: 1 } },
    })
    expect(view.getByTestId('net-worth-total')).toBeOnTheScreen()
    expect(view.getByTestId('net-worth-chart')).toBeOnTheScreen()
    expect(view.queryByText('since the end of October')).not.toBeOnTheScreen()
    expect(view.queryByText('since the end of December 2025')).not.toBeOnTheScreen()
  })

  it("marks a balance-sheet account with its institution's logo, matched by the row's id", async () => {
    const { view } = await renderScreen(
      { state: { status: 'loaded', data: { ...data, rows: [{ type: 'accounts', id: 41, name: 'Main account', balance: 1500 }] } } },
      { accountMarks: new Map([[41, { image: 'https://cdn.example/bank.png', glyph: 'landmark' as const }]]) },
    )
    expect(view.getByTestId('balance-sheet-mark-image', { includeHiddenElements: true })).toBeOnTheScreen()
  })

  it('itemises the balance sheet with negative balances on the owed side', async () => {
    const { view } = await renderScreen()
    expect(view.getByRole('header', { name: 'Balance sheet' })).toBeOnTheScreen()
    expect(view.getByLabelText(/^Main account, €1,500\.00, EUR$/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Credit card, €500\.00, EUR, Liability$/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Car loan, €125\.00, EUR, Liability$/)).toBeOnTheScreen()
  })

  it.each(['en', 'pt-PT', 'es'] as const)('names an account the server sends unnamed, in %s, and still shows the sheet', async (locale) => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, rows: [
      { type: 'accounts', id: 41, name: '', balance: 1500 },
      { type: 'portfolios', id: 7, name: 'Brokerage', balance: 325, countedInAccountId: 41 },
    ] } } }, {}, undefined, locale)
    const unnamed = (await initMobileI18n(locale)).t('accounts.unnamed')
    expect(unnamed.trim()).not.toBe('')
    expect(view.getAllByText(unnamed).length).toBeGreaterThan(0)
    expect(view.getByLabelText(new RegExp(`^${unnamed},`))).toBeOnTheScreen()
  })

  it("says what share of a split account one member's figure counts, read-only", async () => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, rows: [
      { type: 'accounts', id: 41, name: 'House fund', balance: 600, sharePercent: 60 },
      { type: 'accounts', id: 42, name: 'Joint card', balance: -33.33, sharePercent: 33.33 },
    ] } } })
    expect(view.getByLabelText(/^House fund, €600\.00, EUR, 60% of this account$/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Joint card, €33\.33, EUR, 33\.33% of this account, Liability$/)).toBeOnTheScreen()
  })

  it('keeps the month-by-month trend one tap away', async () => {
    const { view, props } = await renderScreen()
    await fireEvent.press(view.getByRole('button', { name: 'View net worth trend' }))
    expect(props.onViewHistory).toHaveBeenCalled()
  })

  it('says so beside the figure when sources are missing', async () => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, completeness: 'partial', unsupportedLoanCount: 2, unsupportedPortfolioCount: 1 } } })
    expect(view.getByText('Partial — some sources are unavailable')).toBeOnTheScreen()
    expect(view.getByText('2 loan balances are not included')).toBeOnTheScreen()
    expect(view.getByText('1 portfolio is not included')).toBeOnTheScreen()
  })

  it('counts the accounts left out for want of an exchange rate and names their currencies', async () => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, completeness: 'partial', unsupportedAccountCount: 2, unconvertedCurrencies: ['JPY', 'THB'] } } })
    expect(view.getByText('2 account balances are not included')).toBeOnTheScreen()
    expect(view.getByTestId('net-worth-unconverted-currencies')).toHaveTextContent('No exchange rate yet for JPY and THB.')
  })

  it('shows the omitted sources even when every balance was left out', async () => {
    const { view } = await renderScreen({
      state: { status: 'loaded', data: { ...data, rows: [], total: 0, completeness: 'partial', unsupportedAccountCount: 1, unconvertedCurrencies: ['JPY'] } },
    })
    expect(view.getByText('Partial — some sources are unavailable')).toBeOnTheScreen()
    expect(view.getByLabelText(/^Net worth, Not available/)).toBeOnTheScreen()
    expect(view.getByText('1 account balance is not included')).toBeOnTheScreen()
    expect(view.getByTestId('net-worth-unconverted-currencies')).toHaveTextContent('No exchange rate yet for JPY.')
  })

  it('shows an unavailable total and row for an unpriced portfolio', async () => {
    const { view } = await renderScreen({
      state: { status: 'loaded', data: { ...data, rows: [{ type: 'portfolios', name: 'Shares', balance: 0, supportedCurrency: false }], total: 0, completeness: 'partial', unsupportedPortfolioCount: 1 } },
    })
    expect(view.getByLabelText(/^Net worth, Not available/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Shares, Not available/)).toBeOnTheScreen()
    expect(view.getByTestId('net-worth-total')).toHaveTextContent(/—/)
  })

  it('keeps a real zero beside an unpriced portfolio', async () => {
    const { view } = await renderScreen({
      state: { status: 'loaded', data: { ...data, rows: [
        { type: 'portfolios', name: 'Shares', balance: 0, supportedCurrency: false },
        { type: 'portfolios', name: 'Empty', balance: 0, supportedCurrency: true },
      ], total: 0, completeness: 'partial', unsupportedPortfolioCount: 1 } },
    })
    expect(view.getByLabelText(/^Net worth, €0\.00/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Empty, €0\.00/)).toBeOnTheScreen()
    expect(view.getByLabelText(/^Shares, Not available/)).toBeOnTheScreen()
  })

  it('names no currency when every balance was converted', async () => {
    const { view } = await renderScreen({ state: { status: 'loaded', data: { ...data, unsupportedAccountCount: 0, unconvertedCurrencies: [] } } })
    expect(view.queryByTestId('net-worth-unconverted-currencies')).not.toBeOnTheScreen()
  })

  it('shows a latest transaction with no exchange rate in its own currency, marked, and an estimated one with its rate date', async () => {
    const { view } = await renderScreen({}, { latest: { status: 'loaded', data: { review: null, transactions: [unconvertedTransactionFixture, estimatedTransactionFixture, transactionFixture] } } })
    const labels = view.getAllByTestId('latest-transaction-fx-status')
    expect(labels).toHaveLength(2)
    expect(labels[0]).toHaveTextContent('Not converted')
    expect(labels[0]!.props.accessibilityLabel).toMatch(/No exchange rate for JPY yet/)
    expect(labels[1]).toHaveTextContent(/Estimated.*Rate of Nov 3, 2026/)
    expect(view.getByText(/10,000/)).toBeOnTheScreen()
  })

  it('keeps previously loaded values on a refresh failure, with a retry', async () => {
    const { view, props } = await renderScreen({ state: { status: 'refresh-error', data } })
    expect(view.getByText('Could not refresh. Showing previously loaded values')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRefresh).toHaveBeenCalled()
  })

  it('shows a loading hero, and an error hero that retries without hiding the other sections', async () => {
    const loading = await renderScreen({ state: { status: 'loading' } })
    expect(loading.view.getByRole('progressbar', { name: 'Loading estimated net worth' })).toBeOnTheScreen()

    const failed = await renderScreen({ state: { status: 'invalid-response' } })
    expect(failed.view.getByText('The financial data received could not be verified')).toBeOnTheScreen()
    await fireEvent.press(failed.view.getByRole('button', { name: 'Try again' }))
    expect(failed.props.onRefresh).toHaveBeenCalled()
    await fireEvent.press(failed.view.getByRole('button', { name: 'Sign out' }))
    expect(failed.props.onLogout).toHaveBeenCalled()
    expect(failed.view.getByRole('header', { name: 'This month' })).toBeOnTheScreen()
  })

  it('offers to add an account when there is nothing to sum', async () => {
    const { view, props } = await renderScreen({ state: { status: 'loaded', data: { ...data, total: 0, rows: [] } } })
    expect(view.getByText('No accounts yet')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Add an account' }))
    expect(props.onNavigate).toHaveBeenCalledWith('/accounts')
  })

  const emptyHome = { state: { status: 'loaded', data: { ...data, total: 0, rows: [] } } } as const

  it('starts from the available actions when no goal was chosen and avoids redundant empty sections', async () => {
    const { view, props } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true }, setup: { account: false, transactions: false, budget: false, portfolio: false } })
    expect(view.queryByText('No accounts yet')).toBeNull()
    expect(view.queryByText('Cash flow')).toBeNull()
    expect(view.queryByTestId('home-setup-checklist')).toBeNull()
    expect(view.getByRole('header', { name: 'Choose a starting point' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Connect your bank' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/more/banking/connect?entry=home_card')
    await fireEvent.press(view.getByRole('button', { name: 'Import a statement' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/accounts/create?then=import')
    await fireEvent.press(view.getByRole('button', { name: 'Add an account manually, A name and an optional balance' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/accounts/create')
  })

  it('resumes spending after Finish later and allows another goal or action', async () => {
    const onChangeGoal = jest.fn()
    const { view, props } = await renderScreen({ ...emptyHome, onChangeGoal }, { noAccounts: { importAvailable: true, goals: ['spending'] } })
    await fireEvent.press(view.getByRole('button', { name: 'Import a statement' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/accounts/create?then=import')
    await fireEvent.press(view.getByText('All starting points'))
    await fireEvent.press(view.getByText('Add a credit card'))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/accounts/create?then=card')
    await fireEvent.press(view.getByText('Back'))
    await fireEvent.press(view.getByText('Change goal'))
    await fireEvent.press(view.getByText('Track my investments'))
    expect(onChangeGoal).toHaveBeenCalledWith(['investments_net_worth'])
    await fireEvent.press(view.getByRole('button', { name: 'Add a portfolio' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/portfolio/create')
  })

  it('keeps existing net worth and the balance sheet when a portfolio is the only asset', async () => {
    const portfolio = { ...data, total: 325, rows: [{ type: 'portfolios', name: 'Brokerage', balance: 325 }] } as const
    const { view } = await renderScreen({ state: { status: 'loaded', data: portfolio } }, { noAccounts: { importAvailable: true, hasPortfolio: true } })
    expect(view.getByTestId('home-balance-sheet')).toBeOnTheScreen()
    expect(view.queryByTestId('home-no-accounts')).toBeNull()
    expect(view.queryByText('Cash flow')).toBeNull()
  })

  it('offers the existing portfolio and goal instead of asking for a second one', async () => {
    const { view, props } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true, hasPortfolio: true, savingsGoal: mapGoalListItem(goalFixture) } })
    expect(view.queryByTestId('home-no-accounts')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Portfolio' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/portfolio')
    expect(view.getByText(goalFixture.name)).toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('goal-row'))
    expect(props.onNavigate).toHaveBeenLastCalledWith(`/goals/${goalFixture.goalKey}`)
  })

  it('opens the transaction form on the existing portfolio before a first holding', async () => {
    const { view, props } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true, hasPortfolio: true, unvaluedPortfolioId: 7 } })
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/portfolio/7/transaction-create')
  })

  it('gives a waiting bank key precedence over an empty Home action', async () => {
    const { view } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true }, bankKeyWaiting: { expiresAt: null } })
    expect(view.queryByTestId('home-no-accounts')).toBeNull()
    expect(view.getByTestId('home-bank-key-waiting')).toBeOnTheScreen()
  })

  it('offers a statement import beside a waiting bank key, on an empty Home where the server stores files', async () => {
    const bankKeyWaiting = { expiresAt: null }
    const { view, props } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true }, bankKeyWaiting })
    await fireEvent.press(view.getByRole('button', { name: /^Import a statement/ }))
    expect(props.onNavigate).toHaveBeenLastCalledWith('/accounts/create?then=import')
    expect(captureAnalyticsEvent).toHaveBeenCalledWith('in_app_nudge_interacted', { action: 'clicked', choice: 'import', nudge: 'waiting_bank_key_card' })
    await view.unmount()
    for (const noAccounts of [{ importAvailable: false }, { importAvailable: true, budget: true }, null]) {
      const other = await renderScreen(emptyHome, { noAccounts, bankKeyWaiting })
      expect(other.view.getByTestId('home-bank-key-waiting')).toBeOnTheScreen()
      expect(other.view.queryByTestId('no-account-option-import')).toBeNull()
      await other.view.unmount()
    }
  })

  it('offers the example data last in the no-accounts card, and nowhere else', async () => {
    const { view } = await renderScreen(emptyHome, { noAccounts: { importAvailable: true } })
    const card = within(view.getByTestId('home-no-accounts'))
    expect(card.getAllByText(/.+/).at(-1)).toHaveTextContent('example option: home')
    await view.unmount()
    const later = await renderScreen({}, { noAccounts: null })
    expect(later.view.queryByText('example option: home')).toBeNull()
  })

  it('leaves the import out of the card where the server stores no files', async () => {
    const { view } = await renderScreen(emptyHome, { noAccounts: { importAvailable: false } })
    expect(view.getByRole('button', { name: 'Connect your bank' })).toBeOnTheScreen()
    expect(view.queryByTestId('no-account-option-import')).toBeNull()
    expect(view.getByTestId('no-account-option-manual')).toBeOnTheScreen()
  })

  it('shows no no-accounts card once an account exists', async () => {
    const { view } = await renderScreen({}, { noAccounts: null })
    expect(view.queryByTestId('home-no-accounts')).toBeNull()
  })

  it('says the history failed in the chart slot only, with a retry', async () => {
    const { view, props } = await renderScreen({}, { history: { status: 'error' } })
    expect(view.getByText('The change over time didn’t load.')).toBeOnTheScreen()
    expect(view.getByLabelText(/^Net worth, €1,200\.00, EUR/)).toBeOnTheScreen()
    await fireEvent.press(view.getAllByRole('button', { name: 'Try again' })[0])
    expect(props.onRetryHistory).toHaveBeenCalled()
  })

  it('shows each budget’s month: what is left, spent of planned and categories over plan', async () => {
    const rows: BudgetMonthRow[] = [
      { id: 7, name: 'Household', href: '/budgets/7/2026/11', year: 2026, month: 11, period: { firstDay: '2026-11-01', lastDay: '2026-11-30' }, onRetry: jest.fn(), state: { status: 'loaded', data: { currency: 'EUR', summary: { planned: 1000, spent: 400, left: 600, isOverspent: false, overPlanCount: 2 } } } },
      { id: 8, name: 'Holidays', href: '/budgets/8/2026/11', year: 2026, month: 11, period: { firstDay: '2026-11-01', lastDay: '2026-11-30' }, onRetry: jest.fn(), state: { status: 'error' } },
    ]
    // Budget months turn on UTC days, as the API's do, whatever the phone's zone.
    const { view, props } = await renderScreen({ today: new Date('2026-11-05T12:00:00.000Z') }, { month: { status: 'loaded', data: rows } })
    expect(view.getByText('25 days of November to go')).toBeOnTheScreen()
    expect(view.getByText('left to spend')).toBeOnTheScreen()
    expect(view.getByLabelText('Household: €400.00 spent of €1,000.00 planned')).toBeOnTheScreen()
    expect(view.getByText('2 categories over plan')).toBeOnTheScreen()
    expect(view.getByText('This month didn’t load.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('link', { name: 'Household' }))
    expect(props.onNavigate).toHaveBeenCalledWith('/budgets/7/2026/11')
  })

  it('offers to create a budget when there is none', async () => {
    const { view, props } = await renderScreen()
    expect(view.getByText('No budget yet')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Create a budget' }))
    expect(props.onNavigate).toHaveBeenCalledWith('/budgets')
  })

  it('lists net cash flow by month, loans due and the latest transactions', async () => {
    const { view } = await renderScreen({}, {
      cashflow: { status: 'loaded', data: { zero: 40, bars: [{ date: '2026-10-01T00:00:00.000Z', amount: -200, width: 40 }, { date: '2026-11-01T00:00:00.000Z', amount: 300, width: 60 }] } },
      loans: { status: 'loaded', data: { hasLoans: true, upcoming: [{
        loanKey: 3, name: 'Mortgage', currency: { code: 'EUR', currencyKey: 1 }, includeInNetWorth: true, nextPaymentDate: '2026-11-20T00:00:00.000Z',
        openingBalanceDate: '2020-01-01', openingPrincipalBalance: 200000, outstandingPrincipal: 150000, paymentFrequency: 'MONTHLY',
        progressBasis: 'OPENING_BALANCE', progressPercentage: 25, rateType: 'FIXED', regularPaymentAmount: 900, remainingTermMonthsEstimated: 200,
        securedAsset: null, status: 'ACTIVE', type: 'MORTGAGE', annualInterestRateBps: 350, providerName: 'Bank',
      }] } },
      latest: { status: 'loaded', data: { review: { count: 3, currency: 'EUR', totalAbs: 1240 }, transactions: [{
        transactionKey: 1, transactionDate: '2026-11-03T10:00:00.000Z', accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
        description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: false, appuserTransactionCategories: [], recurringSeries: null,
      }] } },
    })
    expect(view.getByRole('header', { name: 'What was left' })).toBeOnTheScreen()
    expect(view.getByText('Last 2 months')).toBeOnTheScreen()
    expect(view.getByLabelText('Nov, €300')).toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'Up to today' })).toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'Next loan payments' })).toBeOnTheScreen()
    expect(view.getByRole('link', { name: 'Mortgage' })).toBeOnTheScreen()
    expect(view.getByText(/left at 3\.50%, Bank/)).toBeOnTheScreen()
    expect(view.getByText('Coffee shop')).toBeOnTheScreen()
    expect(view.getByText('Uncategorized')).toBeOnTheScreen()
    expect(view.getByLabelText('November 3')).toBeOnTheScreen()
    expect(view.getByText('3 transactions to review · €1,240.00 in total')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review now' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'All transactions' })).toBeOnTheScreen()
  })

  describe('the cash flow timeline', () => {
    const day = (date: Date, figures: Partial<{ moneyIn: number; moneyOut: number; due: number }> = {}) => ({
      date, moneyIn: 0, moneyOut: 0, due: 0, isToday: date.getTime() === new Date(2026, 10, 5).getTime(), ...figures,
    })
    const days = [day(new Date(2026, 10, 4), { moneyIn: 2000, moneyOut: 64 }), day(new Date(2026, 10, 5)), day(new Date(2026, 10, 6), { due: 35 })]
    const water = { key: 'bill-1', kind: 'bill' as const, name: 'Water', day: '2026-11-02', amount: 21.5, currency: 'EUR', href: '/accounts/recurring', overdue: true }
    const mortgage = { key: 'loan-3', kind: 'loan' as const, name: 'Mortgage', day: '2026-11-20', amount: 900, currency: 'EUR', href: '/loans/3', overdue: false }
    const loaded = { timeline: { status: 'loaded' as const, data: { currency: 'EUR', days } }, upcoming: { payments: [water, mortgage], busy: false, failed: false } }

    it('reads out each day that moved or is due', async () => {
      const { view } = await renderScreen({}, loaded)
      expect(view.getByTestId('home-timeline-plot').props.accessibilityLabel).toBe(
        'Money in and out by day. November 4: €2,000 in, €64 out. November 6: €35 to pay',
      )
      expect(view.getByText('To pay')).toBeOnTheScreen()
    })

    it.each([1, 31])('writes the largest figure over the line that marks today, on the %sst', async (dayOfMonth) => {
      const monthDays = timelineDays({
        cashflow: [{ date: dayKey(new Date(2026, 11, dayOfMonth - 5)), amount: 3650, income: 3650, expenses: 0, savingsRate: null }],
        payments: [], currency: 'EUR', today: new Date(2026, 11, dayOfMonth), back: 7, ahead: 27,
      })
      const { view } = await renderScreen({}, { ...loaded, timeline: { status: 'loaded', data: { currency: 'EUR', days: monthDays } } })
      expect(view.getByText('+€3,650').parent).toHaveStyle({ backgroundColor: themeTokens.colors.light.background })
    })

    it('lists what comes next, says what is overdue and opens a payment', async () => {
      const { view, props } = await renderScreen({}, loaded)
      expect(view.getByLabelText('Water, Bill or subscription, November 2, overdue, €21.50')).toBeOnTheScreen()
      await fireEvent.press(view.getByLabelText('Mortgage, Loan payment, November 20, €900.00'))
      expect(props.onNavigate).toHaveBeenCalledWith('/loans/3')
    })

    it('shows six payments, then the rest', async () => {
      const payments = Array.from({ length: 8 }, (_, index) => ({ ...mortgage, key: `loan-${index}`, name: `Loan ${index + 1}` }))
      const { view } = await renderScreen({}, { upcoming: { payments, busy: false, failed: false } })
      expect(view.queryByText('Loan 7')).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: '2 more' }))
      expect(view.getByText('Loan 8')).toBeOnTheScreen()
    })

    it('says when some payments did not load, rather than that nothing is due', async () => {
      const { view } = await renderScreen({}, { upcoming: { payments: [], busy: false, failed: true } })
      expect(view.getByText('Some upcoming payments didn’t load.')).toBeOnTheScreen()
      expect(view.queryByText('Nothing due in the next few weeks.')).toBeNull()
    })

    it('draws nothing for a server without daily rows, and keeps the lists', async () => {
      const { view } = await renderScreen({}, { ...loaded, timeline: { status: 'loaded', data: { currency: null, days } } })
      expect(view.queryByTestId('home-timeline-plot')).toBeNull()
      expect(view.getByText('Mortgage')).toBeOnTheScreen()
    })

    describe('its heading, with nothing to draw', () => {
      const quiet = { currency: 'EUR', days: days.map(({ date }) => day(date)) }

      it('leaves it out and starts with the lists', async () => {
        const { view } = await renderScreen({}, { ...loaded, timeline: { status: 'loaded', data: quiet } })
        expect(view.queryByRole('header', { name: 'Cash flow' })).toBeNull()
        expect(view.getByRole('header', { name: 'Up to today' })).toBeOnTheScreen()
        expect(view.getByRole('header', { name: 'Coming up' })).toBeOnTheScreen()
      })

      it('keeps it over a note about amounts without a rate', async () => {
        const completeness = { currencyCode: 'EUR', isComplete: false, unconvertedTransactions: 2, unconvertedCurrencies: ['GBP'] }
        const { view } = await renderScreen({}, { ...loaded, timeline: { status: 'loaded', data: { ...quiet, completeness } } })
        expect(view.getByRole('header', { name: 'Cash flow' })).toBeOnTheScreen()
        expect(view.getByTestId('home-timeline-unconverted')).toBeOnTheScreen()
      })

      it.each(['loading', 'error'] as const)('keeps it while the days are %s', async (status) => {
        const { view } = await renderScreen({}, { ...loaded, timeline: { status } })
        expect(view.getByRole('header', { name: 'Cash flow' })).toBeOnTheScreen()
      })

      it('keeps it while a bill that may be drawn still loads', async () => {
        const { view } = await renderScreen({}, { timeline: { status: 'loaded', data: quiet }, upcoming: { payments: [], busy: true, failed: false } })
        expect(view.getByRole('header', { name: 'Cash flow' })).toBeOnTheScreen()
      })
    })

    it('hides every amount in privacy mode', async () => {
      const { view } = await renderScreen({}, loaded, memoryPreferenceStorage(true))
      expect(view.getByTestId('home-timeline-plot').props.accessibilityLabel).toContain('Hidden amount in')
      expect(renderedText(view.toJSON())).not.toMatch(/2,000|900|21\.50/)
    })
  })

  describe('the review status', () => {
    const latestTransaction = {
      transactionKey: 1, transactionDate: '2026-11-03T10:00:00.000Z', accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
      description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: true, appuserTransactionCategories: [], recurringSeries: null,
    }

    it('opens the ledger filtered to unreviewed transactions', async () => {
      const { view, props } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: { count: 3, currency: 'EUR', totalAbs: 1240 }, transactions: [latestTransaction] } },
      })
      await fireEvent.press(view.getByRole('button', { name: 'Review now' }))
      expect(props.onNavigate).toHaveBeenCalledWith('/accounts/transactions?filter=unreviewed')
    })

    it('is not there when nothing is waiting', async () => {
      const { view } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: { count: 0, currency: 'EUR', totalAbs: 0 }, transactions: [latestTransaction] } },
      })
      expect(view.getByText('Coffee shop')).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Review now' })).toBeNull()
    })

    it('shows nothing for an account with no transactions', async () => {
      const { view } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: { count: 0, currency: 'EUR', totalAbs: 0 }, transactions: [] } },
      })
      expect(view.queryByRole('button', { name: 'Review now' })).toBeNull()
    })

    it('shows nothing for an account with only an opening balance', async () => {
      const { view } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: { count: 3, currency: 'EUR', totalAbs: 1240 }, transactions: [{ ...latestTransaction, transactionKey: -1, description: 'Initial balance' }] } },
      })
      expect(view.queryByRole('button', { name: 'Review now' })).toBeNull()
    })

    it('masks the amount at stake in privacy mode, but not the count', async () => {
      const { view } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: { count: 3, currency: 'EUR', totalAbs: 1240 }, transactions: [latestTransaction] } },
      }, memoryPreferenceStorage(true))
      const text = renderedText(view.toJSON())
      expect(text).toContain('3 transactions to review')
      expect(text).toContain('•')
      expect(text).not.toContain('1,240')
    })
  })

  it('shows this month’s income, spending and savings rate with the change from last month', async () => {
    const { view } = await renderScreen({}, {
      cashflow: { status: 'loaded', data: {
        zero: 0,
        bars: [{ date: '2026-11-01T00:00:00.000Z', amount: 600, width: 100 }],
        summary: {
          income: 2000,
          spending: 1400,
          savingsRate: 0.3,
          comparison: { expenses: 1520, income: 1880, savingsRate: 0.1915, month: new Date(2026, 9, 1), samePoint: true },
          incomeDelta: 120,
          spendingDelta: -120,
          savingsRateDelta: 10.85,
        },
      } },
    })

    const text = renderedText(view.toJSON())
    expect(text).toContain('November')
    expect(text).toContain('Income')
    expect(text).toContain('€2,000.00')
    expect(text).toContain('Spending')
    expect(text).toContain('€1,400.00')
    expect(text).toContain('Savings rate')
    expect(text).toContain('30%')
    expect(text).toContain('+10.9 pts')
    expect(text).toContain('vs same point last month')
    expect(text).toContain('Savings rate is income minus spending')
  })

  describe.each(['America/New_York', 'Asia/Tokyo'])('for a viewer in %s', (zone) => {
    inTimeZone(zone)

    it('dates a date-only bank booking in the latest transactions on its own date', async () => {
      const { view } = await renderScreen({}, {
        latest: { status: 'loaded', data: { review: null, transactions: [{
          transactionKey: 1, transactionDate: '2026-08-01T00:00:00.000Z', accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
          description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: true, appuserTransactionCategories: [], recurringSeries: null,
        }] } },
      })
      expect(view.getByLabelText('August 1')).toBeOnTheScreen()
    })
  })

  describe('"Is this the same money?"', () => {
    const portfolioLink = {
      portfolios: [{ portfolioKey: 7, name: 'Long term' }],
      accounts: [{ accountKey: 21, accountName: 'Brokerage cash', accountType: 'INVESTMENT', source: 'open_banking' }],
    }

    it('leads the balance sheet, with Link a portfolio and Dismiss', async () => {
      const onDismissPortfolioLink = jest.fn()
      const { view } = await renderScreen({ onDismissPortfolioLink, onLinkPortfolio: jest.fn() }, { portfolioLink })
      const sheet = within(view.getByTestId('home-balance-sheet'))
      expect(sheet.getByRole('alert', { name: /^Is this the same money\?\. You have an investment account/ })).toBeOnTheScreen()
      expect(sheet.getByRole('button', { name: 'Link a portfolio' })).toBeOnTheScreen()
      await fireEvent.press(sheet.getByRole('button', { name: 'Dismiss' }))
      expect(onDismissPortfolioLink).toHaveBeenCalledTimes(1)
    })

    it('is absent without a suggestion', async () => {
      const { view } = await renderScreen({ onLinkPortfolio: jest.fn() }, { portfolioLink: null })
      expect(view.queryByTestId('home-portfolio-link-suggestion')).toBeNull()
    })

    it('links from its sheet, preselecting cash only for a synced account, and closes once saved', async () => {
      const onLinkPortfolio = jest.fn().mockResolvedValue({ status: 'saved' })
      const { view } = await renderScreen({ onLinkPortfolio }, { portfolioLink })
      await fireEvent.press(view.getByRole('button', { name: 'Link a portfolio' }))
      const sheet = within(view.getByTestId('home-portfolio-link-sheet'))
      expect(sheet.getByRole('header', { name: 'Link a portfolio to its account' })).toBeOnTheScreen()
      await fireEvent.press(sheet.getByRole('button', { name: 'Portfolio, Select a portfolio' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Long term' }))
      await fireEvent.press(sheet.getByRole('button', { name: 'Account that holds this portfolio, Not linked' }))
      await fireEvent.press(view.getByRole('radio', { name: 'Brokerage cash' }))
      expect(sheet.getByRole('button', { name: "Does this account's balance include your investments?, No, cash only" })).toBeOnTheScreen()
      await fireEvent.press(sheet.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onLinkPortfolio).toHaveBeenCalledWith(7, { accountId: 21, mode: 'cash_only' }))
      await waitFor(() => expect(view.queryByTestId('home-portfolio-link-sheet')).toBeNull())
    })

    it.each([
      ['pt-PT', 'É o mesmo dinheiro?', /^Tens uma conta de investimento/, 'Já ligado por Ana'],
      ['es', '¿Es el mismo dinero?', /^Tienes una cuenta de inversión/, 'Ya vinculada por Ana'],
    ] as const)('speaks %s, naming who holds a refused link', async (locale, title, body, held) => {
      const onLinkPortfolio = jest.fn().mockResolvedValue({ status: 'failed', failure: 'link-held', holder: 'Ana' })
      const { view } = await renderScreen({ onLinkPortfolio }, { portfolioLink }, undefined, locale)
      expect(view.getByText(title)).toBeOnTheScreen()
      expect(view.getByText(body)).toBeOnTheScreen()
      const i18n = await initMobileI18n(locale)
      await fireEvent.press(view.getByRole('button', { name: i18n.t('portfolioAccountLink.suggestionLink') }))
      const sheet = within(view.getByTestId('home-portfolio-link-sheet'))
      await fireEvent.press(sheet.getByRole('button', { name: new RegExp(`^${i18n.t('portfolioAccountLink.portfolioLabel')},`) }))
      await fireEvent.press(view.getByRole('radio', { name: 'Long term' }))
      await fireEvent.press(sheet.getByRole('button', { name: new RegExp(`^${i18n.t('portfolioAccountLink.accountLabel')},`) }))
      await fireEvent.press(view.getByRole('radio', { name: 'Brokerage cash' }))
      await fireEvent.press(sheet.getByRole('button', { name: i18n.t('portfolioAccountLink.save') }))
      expect(await sheet.findByText(held)).toBeOnTheScreen()
    })
  })

  it('opens the required budget setup from the collapsed spending goal', async () => {
    const { view, props } = await renderScreen({}, { setup: { account: true, transactions: true, budget: false, onboardingGoals: ['spending'] } })
    await fireEvent.press(view.getByRole('link', { name: 'Build a budget from your spending, Incomplete' }))
    expect(props.onNavigate).toHaveBeenCalledWith('/budgets/create')
  })

  it('shows the setup checklist until every step is done, with its steps behind a toggle', async () => {
    const { view, props } = await renderScreen({}, { setup: { account: true, transactions: true, budget: true, portfolio: false } })
    expect(view.getByText('Finish setting up your dashboard')).toBeOnTheScreen()
    expect(view.getByText('3 of 4 steps complete')).toBeOnTheScreen()
    expect(view.getByText('You’re almost there: one more step unlocks a more useful overview.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Show onboarding steps' }))
    await fireEvent.press(view.getByRole('link', { name: 'Track your investments, Incomplete' }))
    expect(props.onNavigate).toHaveBeenCalledWith('/portfolio')
    await fireEvent.press(view.getByRole('button', { name: 'Hide for now' }))
    expect(props.onDismissSetup).toHaveBeenCalled()

    const done = await renderScreen({}, { setup: { account: true, transactions: true, budget: true, portfolio: true } })
    expect(done.view.queryByText('Finish setting up your dashboard')).toBeNull()
  })

  it.each([
    ['JPY', '¥250,000', 'Nov, ¥410,000'],
    ['KWD', 'KWD 250,000.000', 'Nov, KWD 410,000'],
    ['EUR', '€250,000.00', 'Nov, €410,000'],
  ])('shows the cash flow in its own currency, %s, before the net worth has loaded', async (currencyCode, spending, bar) => {
    const cashflow = (completeness?: { currencyCode: string }): Partial<HomeSections> => ({ cashflow: { status: 'loaded', data: {
      zero: 0,
      bars: [{ date: '2026-11-01T00:00:00.000Z', amount: 410_000, width: 100 }],
      completeness,
      summary: { income: 660_000, spending: 250_000, savingsRate: 0.62, comparison: null, incomeDelta: null, spendingDelta: null, savingsRateDelta: null },
    } } })
    const { view } = await renderScreen({ state: { status: 'loading' } }, cashflow({ currencyCode }))
    expect(view.getByLabelText(bar)).toBeOnTheScreen()
    expect(view.getByLabelText(spending)).toBeOnTheScreen()
    await view.unmount()
    // An older server names no currency there: the figures stand alone until the net worth names it.
    const older = await renderScreen({ state: { status: 'loading' } }, cashflow())
    expect(older.view.getByLabelText('Nov, 410,000')).toBeOnTheScreen()
    expect(renderedText(older.view.toJSON())).not.toMatch(/€/)
  })

  it('fails one section at a time', async () => {
    const { view, props } = await renderScreen({}, { cashflow: { status: 'error' }, month: { status: 'loading' } })
    expect(view.getByText('Error loading data')).toBeOnTheScreen()
    expect(view.getByRole('progressbar', { name: 'This month' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
    expect(props.onRetryCashflow).toHaveBeenCalled()
  })

  it('keeps the top spending category as the fallback when no insight fires', async () => {
    const { view } = await renderScreen({}, { insights: { status: 'loaded', data: { fallback: { name: 'Groceries', amount: 420, currency: 'EUR' }, insights: [] } } })
    expect(view.getByRole('header', { name: 'Insights' })).toBeOnTheScreen()
    expect(view.getByText('Groceries — €420.00 this month')).toBeOnTheScreen()
  })

  it('renders an insight card with its figures and a link to the underlying rows', async () => {
    const insight = {
      facts: {
        baselineAmount: '100', categoryKey: 9, categoryKeys: [10, 11], categoryName: 'Food',
        currency: 'EUR', currentAmount: '150', daysElapsed: 10, deviationPercent: '50.00',
        direction: 'above' as const, fromDate: '2026-11-01T00:00:00.000Z', toDate: '2026-11-10T12:00:00.000Z',
      },
      id: 'spending-1', period: '2026-11', severity: 'warning' as const, type: 'spending_vs_normal' as const,
    }
    const { view, props } = await renderScreen({}, { insights: { status: 'loaded', data: { fallback: null, insights: [insight] } } })

    expect(view.getByText('Food is 50% above its usual pace.')).toBeOnTheScreen()
    expect(view.getByText(/€150\.00 so far, normally €100\.00 by this point\./)).toBeOnTheScreen()
    fireEvent.press(view.getByRole('button', { name: 'View transactions' }))
    expect(props.onNavigate).toHaveBeenCalledWith(expect.stringContaining('/accounts/transactions?fromDate='))
  })

  describe('privacy mode', () => {
    /** Any figure with a currency beside it, in either position. */
    const MONEY = /€\s?[\d−-]|\d\s?€/
    const loadedSections: Partial<HomeSections> = {
      cashflow: { status: 'loaded', data: { zero: 0, bars: [{ date: '2026-10-31', amount: -250 }, { date: '2026-11-30', amount: 410 }] } as never },
      insights: { status: 'loaded', data: { fallback: { name: 'Groceries', amount: 321.45, currency: 'EUR' }, insights: [] } } as never,
    }

    it('shows the same sections\' amounts with the mode off (the control for the test below)', async () => {
      const { view } = await renderScreen({}, loadedSections, memoryPreferenceStorage(false))
      const tree = renderedText(view.toJSON())
      for (const figure of ['1,200', '1,825', '321.45', '410']) expect(tree).toContain(figure)
    })

    it('shows no amount anywhere on home, in text or in accessibility labels', async () => {
      const { view } = await renderScreen({}, loadedSections, memoryPreferenceStorage(true))
      expect((await view.findAllByLabelText('Hidden amount')).length).toBeGreaterThan(0)
      const tree = renderedText(view.toJSON())
      expect(tree).not.toMatch(MONEY)
      for (const figure of ['1,200', '1,825', '625', '100.00', '300.00', '321.45', '410', '250']) expect(tree).not.toContain(figure)
      expect(view.getByLabelText(/^Net worth, Hidden amount, EUR/)).toBeOnTheScreen()
      expect(view.getByLabelText('You own, Hidden amount')).toBeOnTheScreen()
    })

    it('keeps the savings rate visible while the amounts are hidden', async () => {
      const { view } = await renderScreen({}, {
        cashflow: { status: 'loaded', data: {
          zero: 0,
          bars: [{ date: '2026-11-01T00:00:00.000Z', amount: 600, width: 100 }],
          summary: {
            income: 2000,
            spending: 1400,
            savingsRate: 0.3,
            comparison: { expenses: 1520, income: 1880, savingsRate: 0.1915, month: new Date(2026, 9, 1), samePoint: true },
            incomeDelta: 120,
            spendingDelta: -120,
            savingsRateDelta: 10.85,
          },
        } },
      }, memoryPreferenceStorage(true))

      const text = renderedText(view.toJSON())
      expect(text).toContain('30%')
      expect(text).toContain('+10.9 pts')
      expect(text).not.toMatch(MONEY)
    })

    it('toggles from the shared privacy switch and remembers the choice on the device', async () => {
      const storage = memoryPreferenceStorage(false)
      const { view } = await renderScreen({}, {}, storage)
      expect(await view.findByLabelText('You own, €1,825.00')).toBeOnTheScreen()

      await fireEvent.press(view.getByRole('button', { name: 'Hide amounts' }))
      expect(await view.findByLabelText('You own, Hidden amount')).toBeOnTheScreen()
      expect(renderedText(view.toJSON())).not.toMatch(MONEY)
      expect(storage.saved).toEqual([true])

      await fireEvent.press(view.getByRole('button', { name: 'Show amounts' }))
      expect(await view.findByLabelText('You own, €1,825.00')).toBeOnTheScreen()
      expect(storage.saved).toEqual([true, false])
    })
  })

  describe('the credit cards', () => {
    const visa = {
      accountKey: 7,
      accountName: 'Visa',
      currency: 'EUR',
      installments: { amount: 37.5, count: 2 },
      openStatement: { balance: 60.15, charges: 60.15, dueDate: '2026-12-10', payments: 0, periodEnd: '2026-11-25', periodStart: '2026-10-26' },
      unpaid: null,
    }

    it('shows nothing while the viewer sees no card', async () => {
      const { view } = await renderScreen({}, { creditCards: null })
      expect(view.queryByRole('header', { name: 'Credit cards' })).toBeNull()
    })

    it('shows nothing when no card is left under the member filter', async () => {
      const { view } = await renderScreen({}, { creditCards: { status: 'loaded', data: [] } })
      expect(view.queryByRole('header', { name: 'Credit cards' })).toBeNull()
    })

    it("shows each card's open statement, its installments, and opens the card", async () => {
      const { view, props } = await renderScreen({}, { creditCards: { status: 'loaded', data: [visa] } })

      expect(view.getByRole('header', { name: 'Credit cards' })).toBeOnTheScreen()
      expect(view.getByText('Visa')).toBeOnTheScreen()
      expect(view.getByText(/^Open statement, closes .+, due .+$/)).toBeOnTheScreen()
      expect(view.getByText(/^2 installments in this statement: €37\.50$/)).toBeOnTheScreen()
      await fireEvent.press(view.getByTestId('home-credit-card-7'))
      expect(props.onNavigate).toHaveBeenCalledWith('/accounts/7')
    })

    it('says what closed statements still owe is overdue in words, and what is not yet due is to pay', async () => {
      const overdue = { ...visa, accountKey: 8, accountName: 'Late card', unpaid: { balance: 170, dueDate: '2026-10-10', statementCount: 2, status: 'overdue' as const } }
      const closed = { ...visa, accountKey: 9, accountName: 'Closed card', unpaid: { balance: 80, dueDate: '2026-11-10', statementCount: 1, status: 'closed' as const } }
      const { view } = await renderScreen({}, { creditCards: { status: 'loaded', data: [overdue, closed] } })

      expect(view.getByText(/^Overdue: €170\.00 from closed statements, due .+$/)).toBeOnTheScreen()
      expect(view.getByText(/^Still to pay from closed statements: €80\.00 by .+$/)).toBeOnTheScreen()
    })

    it('keeps the section with a retry when it fails to load', async () => {
      const onRetryCreditCards = jest.fn()
      const { view } = await renderScreen({ onRetryCreditCards }, { creditCards: { status: 'error' } })

      expect(view.getByRole('header', { name: 'Credit cards' })).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
      expect(onRetryCreditCards).toHaveBeenCalledTimes(1)
    })
  })

  describe('the saved home layout', () => {
    const headingOrder = (view: Awaited<ReturnType<typeof renderScreen>>['view']) =>
      view.getAllByRole('header').map((header) => header.props.children).filter((name): name is string => typeof name === 'string')

    it('renders the sections in the saved order and skips hidden ones', async () => {
      const { view } = await renderScreen({
        layout: [
          { id: 'net-worth', hidden: false },
          { id: 'loans', hidden: false },
          { id: 'this-month', hidden: true },
          { id: 'cashflow', hidden: false },
          { id: 'balance-sheet', hidden: false },
          { id: 'latest-transactions', hidden: false },
        ],
      })

      const order = headingOrder(view)
      expect(order.indexOf('Next loan payments')).toBeLessThan(order.indexOf('What was left'))
      expect(view.queryByRole('header', { name: 'This month' })).toBeNull()
      expect(view.getByRole('header', { name: 'Net worth' })).toBeOnTheScreen()
    })

    it('opens the customize screen from the header', async () => {
      const onCustomize = jest.fn()
      const { view } = await renderScreen({ onCustomize })

      await fireEvent.press(view.getByTestId('home-customize'))

      expect(onCustomize).toHaveBeenCalledTimes(1)
    })

    it('renders every section when no layout is saved', async () => {
      const { view } = await renderScreen()

      expect(view.getByRole('header', { name: 'This month' })).toBeOnTheScreen()
      expect(view.getByRole('header', { name: 'Cash flow' })).toBeOnTheScreen()
    })
  })
})
