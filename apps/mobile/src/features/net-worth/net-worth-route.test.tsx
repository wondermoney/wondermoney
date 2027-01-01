import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AppState, type AppStateStatus } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { initAnalytics, resetAnalytics, setAnalyticsEnabled } from '@/lib/telemetry/analytics'
import { inTimeZone } from '@/test/time-zone'

import { NetWorthRoute } from './net-worth-route'

jest.mock('@/features/onboarding/use-onboarding-bootstrap', () => ({
  useOnboardingBootstrap: () => ({ isSuccess: true, data: { onboarding: { completed: mockOnboardingCompleted } } }),
}))
let mockIntroGoals: string[] = []
jest.mock('@/features/onboarding/use-onboarding-goals', () => ({
  useIntroOnboardingGoals: () => mockIntroGoals,
  useSaveOnboardingGoals: () => jest.fn(),
}))
jest.mock('@/features/example-data/example-data-option', () => ({ ExampleDataOption: () => null }))
jest.mock('victory-native', () => ({ CartesianChart: () => null, Area: () => null, Line: () => null }))

const mockPush = jest.fn()
const idle = () => ({ isSuccess: false, isLoading: false, data: undefined as unknown, error: null as unknown, isRefreshFailure: false, isRefreshing: false, isAccessTransition: false, refetch: jest.fn() })
const loaded = (data: unknown) => ({ ...idle(), data, isSuccess: true })

const netWorthData = {
  totalNetWorth: 1200,
  currencyCode: 'EUR',
  assets: { accounts: 1500, portfolios: 0 },
  liabilities: { loans: 0 },
  unsupportedCurrencies: { loans: 0, portfolios: 0 },
  rows: [{ type: 'accounts', name: 'Main account', balance: 1500 }],
}

let mocks: Record<string, ReturnType<typeof idle>> = {}
let mockMonths: ReturnType<typeof idle>[] = []
let mockDismissed = false
const mockDismiss = jest.fn()

let mockFocused = true
let mockInstanceKnown = true
let mockStorage = true
let mockDemo: boolean | undefined = false
let mockProviders = ['enable_banking']
jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused, useRouter: () => ({ push: mockPush }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: jest.fn() }) }))
// The member each hook was last asked for (the member filter), by hook.
const mockMemberArgs: Record<string, unknown> = {}
// The "today" each date-scoped hook was last asked for, by hook.
const mockTodayArgs: Record<string, Date | undefined> = {}
// The screen renders as is; its last props give the test Home's pull to refresh.
let mockScreenProps: { onRefresh: () => void | Promise<void> } | null = null
jest.mock('./net-worth-screen', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const actual = jest.requireActual<typeof import('./net-worth-screen')>('./net-worth-screen')
  return { ...actual, NetWorthScreen: (props: Parameters<typeof actual.NetWorthScreen>[0]) => { mockScreenProps = props; return createElement(actual.NetWorthScreen, props) } }
})
const pullToRefresh = () => act(async () => { await mockScreenProps!.onRefresh() })
let mockHouseholdMembers: unknown = null
jest.mock('@/features/household/use-household-members', () => ({
  useHouseholdMembers: () => mockHouseholdMembers ?? jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS,
}))
let mockWriteAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockWriteAccess, demo: false }) }))
jest.mock('./use-net-worth', () => ({ useNetWorth: (member?: string) => { mockMemberArgs.netWorth = member; return mocks.netWorth } }))
jest.mock('./use-net-worth-history', () => ({ useNetWorthHistory: (_months: number, member?: string) => { mockMemberArgs.history = member; return mocks.history } }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mocks.accounts }))
const mockCreditCardArgs: { member?: string; enabled?: boolean } = {}
jest.mock('@/features/accounts/use-credit-card-summaries', () => ({
  useCreditCardSummaries: (member: string | undefined, enabled: boolean) => {
    mockCreditCardArgs.member = member
    mockCreditCardArgs.enabled = enabled
    return mocks.creditCards
  },
}))
jest.mock('@/lib/server/use-instance', () => ({
  useInstanceKnown: () => mockInstanceKnown,
  useConfirmedFeature: (select: (features: { fileStorage: boolean; bankSyncProviders: string[] }) => boolean) =>
    mockInstanceKnown && select({ fileStorage: mockStorage, bankSyncProviders: mockProviders }),
}))
jest.mock('@/features/budgets/use-budgets', () => ({ useBudgets: () => mocks.budgets }))
jest.mock('@/features/recurring/use-recurring-occurrences', () => ({ useRecurringOccurrences: () => mocks.occurrences }))
jest.mock('@/features/loans/use-loans', () => ({ useLoans: () => mocks.loans }))
jest.mock('@/features/transactions/use-transactions', () => ({
  useTransactions: (filters: unknown) => { mockMemberArgs.latest = filters; return mocks.latest },
}))
jest.mock('@/features/transactions/use-transaction-review-summary', () => ({
  useTransactionReviewSummary: () => ({ ...mocks.reviewSummary, isFetchedAfterMount: true, isSuccess: true }),
}))
jest.mock('@/features/account-insights/use-top-spending-category', () => ({ useTopSpendingCategory: (now: Date | undefined, member?: string) => { mockTodayArgs.insight = now; mockMemberArgs.insight = member; return mocks.insight } }))
jest.mock('@/features/insights/use-insights', () => ({ useInsights: () => mocks.insights }))
jest.mock('./use-home-data', () => ({
  useHomeBudgetMonths: () => mockMonths,
  useHomeCashflow: (today: Date, member?: string) => { mockTodayArgs.cashflow = today; mockMemberArgs.cashflow = member; return mocks.cashflow },
  useHomeCashflowComparison: (today: Date, member?: string) => { mockTodayArgs.cashflowComparison = today; mockMemberArgs.cashflowComparison = member; return mocks.cashflowComparison },
  useHomeDailyCashflow: (today: Date, back: number, member?: string) => { mockTodayArgs.daily = today; mockMemberArgs.daily = member; mockMemberArgs.daysBack = back; return mocks.daily },
  useHomePortfolios: () => mocks.portfolios,
}))
let mockWeekly = false
let mockOnboardingCompleted = true
let mockHideLatest = false
let mockReturning = false
jest.mock('./return-visit-provider', () => ({
  useReturnVisit() {
    const { useState } = jest.requireActual<typeof import('react')>('react')
    const [dismissed, dismiss] = useState(false)
    if (dismissed) return null
    const visit = { cancelWeekly: jest.fn(), showWeekly: jest.fn(), claimWeekly: jest.fn(), show: jest.fn(), stop: () => dismiss(true) }
    if (mockWeekly) return { weekly: 'shown', promoted: true, visit }
    return mockReturning ? { offeredAt: 1, promoted: true, visit } : null
  },
}))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({ isFetching: false, isFetchedAfterMount: true, isSuccess: mockDemo !== undefined, data: { profile: { demo: mockDemo } } }) }))
let mockBankAlertBanner: unknown = null
const mockDismissBankAlert = jest.fn()
jest.mock('@/features/banking/use-bank-alerts', () => ({
  useBankAlertBanner: () => ({ banner: mockBankAlertBanner, settled: true, dismiss: mockDismissBankAlert, refetch: jest.fn() }),
}))
// The signed-in person's own Enable Banking key, as the server answers it.
let mockBankKey: unknown = null
jest.mock('@/features/banking/use-enable-banking-setup', () => ({ useEnableBankingCredential: () => ({ data: mockBankKey, isSuccess: true }) }))
// Whether linking a bank needs a key of the person's own (the server's shared key does not cover them).
let mockBankLink: unknown = { status: 'credential-required', sharedUnavailable: false }
jest.mock('@/features/banking/use-bank-link-credential', () => ({ useBankLinkCredential: () => mockBankLink }))
let mockLinkDismissal = { dismissed: false, loaded: true }
const mockDismissLink = jest.fn()
jest.mock('./use-portfolio-link-suggestion-dismissal', () => ({ usePortfolioLinkSuggestionDismissal: () => ({ ...mockLinkDismissal, dismiss: mockDismissLink }) }))
const mockLinkMutate = jest.fn()
jest.mock('@/features/portfolios/use-portfolio-account-link', () => {
  const actual = jest.requireActual<typeof import('@/features/portfolios/use-portfolio-account-link')>('@/features/portfolios/use-portfolio-account-link')
  return { ...actual, useLinkPortfolioAccount: () => ({ mutateAsync: mockLinkMutate, isPending: false }) }
})
// What Home tells the rating prompt; the hook has its own tests.
const mockRatingPrompt = jest.fn((_home: unknown) => ({ onTouch: jest.fn() }))
jest.mock('@/features/rating/use-rating-prompt', () => ({ useRatingPrompt: (home: unknown) => mockRatingPrompt(home) }))
jest.mock('./use-setup-checklist-dismissal', () => ({ useSetupChecklistDismissal: () => ({ dismissed: mockDismissed, dismiss: mockDismiss, loaded: true }) }))
let mockPreview = false
jest.mock('./weekly-summary', () => ({
  WeeklySummary: ({ children, homeBlocked }: { children: import('react').ReactNode; homeBlocked?: boolean }) => {
    if (!mockWeekly) return children
    const { Text } = jest.requireActual('react-native')
    return homeBlocked ? null : <Text>Weekly spending preview</Text>
  },
}))
let mockSpendingCard = true
jest.mock('./first-answer', () => ({ FirstAnswer: ({ onShown }: { onShown: (shown: boolean) => void }) => {
  const { Text } = jest.requireActual('react-native')
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  useEffect(() => {
    if (!mockSpendingCard) return
    onShown(true)
    return () => onShown(false)
  }, [onShown])
  return mockSpendingCard ? <Text>First answer preview</Text> : null
} }))
let mockGoals: string[] = []
jest.mock('@/features/goals/use-goals', () => ({ useGoals: () => ({ data: { goals: [] }, isSuccess: true }) }))
jest.mock('@/features/preferences/use-dashboard-layout', () => ({
  useDashboardLayout: () => ({
    layout: [
      { id: 'net-worth', hidden: false },
      { id: 'insights', hidden: false },
      { id: 'this-month', hidden: false },
      { id: 'credit-cards', hidden: false },
      { id: 'balance-sheet', hidden: false },
      { id: 'cashflow', hidden: false },
      { id: 'loans', hidden: false },
      { id: 'latest-transactions', hidden: mockHideLatest },
    ],
    onboardingGoals: mockGoals,
    previewFeatures: mockPreview,
    settled: true,
    storedLayout: [],
    isLoading: false,
    isLoadError: false,
    isSaving: false,
    saveError: false,
    retryLoad: jest.fn(),
    save: jest.fn(),
  }),
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>)
}

const now = new Date()
const budget = (budgetKey: number, name: string, categories: unknown[] = []) => ({
  budgetKey, name, description: null, currencyCode: 'EUR', year: now.getFullYear(), month: now.getMonth() + 1, accounts: [], incomes: [], categories,
})

describe('NetWorthRoute', () => {
  beforeEach(() => {
    mockPush.mockClear()
    mockGoals = []
    mockPreview = false
    mockIntroGoals = []
    mockDismissed = false
    mockSpendingCard = true
    mockWeekly = mockHideLatest = false
    mockOnboardingCompleted = true
    mockReturning = false
    mockProviders = ['enable_banking']
    mockBankAlertBanner = null
    mockBankKey = null
    mockBankLink = { status: 'credential-required', sharedUnavailable: false }
    mockDismissBankAlert.mockClear()
    mockLinkDismissal = { dismissed: false, loaded: true }
    mockDismissLink.mockClear()
    mockLinkMutate.mockReset()
    mockMonths = []
    mockHouseholdMembers = null
    mockWriteAccess = 'allowed'
    mocks = {
      netWorth: loaded(netWorthData),
      history: loaded({ currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready', points: [] }),
      accounts: loaded({ accounts: [{ accountKey: 1, refreshedAt: new Date(Date.now() - 26 * 3600_000).toISOString() }] }),
      budgets: loaded({ budgets: [] }),
      loans: loaded({ loans: [] }),
      latest: loaded({ transactions: [] }),
      reviewSummary: loaded({ count: 0, currency: 'EUR', totalAbs: 0 }),
      insight: loaded({ categorySpending: [] }),
      insights: loaded({ insights: [] }),
      cashflow: loaded({ cashflow: [] }),
      cashflowComparison: loaded({ cashflow: [] }),
      daily: loaded({ cashflow: [], groupBy: 'day', completeness: { currencyCode: 'EUR', isComplete: true } }),
      occurrences: loaded({ items: [] }),
      portfolios: loaded({ portfolios: [] }),
      creditCards: idle(),
    }
  })

  describe('first account choices', () => {
    const capture = jest.fn()
    const tags = { app: 'wondermoney', environment: 'development', surface: 'mobile' }
    const viewed = ['first_account_choices_viewed', { presentation: 'list', choices: ['bank', 'import', 'manual'], ...tags }]
    const events = () => capture.mock.calls.filter(([event]) => event.startsWith('first_account_'))
    const initial = AppState.currentState
    const owner = { multiMember: false, viewerRole: 'owner', roleConfirmed: true }
    beforeEach(() => {
      AppState.currentState = 'active'
      mockHouseholdMembers = owner
      mocks.accounts = loaded({ accounts: [] })
      mocks.netWorth = loaded({ ...netWorthData, totalNetWorth: 0, rows: [] })
      capture.mockClear()
      initAnalytics({
        config: { environment: 'local', apiKey: 'phc_test' },
        createClient: () => ({ capture, reset: jest.fn(), optIn: jest.fn(), optOut: jest.fn(), identify: jest.fn(), setPersonProperties: jest.fn() }),
      })
    })
    afterEach(() => {
      AppState.currentState = initial
      mockFocused = mockInstanceKnown = mockStorage = true
      mockDemo = false
      mockProviders = ['enable_banking']
      resetAnalytics()
    })

    async function layout(view: Awaited<ReturnType<typeof renderRoute>>, y = 100, testID = 'home-no-accounts') {
      const notice = view.getByTestId(testID)
      const card = testID === 'home-bank-key-waiting' ? notice.parent : notice
      if (!card) throw new Error('Missing Home card')
      let scroll = card.parent
      while (scroll && !scroll.props.onScroll) scroll = scroll.parent
      if (!scroll) throw new Error('Missing Home scroll view')
      await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
      await fireEvent(card, 'layout', { nativeEvent: { layout: { y, height: 200 } } })
      return scroll
    }

    it('counts the focused card in view once across scrolls and renders, then again on returning', async () => {
      const i18n = await initMobileI18n('en')
      const view = await renderRoute()
      const rerender = () => view.rerender(<I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>)
      const scroll = await layout(view, 650)
      expect(events()).toEqual([])
      await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 400 } } })
      await rerender()
      await layout(view, 650)
      expect(events()).toEqual([viewed])
      mockFocused = false
      await rerender()
      expect(events()).toEqual([viewed])
      mockFocused = true
      await rerender()
      expect(events()).toEqual([viewed, viewed])
    })

    it.each([
      ['manual', 'manual', '/accounts/create'],
      ['import', 'import', '/accounts/create?then=import'],
      ['connect', 'bank', '/more/banking/connect?entry=home_card'],
    ])('selects only the pressed %s path', async (key, choice, href) => {
      const view = await renderRoute()
      await layout(view)
      await fireEvent.press(view.getByTestId('no-account-option-' + key))
      expect(events()).toEqual([viewed, ['first_account_choice_selected', { presentation: 'list', choice, ...tags }]])
      expect(mockPush).toHaveBeenCalledWith(href)
    })

    it('counts the waiting key once in view even when unrelated Home sections are loading', async () => {
      mockBankKey = { status: 'pending', pending: { expiresAt: null } }
      mocks.budgets = idle()
      const view = await renderRoute()
      const shown = () => capture.mock.calls.filter(([, props]) => props.nudge === 'waiting_bank_key_card')
      const scroll = await layout(view, 650, 'home-bank-key-waiting')
      expect(shown()).toEqual([])
      await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 400 } } })
      await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 0 } } })
      await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 400 } } })
      expect(shown()).toEqual([['in_app_nudge_interacted', { action: 'shown', nudge: 'waiting_bank_key_card', ...tags }]])
    })

    it('waits for a fresh layout after a waiting key replaces the card', async () => {
      const i18n = await initMobileI18n('en')
      const view = await renderRoute()
      const rerender = () => view.rerender(<I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>)
      await layout(view)
      mockBankKey = { status: 'pending', pending: { expiresAt: null } }
      await rerender()
      mockBankKey = null
      await rerender()
      await layout(view, 650)
      expect(events()).toEqual([viewed])
      await layout(view)
      expect(events()).toEqual([viewed, viewed])
    })

    it('preserves the SimpleFIN-only bank route without reporting a provider', async () => {
      mockGoals = ['all_in_one']
      mockProviders = ['simplefin']
      const view = await renderRoute()
      await layout(view)
      await fireEvent.press(view.getByRole('button', { name: 'Connect your bank' }))
      expect(mockPush).toHaveBeenLastCalledWith('/more/banking/simplefin/connect')
      expect(events()).toEqual([
        ['first_account_choices_viewed', { presentation: 'suggested', choices: ['bank', 'manual'], ...tags }],
        ['first_account_choice_selected', { presentation: 'suggested', choice: 'bank', ...tags }],
      ])
    })

    it('counts only the deferred suggestion and alternative until the list opens', async () => {
      mockIntroGoals = ['spending']
      const view = await renderRoute()
      await layout(view)
      const suggested = ['first_account_choices_viewed', { presentation: 'suggested', choices: ['import', 'manual'], ...tags }]
      expect(events()).toEqual([suggested])
      await fireEvent.press(view.getByRole('button', { name: 'Import a statement' }))
      expect(mockPush).toHaveBeenLastCalledWith('/accounts/create?then=import')
      const selected = ['first_account_choice_selected', { presentation: 'suggested', choice: 'import', ...tags }]
      await fireEvent.press(view.getByText('All starting points'))
      expect(events()).toEqual([suggested, selected, viewed])
      await fireEvent.press(view.getByText('Back'))
      await fireEvent.press(view.getByText('Change goal'))
      expect(events()).toEqual([suggested, selected, viewed, suggested])
      await fireEvent.press(view.getByText('Track my investments'))
      await fireEvent.press(view.getByRole('button', { name: 'Add a portfolio' }))
      expect(mockPush).toHaveBeenLastCalledWith('/portfolio/create')
      expect(events().slice(4)).toEqual([
        ['first_account_choices_viewed', { presentation: 'suggested', choices: ['manual'], ...tags }],
      ])
    })

    it('omits unavailable actions from a manual fallback and a newly opened list', async () => {
      mockGoals = ['spending']
      mockProviders = []
      mockStorage = false
      const view = await renderRoute()
      await layout(view)
      await fireEvent.press(view.getByText('All starting points'))
      expect(events()).toEqual(['suggested', 'list'].map(presentation =>
        ['first_account_choices_viewed', { presentation, choices: ['manual'], ...tags }]))
    })

    it('excludes import without file storage', async () => {
      mockStorage = false
      const view = await renderRoute()
      await layout(view)
      expect(view.queryByTestId('no-account-option-import')).toBeNull()
      expect(events()).toEqual([['first_account_choices_viewed', { presentation: 'list', choices: ['bank', 'manual'], ...tags }]])
    })

    it.each<[string, () => void]>([
      ['background', () => { AppState.currentState = 'background' }],
      ['another route', () => { mockFocused = false }],
      ['unknown role', () => { mockHouseholdMembers = null }],
      ['failed household refresh', () => { mockHouseholdMembers = { ...owner, roleConfirmed: false } }],
      ['unknown instance', () => { mockInstanceKnown = false }],
      ['unknown profile', () => { mockDemo = undefined }],
      ['demo', () => { mockDemo = true }],
      ['stale accounts', () => { mocks.accounts = { ...mocks.accounts!, isSuccess: false, isRefreshFailure: true } }],
      ['failed portfolio query', () => { mocks.portfolios = { ...idle(), error: new Error() } }],
      ['disabled analytics', () => setAnalyticsEnabled(false)],
      ['no analytics client', () => resetAnalytics()],
    ])('keeps navigation without measuring for %s', async (_case, arrange) => {
      arrange()
      const view = await renderRoute()
      await layout(view)
      await fireEvent.press(view.getByTestId('no-account-option-manual'))
      expect(mockPush).toHaveBeenCalledWith('/accounts/create')
      expect(events()).toEqual([])
    })

    it.each<[string, () => void]>([
      ['loading Home', () => { mocks.netWorth = { ...idle(), isLoading: true } }],
      ['failed Home', () => { mocks.netWorth = { ...idle(), error: new Error() } }],
      ['existing portfolio', () => { mocks.portfolios = loaded({ portfolios: [{ portfolioKey: 3, name: 'Portfolio', balance: 0 }] }) }],
      ['waiting key', () => { mockBankKey = { status: 'pending', pending: { expiresAt: null } } }],
      ['loading budgets', () => { mocks.budgets = { ...idle(), isLoading: true } }],
      ['viewer', () => { mockHouseholdMembers = { ...owner, viewerRole: 'viewer' }; mockWriteAccess = 'refused' }],
      ['accounts loading', () => { mocks.accounts = { ...idle(), isLoading: true } }],
      ['accounts failed', () => { mocks.accounts = { ...idle(), error: new Error() } }],
      ['existing account', () => { mocks.accounts = loaded({ accounts: [{ accountKey: 1 }] }) }],
    ])('has no card or events for %s', async (_case, arrange) => {
      arrange()
      const view = await renderRoute()
      expect(view.queryByTestId('home-no-accounts')).toBeNull()
      expect(events()).toEqual([])
    })
  })

  describe('what it tells the rating prompt', () => {
    const told = () => mockRatingPrompt.mock.calls.at(-1)?.[0]
    const account = (staleness: string) => ({ accountKey: 1, refreshedAt: null, syncStatus: { staleness, lastSyncedAt: null } })
    const row = (extra: object) => ({ transactionKey: 5, transactionDate: now.toISOString(), accountKey: { accountKey: 1, accountName: 'Main', currencyKey: { code: 'EUR' } }, settlementAmount: -5, reviewed: true, appuserTransactionCategories: [], recurringSeries: null, ...extra })

    it('its figures are there, with what a bank sync brought', async () => {
      mocks.accounts = loaded({ accounts: [account('fresh')] })
      mocks.latest = loaded({ transactions: [row({ bankSynced: true })] })
      await renderRoute()
      expect(told()).toEqual({ loaded: true, trouble: false, synced: true })
    })

    it('a transaction added by hand is not a sync', async () => {
      mocks.latest = loaded({ transactions: [row({ bankSynced: false }), row({ transactionKey: -1 })] })
      await renderRoute()
      expect(told()).toEqual({ loaded: true, trouble: false, synced: false })
    })

    it.each<[string, () => void, object]>([
      ['net worth is loading', () => { mocks.netWorth = { ...idle(), isLoading: true } }, { loaded: false }],
      ['net worth failed', () => { mocks.netWorth = { ...idle(), error: new ApiError('http', 500) } }, { loaded: false }],
      ['the last refresh failed', () => { mocks.netWorth = { ...loaded(netWorthData), isRefreshFailure: true } }, { loaded: false }],
      ['there is nothing on Home yet', () => { mocks.netWorth = loaded({ ...netWorthData, rows: [] }) }, { loaded: false }],
      ['the transactions are loading', () => { mocks.latest = { ...idle(), isLoading: true } }, { loaded: false }],
      ['an account does not sync', () => { mocks.accounts = loaded({ accounts: [account('error')] }) }, { trouble: true }],
    ])('%s', async (_what, arrange, expected) => {
      arrange()
      await renderRoute()
      expect(told()).toMatchObject(expected)
    })
  })

  it('offers no member filter in a household of one', async () => {
    const view = await renderRoute()
    expect(view.queryByTestId('member-filter')).toBeNull()
    expect(mockMemberArgs.netWorth).toBeUndefined()
  })

  it('labels partial cash flow and withholds changes based on incomplete amounts', async () => {
    const today = new Date()
    const thisMonth = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)).toISOString()
    const previousMonth = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 1, 1)).toISOString()
    mocks.cashflow = loaded({
      cashflow: [{ date: thisMonth, amount: 100, income: 500, expenses: 400, savingsRate: 0.2 }],
      completeness: { currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['USD'], unconvertedTransactions: 1 },
    })
    mocks.cashflowComparison = loaded({
      cashflow: [{ date: previousMonth, amount: 20, income: 200, expenses: 180, savingsRate: 0.1 }],
    })
    const view = await renderRoute()
    const section = within(view.getByTestId('home-cashflow'))
    expect(section.getByTestId('home-cashflow-unconverted')).toBeOnTheScreen()
    expect(section.getByText('Savings rate')).toBeOnTheScreen()
    expect(section.queryAllByText(/^(vs|versus) /i)).toHaveLength(0)
  })

  it('narrows net worth, cash flow, spending and the latest transactions to the chosen member', async () => {
    const { householdMembersModel } = jest.requireActual<typeof import('@/features/household/member-attribution')>('@/features/household/member-attribution')
    mockHouseholdMembers = householdMembersModel({
      members: [
        { appuserKey: 11, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' },
        { appuserKey: 12, emailAddress: 'bruno@example.test', firstName: 'Bruno', role: 'member' },
      ],
      maxMembers: 6,
      pendingInvites: [],
      viewerAppuserKey: 11,
    })
    const view = await renderRoute()
    await fireEvent.press(view.getByTestId('member-filter'))
    await fireEvent.press(view.getByRole('radio', { name: 'Bruno' }))
    expect(mockMemberArgs).toMatchObject({ netWorth: '12', history: '12', cashflow: '12', cashflowComparison: '12', insight: '12', latest: { memberKeys: [12] } })
    await fireEvent.press(view.getByTestId('member-filter'))
    await fireEvent.press(view.getByRole('radio', { name: 'Shared' }))
    expect(mockMemberArgs).toMatchObject({ netWorth: 'shared', cashflow: 'shared', latest: { memberKeys: ['shared'] }, daily: 'shared', daysBack: 34 })
    // Bills, loans and cards are the household's, so under a filter nothing is coming up.
    expect(view.queryByTestId('home-upcoming')).toBeNull()
    expect(mockCreditCardArgs.member).toBe('shared')
  })

  it('asks for the credit cards only when the accounts include a card, and lists them', async () => {
    const without = await renderRoute()
    expect(mockCreditCardArgs.enabled).toBe(false)
    expect(without.queryByTestId('home-credit-cards')).toBeNull()
    without.unmount()

    mocks.accounts = loaded({ accounts: [{ accountKey: 7, creditCard: { statementCloseDay: 25, paymentDueDay: 10, creditLimit: null } }] })
    mocks.creditCards = loaded({ creditCards: [{
      accountKey: 7, accountName: 'Visa', currency: 'EUR', installments: { amount: 0, count: 0 },
      openStatement: { balance: 12, charges: 12, dueDate: '2026-12-10', payments: 0, periodEnd: '2026-11-25', periodStart: '2026-10-26' },
      unpaid: null,
    }] })
    const view = await renderRoute()
    expect(mockCreditCardArgs.enabled).toBe(true)
    expect(view.getByTestId('home-credit-cards')).toBeOnTheScreen()
    expect(within(view.getByTestId('home-credit-cards')).getByText('Visa')).toBeOnTheScreen()
    await pullToRefresh()
    expect(mocks.creditCards!.refetch).toHaveBeenCalled()
  })

  it('asks every section again on pull to refresh, the top spending category included', async () => {
    await renderRoute()
    await pullToRefresh()
    for (const name of ['netWorth', 'history', 'accounts', 'budgets', 'cashflow', 'cashflowComparison', 'loans', 'latest', 'reviewSummary', 'insight', 'insights']) {
      expect(mocks[name]!.refetch).toHaveBeenCalled()
    }
  })

  describe('after a month turns while the app is in the background', () => {
    let listeners: ((state: AppStateStatus) => void)[]
    // Only Date is faked: the renderer's timers stay real.
    beforeEach(() => {
      listeners = []
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void)
        return { remove: jest.fn() } as never
      })
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] })
      jest.setSystemTime(new Date(2026, 10, 30, 21, 0))
    })
    afterEach(() => {
      jest.useRealTimers()
      jest.restoreAllMocks()
    })

    it('moves this month to the new one when the app returns to the foreground', async () => {
      await renderRoute()
      expect(mockTodayArgs.cashflow?.getMonth()).toBe(10)
      expect(mockTodayArgs.insight?.getMonth()).toBe(10)
      expect(mocks.insights!.refetch).not.toHaveBeenCalled()

      jest.setSystemTime(new Date(2026, 11, 1, 7, 30))
      await act(() => { listeners.forEach((listener) => listener('active')) })

      expect(mockTodayArgs.cashflow?.getMonth()).toBe(11)
      expect(mockTodayArgs.cashflowComparison?.getMonth()).toBe(11)
      expect(mockTodayArgs.insight?.getMonth()).toBe(11)
      // What the server answers for "now" under keys without a date is asked again.
      expect(mocks.history!.refetch).toHaveBeenCalled()
      expect(mocks.budgets!.refetch).toHaveBeenCalled()
      expect(mocks.insights!.refetch).toHaveBeenCalled()
    })

    it('moves this month to the new one on pull to refresh, and waits for the new month', async () => {
      await renderRoute()
      jest.setSystemTime(new Date(2026, 11, 1, 7, 30))
      let finishHistory!: () => void
      mocks.history!.refetch.mockReturnValue(new Promise<void>((resolve) => { finishHistory = resolve }))
      let settled = false
      let refresh!: Promise<void>
      await act(async () => { refresh = Promise.resolve(mockScreenProps!.onRefresh()).then(() => { settled = true }) })
      expect(mockTodayArgs.cashflow?.getMonth()).toBe(11)
      expect(mockTodayArgs.insight?.getMonth()).toBe(11)
      // Yesterday's windows are not fetched again: they load under their new keys.
      for (const name of ['cashflow', 'cashflowComparison', 'insight']) expect(mocks[name]!.refetch).not.toHaveBeenCalled()
      for (const name of ['netWorth', 'accounts', 'loans', 'latest', 'reviewSummary', 'budgets', 'insights']) expect(mocks[name]!.refetch).toHaveBeenCalledTimes(1)
      // The spinner holds until the new month's history (asked again on the new day) is in.
      expect(settled).toBe(false)
      await act(async () => { finishHistory(); await refresh })
      expect(settled).toBe(true)
    })
  })

  it('renders Home with the figure and the oldest balance refresh', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText(/^Net worth, €1,200\.00, EUR/)).toBeOnTheScreen()
    expect(view.getByText('Balances updated 1 day ago')).toBeOnTheScreen()
    expect(view.queryByTestId('home-bank-alert')).toBeNull()
  })

  it('draws the daily cash flow and lists what comes next, once per payment', async () => {
    const day = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
    const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    mocks.daily = loaded({
      cashflow: [{ date: `${key(day(-1))}T00:00:00.000Z`, amount: -40, income: 0, expenses: 40, savingsRate: null }],
      completeness: { currencyCode: 'EUR', isComplete: true },
      groupBy: 'day',
    })
    mocks.occurrences = loaded({ items: [
      { seriesKey: 1, name: 'Internet', date: `${key(day(5))}T00:00:00.000Z`, expectedAmount: 35, currency: 'EUR', status: 'projected' },
      { seriesKey: 2, name: 'Paid already', date: `${key(day(-2))}T00:00:00.000Z`, expectedAmount: 9, currency: 'EUR', status: 'paid' },
    ] })
    const view = await renderRoute()
    expect(view.getByTestId('home-timeline-plot').props.accessibilityLabel).toMatch(/€40 out.*€35 to pay/)
    expect(view.getByText('Internet')).toBeOnTheScreen()
    expect(view.queryByText('Paid already')).toBeNull()
  })

  it('draws nothing from a server that answers by month whatever was asked', async () => {
    mocks.daily = loaded({
      cashflow: [{ date: new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString(), amount: 900, income: 900, expenses: 0, savingsRate: 1 }],
      completeness: { currencyCode: 'EUR', isComplete: true },
    })
    mocks.occurrences = { ...loaded(undefined), error: new Error('offline') }
    const view = await renderRoute()
    expect(view.queryByTestId('home-timeline-plot')).toBeNull()
    expect(view.getByText('Some upcoming payments didn’t load.')).toBeOnTheScreen()
  })

  it('shows the review status from the summary endpoint', async () => {
    mocks.latest = loaded({ transactions: [{
      transactionKey: 1, transactionDate: '2026-11-03T10:00:00.000Z', accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
      description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: false, appuserTransactionCategories: [], recurringSeries: null,
    }] })
    mocks.reviewSummary = loaded({ count: 2, currency: 'EUR', totalAbs: 90 })
    const view = await renderRoute()
    expect(view.getByText('2 transactions to review · €90.00 in total')).toBeOnTheScreen()
  })

  it.each(['eligible', 'setup', 'no access', 'viewer', 'unknown role', 'hidden', 'no rows', 'failed sync', 'stale sync', 'pending key'])(
    'the weekly review replaces exactly one Home action only when eligible (%s)', async reason => {
      mockWeekly = true
      mockDismissed = reason !== 'setup'
      mockHideLatest = reason === 'hidden'
      mockHouseholdMembers = { members: [], multiMember: false, roleConfirmed: reason !== 'unknown role',
        viewerRole: reason === 'viewer' ? 'viewer' : 'member' }
      mockWriteAccess = reason === 'viewer' ? 'refused' : 'allowed'
      mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: reason === 'no access' ? 'read' : 'write',
        syncStatus: reason === 'failed sync' ? { staleness: 'error' } : reason === 'stale sync' ? { staleness: 'stale' } : null }] })
      mocks.latest = loaded({ transactions: [{
        transactionKey: 1, transactionDate: now.toISOString(), accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
        description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: false, appuserTransactionCategories: [], recurringSeries: null,
      }] })
      mocks.reviewSummary = loaded({ count: reason === 'no rows' ? 0 : 1, currency: 'EUR', totalAbs: 999 })
      if (reason === 'pending key') mockBankKey = { status: 'pending', pending: { expiresAt: '2027-01-01T00:00:00Z' } }
      const view = await renderRoute()
      const dismiss = view.queryByRole('button', { name: 'Not now' })
      if (reason !== 'eligible') return expect(dismiss).toBeNull()
      expect(dismiss).toBeOnTheScreen()
      expect(view.getAllByRole('button', { name: 'Review now' })).toHaveLength(1)
      expect(view.queryByText(/999/)).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: 'Review now' }))
      expect(mockPush).toHaveBeenCalledWith('/accounts/transactions?filter=unreviewed')
    },
  )

  it.each(['eligible', 'unknown role', 'read only', 'key loading', 'viewer'])(
    'the return review waits for write access and bank recovery (%s)', async reason => {
      if (reason === 'key loading') mockBankLink = { status: 'loading' }
      mockHouseholdMembers = { members: [], multiMember: false, roleConfirmed: reason !== 'unknown role',
        viewerRole: reason === 'viewer' ? 'viewer' : 'member' }
      mockWriteAccess = reason === 'viewer' ? 'refused' : 'allowed'
      mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: reason === 'read only' ? 'read' : 'write' }] })
      mockReturning = true
      mocks.latest = loaded({ transactions: [{
        transactionKey: 1, transactionDate: now.toISOString(), accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
        description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: false, appuserTransactionCategories: [], recurringSeries: null,
      }] })
      mocks.reviewSummary = loaded({ count: 1, currency: 'EUR', totalAbs: 4.5 })
      const view = await renderRoute()
      if (reason !== 'eligible') {
        expect(view.queryByRole('button', { name: 'Not now' })).toBeNull()
        if (reason === 'viewer' || reason === 'read only') expect(view.queryByRole('button', { name: 'Review now' })).toBeNull()
        return
      }
      expect(view.getByRole('button', { name: 'Not now' })).toBeOnTheScreen()
      expect(view.getAllByRole('button', { name: 'Review now' })).toHaveLength(1)
      expect(mockRatingPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ loaded: false }))
      expect(view.queryByTestId('home-setup-checklist')).toBeNull()

      await fireEvent.press(view.getByRole('button', { name: 'Not now' }))
      expect(view.getByTestId('home-setup-checklist')).toBeOnTheScreen()
      expect(view.getAllByRole('button', { name: 'Review now' })).toHaveLength(1)
      await fireEvent.press(view.getByRole('button', { name: 'Review now' }))
      expect(mockPush).toHaveBeenCalledWith('/accounts/transactions?filter=unreviewed')
    },
  )

  it('shows a bank alert that reconnects through the bank connections screen and dismisses', async () => {
    mockBankAlertBanner = {
      primary: { id: 'a1', kind: 'consent_revoked', institutionName: 'Banco X', bankId: 'BX', expiresAt: null, daysUntilExpiry: null, failingSince: null, action: 'reconnect' },
      moreCount: 0,
      ids: ['a1'],
    }
    const view = await renderRoute()
    expect(view.getByText('Banco X ended access early')).toBeOnTheScreen()
    expect(mockRatingPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ trouble: true }))
    await fireEvent.press(view.getByRole('button', { name: 'Reconnect' }))
    expect(mockPush).toHaveBeenCalledWith('/more/banking')
    await fireEvent.press(view.getByRole('button', { name: 'Dismiss' }))
    expect(mockDismissBankAlert).toHaveBeenCalled()
  })

  describe.each(['Pacific/Honolulu', 'UTC', 'Pacific/Tongatapu'])('the waiting bank key with the phone in %s', (zone) => {
    inTimeZone(zone)
    // 22 December in all three.
    const waiting = { applicationId: null, pending: { certificatePem: null, expiresAt: '2026-12-22T10:30:00.000Z' }, status: 'pending' }

    it('shows while a generated key waits for activation, and Continue opens the bank picker, which resumes the setup', async () => {
      mockBankKey = waiting
      const view = await renderRoute()
      expect(view.getByText('Your bank key is waiting for activation')).toBeOnTheScreen()
      expect(view.getByText(/The key waits until Dec 22/)).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(mockPush).toHaveBeenCalledWith('/more/banking/connect?entry=home_card')
    })

    it('leaves the first account choices accessible when the provider is disabled', async () => {
      mockProviders = []
      mockBankKey = waiting
      mocks.accounts = loaded({ accounts: [] })
      mocks.netWorth = loaded({ ...netWorthData, totalNetWorth: 0, rows: [] })
      const view = await renderRoute()
      expect(view.queryByTestId('home-bank-key-waiting')).toBeNull()
      expect(view.getByTestId('home-no-accounts')).toBeOnTheScreen()
    })

    it('is not there for a household viewer, who cannot add a key', async () => {
      const { householdMembersModel } = jest.requireActual<typeof import('@/features/household/member-attribution')>('@/features/household/member-attribution')
      mockHouseholdMembers = householdMembersModel({
        members: [
          { appuserKey: 11, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' },
          { appuserKey: 12, emailAddress: 'bruno@example.test', firstName: 'Bruno', role: 'viewer' },
        ],
        maxMembers: 6,
        pendingInvites: [],
        viewerAppuserKey: 12,
      })
      mockWriteAccess = 'refused'
      mockBankKey = waiting
      const view = await renderRoute()
      expect(view.queryByTestId('home-setup-checklist')).toBeNull()
      expect(view.queryByTestId('home-bank-key-waiting')).toBeNull()
    })

    it("is not there where the server's shared key covers the household", async () => {
      mockBankKey = waiting
      mockBankLink = { source: 'instance', status: 'ready' }
      const view = await renderRoute()
      expect(view.queryByTestId('home-bank-key-waiting')).toBeNull()
    })

    it.each([
      ['no key', null],
      ['an active key, even with a replacement waiting', { ...waiting, applicationId: 'app', status: 'active' }],
      ['an active key', { applicationId: 'app', pending: null, status: 'active' }],
      ['the key still loading', undefined],
    ])('is not there with %s', async (_name, key) => {
      mockBankKey = key
      const view = await renderRoute()
      expect(view.queryByTestId('home-bank-key-waiting')).toBeNull()
    })
  })

  it('opens the net worth trend', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'View net worth trend' }))
    expect(mockPush).toHaveBeenCalledWith('/net-worth/history')
  })

  it('maps each budget’s current month into a row, and links to that month', async () => {
    mocks.budgets = loaded({ budgets: [budget(7, 'Household')] })
    mockMonths = [loaded({
      budget: budget(7, 'Household', [{
        category_amount: 550, category_bg_color: null, category_budgeted_amount: 0, category_icon: null, category_is_system_category: false,
        category_key: 11, category_text_color: null, parent_category_name: 'FOOD', category_recurrency: null, child_category_name: null,
        category_adjustment: 0, category_rolled_over: 0, category_available: 0, category_rollover_enabled: false, category_rollover_incomplete: false,
      }, {
        category_amount: 550, category_bg_color: null, category_budgeted_amount: 500, category_icon: null, category_is_system_category: false,
        category_key: 12, category_text_color: null, parent_category_name: 'FOOD', category_recurrency: 'MONTHLY', child_category_name: 'GROCERIES',
        category_adjustment: 0, category_rolled_over: 0, category_available: 500, category_rollover_enabled: false, category_rollover_incomplete: false,
      }]),
      hasNextMonth: false,
      hasPreviousMonth: true,
    })]
    const view = await renderRoute()
    expect(view.getByText('over the plan')).toBeOnTheScreen()
    expect(view.getByText('1 category over plan')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('link', { name: 'Household' }))
    expect(mockPush).toHaveBeenCalledWith(`/budgets/7/${now.getFullYear()}/${now.getMonth() + 1}`)
  })

  it('continues the intro choice on an empty Home while its preference upload is pending', async () => {
    mockIntroGoals = ['budget']
    mocks.accounts = loaded({ accounts: [] })
    mocks.netWorth = loaded({ ...netWorthData, totalNetWorth: 0, rows: [] })
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Set a monthly budget' }))
    expect(mockPush).toHaveBeenCalledWith('/budgets/create')
    expect(view.queryByTestId('home-setup-checklist')).toBeNull()
  })

  it('gives saved goals priority and offers the existing portfolio once created', async () => {
    mockIntroGoals = ['budget']
    mockGoals = ['investments_net_worth']
    mocks.accounts = loaded({ accounts: [] })
    mocks.netWorth = loaded({ ...netWorthData, totalNetWorth: 0, rows: [] })
    const start = await renderRoute()
    await fireEvent.press(start.getByRole('button', { name: 'Add a portfolio' }))
    expect(mockPush).toHaveBeenCalledWith('/portfolio/create')
    await start.unmount()
    mocks.portfolios = loaded({ portfolios: [{ portfolioKey: 3, name: 'Investments', balance: 0 }] })
    const saved = await renderRoute()
    await fireEvent.press(saved.getByRole('button', { name: 'Add transaction' }))
    expect(mockPush).toHaveBeenLastCalledWith('/portfolio/3/transaction-create')
    expect(saved.queryByTestId('home-no-accounts')).toBeNull()
  })

  it('offers the first report after hiding the checklist with no signup goal', async () => {
    mockPreview = true
    mockDismissed = true
    const view = await renderRoute()
    expect(view.getByText('First answer preview')).toBeOnTheScreen()
    expect(view.queryByTestId('home-setup-checklist')).toBeNull()
  })

  it('keeps the checklist beside the spending card for another goal, without repeating its steps', async () => {
    mockPreview = true
    mockGoals = ['budget']
    const view = await renderRoute()
    expect(view.getByText('First answer preview')).toBeOnTheScreen()
    expect(view.getByText('0 of 2 steps complete')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Show onboarding steps' }))
    expect(view.getByRole('link', { name: 'Track your investments, Incomplete' })).toBeOnTheScreen()
    expect(view.queryByRole('link', { name: /Add your transactions|Connect or add your accounts/ })).toBeNull()
  })

  it('keeps the whole checklist after Done or with the Home switch off', async () => {
    mockPreview = true
    mockGoals = ['budget']
    mockSpendingCard = false
    const view = await renderRoute()
    expect(view.queryByText('First answer preview')).toBeNull()
    expect(view.getByText('1 of 4 steps complete')).toBeOnTheScreen()
  })

  it.each(['empty inbox', 'payments waiting', 'stale sync', 'hidden'])(
    'keeps the spending preview independent from the transaction inbox (%s)', async reason => {
      mockWeekly = mockPreview = true
      mockGoals = ['spending']
      mockHideLatest = reason === 'hidden'
      mockHouseholdMembers = { members: [], multiMember: false, roleConfirmed: true, viewerRole: 'member' }
      mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'write',
        syncStatus: reason === 'stale sync' ? { staleness: 'stale' } : null }] })
      mocks.reviewSummary = loaded({ count: reason === 'empty inbox' ? 0 : 2, currency: 'EUR', totalAbs: 90 })
      const view = await renderRoute()
      expect(!!view.queryByText('Weekly spending preview')).toBe(reason === 'empty inbox' || reason === 'payments waiting')
      expect(view.queryByRole('button', { name: 'Not now' })).toBeNull()
      expect(view.queryByText('First answer preview')).toBeNull()
    },
  )

  it('keeps the weekly summary while a refresh runs or finds no server', async () => {
    mockWeekly = mockPreview = true
    mockGoals = ['spending']
    const member = { members: [], multiMember: false, roleConfirmed: true, viewerRole: 'member' }
    mockHouseholdMembers = member
    mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'write', syncStatus: null }] })
    const i18n = await initMobileI18n('en')
    const page = () => <I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>
    const view = await render(page())
    expect(view.getByText('Weekly spending preview')).toBeOnTheScreen()
    const known = mocks.accounts
    mocks.accounts = Object.assign({}, known, { isFetching: true })
    await view.rerender(page())
    expect(view.getByText('Weekly spending preview')).toBeOnTheScreen()
    mocks.accounts = { ...known!, isSuccess: false, isRefreshFailure: true }
    mockHouseholdMembers = { ...member, roleConfirmed: false }
    await view.rerender(page())
    expect(view.getByText('Weekly spending preview')).toBeOnTheScreen()
    mockWriteAccess = 'checking'
    await view.rerender(page())
    expect(view.queryByText('Weekly spending preview')).toBeNull()
    mockHouseholdMembers = { ...member, viewerRole: 'viewer' }
    mockWriteAccess = 'refused'
    await view.rerender(page())
    expect(view.queryByText('Weekly spending preview')).toBeNull()
  })

  it.each<[string, () => void]>([
    ['accounts to view only', () => { mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'read', syncStatus: null }] }) }],
    ['a bank account that is behind', () => { mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'write', syncStatus: { staleness: 'stale' } }] }) }],
    ['setup left unfinished', () => { mockOnboardingCompleted = false }],
  ])('shows no weekly summary while a refresh runs or fails with %s', async (_case, arrange) => {
    mockWeekly = mockPreview = true
    mockGoals = ['spending']
    const member = { members: [], multiMember: false, roleConfirmed: true, viewerRole: 'member' }
    mockHouseholdMembers = member
    mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'write', syncStatus: null }] })
    arrange()
    const i18n = await initMobileI18n('en')
    const page = () => <I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>
    const view = await render(page())
    expect(view.queryByText('Weekly spending preview')).toBeNull()
    const known = mocks.accounts
    for (const change of [{ isFetching: true }, { isSuccess: false, isRefreshFailure: true }]) {
      mocks.accounts = Object.assign({}, known, change)
      await view.rerender(page())
      expect(view.queryByText('Weekly spending preview')).toBeNull()
    }
  })

  it('takes the weekly summary away as soon as a read says it does not belong, others still running', async () => {
    mockWeekly = mockPreview = true
    mockGoals = ['spending']
    mockHouseholdMembers = { members: [], multiMember: false, roleConfirmed: true, viewerRole: 'member' }
    mocks.accounts = loaded({ accounts: [{ accountKey: 1, myAccess: 'write', syncStatus: null }] })
    const i18n = await initMobileI18n('en')
    const page = () => <I18nextProvider i18n={i18n}><NetWorthRoute /></I18nextProvider>
    const view = await render(page())
    expect(view.getByText('Weekly spending preview')).toBeOnTheScreen()
    mocks.accounts = Object.assign({}, loaded({ accounts: [{ accountKey: 1, myAccess: 'read', syncStatus: null }] }), { isFetching: true })
    await view.rerender(page())
    expect(view.queryByText('Weekly spending preview')).toBeNull()
  })

  it('shows the setup checklist from accounts, real transactions, budgets and portfolios', async () => {
    const view = await renderRoute()
    // An account exists; nothing else does yet.
    expect(view.getByText('1 of 4 steps complete')).toBeOnTheScreen()
  })

  it('asks for transactions until a real one exists, a manual account’s opening balance not counting', async () => {
    const row = (transactionKey: number) => ({
      transactionKey, transactionDate: '2026-11-03T10:00:00.000Z', accountKey: { accountKey: 1, accountName: 'Checking', currencyKey: { code: 'EUR' } },
      description: 'Coffee shop', appuserSettlementAmount: -4.5, appuserCurrencyKey: { code: 'EUR' }, reviewed: false, appuserTransactionCategories: [], recurringSeries: null,
    })
    mocks.latest = loaded({ transactions: [row(-1)] })
    const opening = await renderRoute()
    expect(opening.getByText('1 of 4 steps complete')).toBeOnTheScreen()
    await fireEvent.press(opening.getByRole('button', { name: 'Show onboarding steps' }))
    expect(opening.getByRole('link', { name: 'Add your transactions, Incomplete' })).toBeOnTheScreen()
    opening.unmount()

    // Done once one exists, whether or not it has been reviewed.
    mockGoals = ['financial_freedom']
    mocks.latest = loaded({ transactions: [row(-1), row(5)] })
    mocks.reviewSummary = loaded({ count: 1, currency: 'EUR', totalAbs: 4.5 })
    const real = await renderRoute()
    expect(real.getByText('2 of 5 steps complete')).toBeOnTheScreen()
    await fireEvent.press(real.getByRole('link', { name: /Create your first goal/ }))
    expect(mockPush).toHaveBeenCalledWith('/goals/create')
  })

  it('hides the setup checklist once dismissed', async () => {
    mockDismissed = true
    const view = await renderRoute()
    expect(view.queryByText('Finish setting up your dashboard')).toBeNull()
  })

  it('keeps the rest of Home when one section fails', async () => {
    mocks.loans = { ...idle(), error: new Error('boom') }
    const view = await renderRoute()
    expect(view.getByText('Error loading data')).toBeOnTheScreen()
    expect(view.getByLabelText(/^Net worth, €1,200\.00, EUR/)).toBeOnTheScreen()
  })

  it('shows the top spending category when one is returned', async () => {
    mocks.insight = loaded({ categorySpending: [{ categoryKey: 1, name: 'Groceries', amount: 420, currency: 'EUR', numTransactions: 12, isSystemCategory: false, childCategories: [] }] })
    const view = await renderRoute()
    expect(view.getByText('Groceries — €420.00 this month')).toBeOnTheScreen()
  })

  describe('"Is this the same money?"', () => {
    const brokerage = { accountKey: 21, accountName: 'Brokerage cash', accountType: 'INVESTMENT', source: 'manual', refreshedAt: null }
    const checking = { accountKey: 22, accountName: 'Checking', accountType: 'CHECKING', source: 'open_banking', refreshedAt: null }
    const suggested = () => {
      mocks.netWorth = loaded({ ...netWorthData, suggestPortfolioLink: true })
      mocks.accounts = loaded({ accounts: [checking, brokerage] })
      mocks.portfolios = loaded({ portfolios: [
        { portfolioKey: 7, name: 'Long term', accountLink: null },
        { portfolioKey: 8, name: 'Already linked', accountLink: { accountKey: 22, accountName: 'Checking', mode: 'cash_only' } },
      ] })
    }

    it('shows on the balance sheet when the API suggests it', async () => {
      suggested()
      const view = await renderRoute()
      const nudge = within(view.getByTestId('home-portfolio-link-suggestion'))
      expect(nudge.getByText('Is this the same money?')).toBeOnTheScreen()
      expect(within(view.getByTestId('home-balance-sheet')).getByTestId('home-portfolio-link-suggestion')).toBeOnTheScreen()
    })

    it.each([
      // The API answers false for a pair either member linked and for an account only the other member can see.
      ['the API does not suggest it', () => { mocks.netWorth = loaded({ ...netWorthData, suggestPortfolioLink: false }) }],
      ['an older API sends no answer', () => { mocks.netWorth = loaded(netWorthData) }],
      ['it was dismissed on this device', () => { mockLinkDismissal = { dismissed: true, loaded: true } }],
      ['the dismissal has not been read yet', () => { mockLinkDismissal = { dismissed: false, loaded: false } }],
    ])('stays hidden when %s', async (_label, arrange) => {
      suggested()
      arrange()
      const view = await renderRoute()
      expect(view.queryByText('Is this the same money?')).toBeNull()
    })

    it('dismisses on this device', async () => {
      suggested()
      const view = await renderRoute()
      await fireEvent.press(within(view.getByTestId('home-portfolio-link-suggestion')).getByRole('button', { name: 'Dismiss' }))
      expect(mockDismissLink).toHaveBeenCalledTimes(1)
    })

    it('links an unlinked portfolio to the account that holds it', async () => {
      suggested()
      mockLinkMutate.mockResolvedValue({ portfolio: { portfolioKey: 7 } })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Link a portfolio' }))
      const sheet = within(view.getByTestId('home-portfolio-link-sheet'))
      expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled()

      await fireEvent.press(sheet.getByRole('button', { name: /^Portfolio,/ }))
      // Only the portfolio with no link is offered.
      expect(view.queryByRole('radio', { name: 'Already linked' })).toBeNull()
      await fireEvent.press(view.getByRole('radio', { name: 'Long term' }))

      await fireEvent.press(sheet.getByRole('button', { name: /^Account that holds this portfolio,/ }))
      const options = view.getAllByRole('radio').map((option) => option.props.accessibilityLabel)
      // The investment account leads the list.
      expect(options).toEqual(['Not linked', 'Brokerage cash', 'Checking'])
      await fireEvent.press(view.getByRole('radio', { name: 'Brokerage cash' }))
      // A manual account starts on "Yes, it includes them".
      expect(sheet.getByRole('button', { name: "Does this account's balance include your investments?, Yes, it includes them" })).toBeOnTheScreen()

      await fireEvent.press(sheet.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(mockLinkMutate).toHaveBeenCalledWith({ portfolioId: 7, accountLink: { accountId: 21, mode: 'includes_holdings' } }))
      await waitFor(() => expect(view.queryByTestId('home-portfolio-link-sheet')).toBeNull())
    })

    it('names the member who holds the link, and nothing about their account', async () => {
      suggested()
      mockLinkMutate.mockRejectedValue(new ApiError('portfolio-link-held', 403, { linkedBy: 'Ana' }))
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Link a portfolio' }))
      const sheet = within(view.getByTestId('home-portfolio-link-sheet'))
      await fireEvent.press(sheet.getByRole('button', { name: /^Portfolio,/ }))
      await fireEvent.press(view.getByRole('radio', { name: 'Long term' }))
      await fireEvent.press(sheet.getByRole('button', { name: /^Account that holds this portfolio,/ }))
      await fireEvent.press(view.getByRole('radio', { name: 'Checking' }))
      await fireEvent.press(sheet.getByRole('button', { name: 'Save' }))
      expect(await sheet.findByText('Already linked by Ana')).toBeOnTheScreen()
      expect(view.getByTestId('home-portfolio-link-sheet')).toBeOnTheScreen()
    })

    it('says a demo cannot link', async () => {
      suggested()
      mockLinkMutate.mockRejectedValue(new ApiError('demo-forbidden', 403))
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Link a portfolio' }))
      const sheet = within(view.getByTestId('home-portfolio-link-sheet'))
      await fireEvent.press(sheet.getByRole('button', { name: /^Portfolio,/ }))
      await fireEvent.press(view.getByRole('radio', { name: 'Long term' }))
      await fireEvent.press(sheet.getByRole('button', { name: /^Account that holds this portfolio,/ }))
      await fireEvent.press(view.getByRole('radio', { name: 'Brokerage cash' }))
      await fireEvent.press(sheet.getByRole('button', { name: 'Save' }))
      expect(await sheet.findByText('Linking is unavailable in demo mode')).toBeOnTheScreen()
    })
  })
})
