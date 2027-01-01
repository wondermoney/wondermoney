import { act, fireEvent, render } from '@testing-library/react-native'

import { AccountDetailRoute } from './account-detail-route'
import { AccountsRoute } from './accounts-route'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn()
let mockParams: { accountId?: string | string[] } = {}
const mockUseAccounts = jest.fn()
const mockUseAccount = jest.fn()
const mockForecast = jest.fn()
const mockUseInsights = jest.fn()
const mockUseAccountMetrics = jest.fn()
const mockUseRecentTransactions = jest.fn()
let mockReadOnly = false
let mockFileStorage = true
let mockProviders: string[] | undefined
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
jest.mock('@/features/preferences/use-ai-hidden', () => ({ useAiHiddenPreference: () => false }))
const mockUseTransactions = jest.fn()
const mockUseBalanceSeries = jest.fn()
let mockAccountsState: unknown
let mockRefreshAccounts: () => Promise<void>

jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: mockCanGoBack }),
  useLocalSearchParams: () => mockParams,
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ signOut: jest.fn() }),
}))
jest.mock('./use-accounts', () => ({ useAccounts: () => mockUseAccounts() }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: (select: (features: { bankSync: boolean; fileStorage: boolean; bankSyncProviders?: string[] }) => boolean) => select({ bankSync: true, fileStorage: mockFileStorage, bankSyncProviders: mockProviders }) }))
const mockRefetchRole = jest.fn()
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ ...jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS, refetch: mockRefetchRole }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockReadOnly ? 'refused' : 'allowed', demo: false, refetch: mockRefetchRole }) }))
jest.mock('./use-reorder-accounts', () => ({ useReorderAccounts: () => ({ mutateAsync: jest.fn() }) }))
jest.mock('./use-account', () => ({ useAccount: (id: number | null) => mockUseAccount(id) }))
const mockHoldsPortfolio = jest.fn((_id: number | null, _enabled: boolean): boolean | null => false)
jest.mock('./use-account-holds-portfolio', () => ({ useAccountHoldsPortfolio: (id: number | null, enabled: boolean) => mockHoldsPortfolio(id, enabled) }))
jest.mock('./use-account-recalculation', () => ({ useAccountRecalculation: () => ({ state: { phase: 'idle' }, start: jest.fn(), reset: jest.fn() }) }))
jest.mock('./use-account-forecast', () => ({ useAccountForecast: () => mockForecast() }))
jest.mock('./use-credit-card-statements', () => ({ useCreditCardStatements: () => ({ data: undefined, error: null, isAccessTransition: false, isLoading: false, refetch: jest.fn() }) }))
jest.mock('@/features/account-insights/use-account-insights', () => ({ useAccountInsights: () => mockUseInsights() }))
jest.mock('@/features/account-insights/use-account-metrics', () => ({ useAccountMetrics: (...args: unknown[]) => mockUseAccountMetrics(...args) }))
jest.mock('@/features/transactions/use-recent-transactions', () => ({ useRecentTransactions: (...args: unknown[]) => mockUseRecentTransactions(...args) }))
const installmentQuery = (data: unknown) => () => ({ data, error: null, isAccessTransition: false, isLoading: false, refetch: jest.fn() })
jest.mock('@/features/installments/use-installment-plans', () => ({
  useInstallmentPlans: installmentQuery({ installmentPlans: [] }),
  useInstallmentCommitments: installmentQuery({ commitments: [{ accountKey: 42, accountName: 'Card', currency: 'EUR', remainingAmount: 90, remainingCount: 9, activePlanCount: 1, nextInstallment: null }] }),
  useInstallmentSuggestions: installmentQuery({ suggestions: [] }),
}))
jest.mock('@/features/transactions/use-transactions', () => ({ useTransactions: (...args: unknown[]) => mockUseTransactions(...args) }))
jest.mock('@/features/account-insights/use-balance-series', () => ({
  useAccountsBalanceSeries: (...args: unknown[]) => mockUseBalanceSeries(...args),
  useAccountBalanceSeries: (...args: unknown[]) => mockUseBalanceSeries(...args),
}))
jest.mock('./accounts-screen', () => ({
  AccountsScreen: ({ onRefresh, state, onSelectAccount, onCreateAccount, onViewTransactions, onConnectBank, onCreateTransaction, onEditAccount, onImportTransactions }: { state: unknown; onRefresh: () => Promise<void>; onSelectAccount: (id: number) => void; onCreateAccount: () => void; onViewTransactions: () => void; onConnectBank: () => void; onCreateTransaction: () => void; onEditAccount: (id: number) => void; onImportTransactions?: () => void }) => {
    mockAccountsState = state
    mockRefreshAccounts = onRefresh
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    const item = (label: string, onPress: () => void) => <Native.Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}><Native.Text>{label}</Native.Text></Native.Pressable>
    return <>{[item('Account row', () => onSelectAccount(42)), item('Create', onCreateAccount), item('Transactions', onViewTransactions), item('Connect', onConnectBank), item('Add transaction', onCreateTransaction), item('Edit', () => onEditAccount(42)), ...(onImportTransactions ? [item('Import', onImportTransactions)] : [])]}</>
  },
}))
jest.mock('./account-detail-screen', () => ({
  AccountDetailScreen: ({ state, onBack, onViewTransactions, onOpenInstallmentPlan, onAcceptInstallmentSuggestion, onImportTransactions, onConnectBank, onReviewBankConnection, onOpenExpectedEntry, holdsPortfolio }: { onOpenExpectedEntry?: (entry: object) => void; state: { status: string; data?: { balanceStale?: boolean; forecast?: { stale?: boolean; shortfall?: { point: { balance: number } } }; installmentPlans?: { commitment: { status: string; data?: { remainingAmount: number } | null } } } }; onBack: () => void; onViewTransactions: () => void; onOpenInstallmentPlan?: (planId: number) => void; onAcceptInstallmentSuggestion?: (key: string) => void; onImportTransactions?: () => void; onConnectBank?: () => void; onReviewBankConnection?: () => void; holdsPortfolio?: boolean }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    const commitment = state.data?.installmentPlans?.commitment
    return <><Native.Text>{state.status}</Native.Text>
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Open entry" onPress={() => onOpenExpectedEntry?.({ amount: -20, transactionDate: '2026-12-28T12:00:00.000Z', transactionKey: 90 })}><Native.Text>Open entry</Native.Text></Native.Pressable>
      {state.data?.forecast?.shortfall ? <Native.Text>{`shortfall ${state.data.forecast.shortfall.point.balance}`}</Native.Text> : null}
      {state.data?.balanceStale ? <Native.Text>stale balance</Native.Text> : null}
      {state.data?.forecast?.stale ? <Native.Text>stale forecast</Native.Text> : null}
      {commitment ? <Native.Text>{`commitment ${commitment.status} ${commitment.data?.remainingAmount ?? 'none'}`}</Native.Text> : null}
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Open plan" onPress={() => onOpenInstallmentPlan?.(5)}><Native.Text>Open plan</Native.Text></Native.Pressable>
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Accept suggestion" onPress={() => onAcceptInstallmentSuggestion?.('s-1')}><Native.Text>Accept suggestion</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack}><Native.Text>Back</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Account transactions" onPress={onViewTransactions}><Native.Text>Account transactions</Native.Text></Native.Pressable>
      {onImportTransactions ? <Native.Pressable accessibilityRole="button" accessibilityLabel="Import" onPress={onImportTransactions}><Native.Text>Import</Native.Text></Native.Pressable> : null}
      <Native.Text>{holdsPortfolio ? 'holds portfolio' : 'holds no portfolio'}</Native.Text>
      {onReviewBankConnection ? <Native.Pressable accessibilityRole="button" onPress={onReviewBankConnection}><Native.Text>Review</Native.Text></Native.Pressable> : null}
      {onConnectBank ? <Native.Pressable accessibilityRole="button" accessibilityLabel="Connect instead" onPress={onConnectBank}><Native.Text>Connect instead</Native.Text></Native.Pressable> : null}</>
  },
}))

describe('accounts route adapters', () => {
  beforeEach(() => {
    mockPush.mockReset()
    mockReplace.mockReset()
    mockBack.mockReset()
    mockCanGoBack.mockReset()
    mockCanGoBack.mockReturnValue(false)
    mockUseAccounts.mockReset()
    mockUseAccount.mockReset()
    mockForecast.mockReturnValue({ data: undefined, isAccessTransition: false, isLoading: false, refetch: jest.fn() })
    const resource = (data: unknown) => ({ data, isAccessTransition: false, isLoading: false, isRefreshFailure: false, isRefreshing: false, error: null, refetch: jest.fn() })
    mockUseInsights.mockReturnValue({ metrics: resource({ metrics: [] }), cashflow: resource({ cashflow: [] }), categories: resource({ categorySpending: [] }) })
    mockUseAccountMetrics.mockReturnValue({ ...resource({ metrics: [] }), isInvalidId: false })
    mockUseRecentTransactions.mockReturnValue({ ...resource({ transactions: [] }), isInvalidId: false })
    mockHoldsPortfolio.mockReset()
    mockHoldsPortfolio.mockReturnValue(false)
    mockParams = {}
    mockFileStorage = true
    mockReadOnly = false
    mockProviders = undefined
    mockUseTransactions.mockReset()
    mockUseTransactions.mockReturnValue(resource({ transactions: [] }))
    mockUseBalanceSeries.mockReset()
    mockUseBalanceSeries.mockReturnValue(resource({ currencyCode: 'EUR', points: [], completeness: { currencyCode: 'EUR', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] } }))
    mockAccountsState = undefined
  })

  // Issue #1429: the line comes from the API in one request, with the accounts it left out.
  it('shows the notice of an old list while its refresh waits for a connection', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: false, data: { accounts: [] }, isRefreshFailure: false, isRefreshWaiting: true, isRefreshing: false, refetch: jest.fn(), error: null })
    await render(<AccountsRoute />)
    expect(mockAccountsState).toMatchObject({ status: 'refresh-error' })
  })

  it('charts the API\'s balance line for the period, and passes on the accounts it left out', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: false, data: { accounts: [] }, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn(), error: null })
    const completeness = { currencyCode: 'EUR', isComplete: false, unconvertedAccounts: 1, unconvertedCurrencies: ['USD'] }
    mockUseBalanceSeries.mockReturnValue({ data: { currencyCode: 'EUR', points: [{ date: '2026-12-13', balance: 11_200, dailyAmount: 0 }, { date: '2026-12-14', balance: 11_149, dailyAmount: 51 }], completeness }, isAccessTransition: false, isLoading: false, isRefreshFailure: false, isRefreshing: false, error: null, refetch: jest.fn() })
    await render(<AccountsRoute />)

    expect(mockUseBalanceSeries).toHaveBeenCalledWith(expect.objectContaining({ fromDate: expect.any(String), toDate: expect.any(String) }))
    const insights = (mockAccountsState as { data: { insights: { balance: { status: string; data: readonly { balance: number }[] }; balanceCompleteness: unknown } } }).data.insights
    expect(insights.balance.status).toBe('loaded')
    expect(insights.balance.data.map((point) => point.balance)).toEqual([11_200, 11_149])
    expect(insights.balanceCompleteness).toEqual(completeness)
  })

  it('loads account insights through the new day when refreshed after midnight', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] })
    try {
      jest.setSystemTime(new Date(2026, 11, 31, 23, 55))
      mockUseAccounts.mockReturnValue({ isLoading: false, data: { accounts: [] }, refetch: jest.fn() })
      const view = await render(<AccountsRoute />)
      expect(mockUseBalanceSeries).toHaveBeenLastCalledWith({
        fromDate: new Date(2026, 0, 1).toISOString(),
        toDate: new Date(2026, 11, 31, 23, 59, 59, 999).toISOString(),
      })

      jest.setSystemTime(new Date(2027, 0, 1, 0, 5))
      mockRefetchRole.mockClear()
      await act(async () => { await mockRefreshAccounts() })
      // Without the role there is no "Add account", so a refresh reads it too.
      expect(mockRefetchRole).toHaveBeenCalledTimes(1)

      const latest = {
        fromDate: new Date(2027, 0, 1).toISOString(),
        toDate: new Date(2027, 0, 1, 23, 59, 59, 999).toISOString(),
      }
      expect(mockUseBalanceSeries).toHaveBeenLastCalledWith(latest)
      expect(mockUseTransactions).toHaveBeenLastCalledWith(latest)
      await view.unmount()
    } finally {
      jest.useRealTimers()
    }
  })

  it('passes the API viewer-currency total balance and completeness to the accounts screen', async () => {
    const completeness = { currencyCode: 'USD', isComplete: true, unconvertedAccounts: 0, unconvertedCurrencies: [] }
    mockUseAccounts.mockReturnValue({
      isAccessTransition: false,
      isLoading: false,
      data: { accounts: [], currencyCode: 'USD', totalBalance: 1750, completeness },
      isRefreshFailure: false,
      isRefreshing: false,
      refetch: jest.fn(),
      error: null,
    })
    await render(<AccountsRoute />)

    const data = (mockAccountsState as { data: { currencyCode?: string; totalBalance?: number | null; completeness?: unknown } }).data
    expect(data.currencyCode).toBe('USD')
    expect(data.totalBalance).toBe(1750)
    expect(data.completeness).toEqual(completeness)
  })

  it('labels the cash-flow months with the currency the cash-flow response names, not the first account\'s', async () => {
    const resource = (data: unknown) => ({ data, isAccessTransition: false, isLoading: false, isRefreshFailure: false, isRefreshing: false, error: null, refetch: jest.fn() })
    mockUseInsights.mockReturnValue({
      metrics: resource({ metrics: [] }),
      cashflow: resource({ cashflow: [{ amount: 120, date: '2026-11-01T00:00:00.000Z' }], completeness: { currencyCode: 'USD' } }),
      categories: resource({ categorySpending: [] }),
    })
    const partnerFirst = { accountFinancialInstitutionKey: null, accountKey: 1, accountName: 'Partner', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: false, isPrivate: false, refreshedAt: null, source: 'manual' }
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: false, data: { accounts: [partnerFirst] }, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn(), error: null })
    await render(<AccountsRoute />)

    const cashflow = (mockAccountsState as { data: { insights: { cashflow: { status: string; data: { currency: string | null } } } } }).data.insights.cashflow
    expect(cashflow.data.currency).toBe('USD')
  })

  it('leaves cash-flow months from a response that names no currency unlabelled', async () => {
    const resource = (data: unknown) => ({ data, isAccessTransition: false, isLoading: false, isRefreshFailure: false, isRefreshing: false, error: null, refetch: jest.fn() })
    mockUseInsights.mockReturnValue({ metrics: resource({ metrics: [] }), cashflow: resource({ cashflow: [{ amount: 120, date: '2026-11-01T00:00:00.000Z' }] }), categories: resource({ categorySpending: [] }) })
    const partnerFirst = { accountFinancialInstitutionKey: null, accountKey: 1, accountName: 'Partner', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: false, isPrivate: false, refreshedAt: null, source: 'manual' }
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: false, data: { accounts: [partnerFirst] }, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn(), error: null })
    await render(<AccountsRoute />)

    const cashflow = (mockAccountsState as { data: { insights: { cashflow: { data: { currency: string | null } } } } }).data.insights.cashflow
    expect(cashflow.data.currency).toBeNull()
  })

  it('pushes numeric account 42 from the list presentation', async () => {
    mockUseAccounts.mockReturnValue({
      isAccessTransition: false,
      isLoading: false,
      data: { accounts: [] },
      isRefreshFailure: false,
      isRefreshing: false,
      refetch: jest.fn(),
      error: null,
    })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Account row' }))
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/accounts/[accountId]',
      params: { accountId: '42' },
    })
  })

  it('passes an invalid parameter as null for a local error with no valid request id', async () => {
    mockParams = { accountId: 'invalid' }
    mockUseAccount.mockReturnValue({ isInvalidId: true, refetch: jest.fn() })
    const view = await render(<AccountDetailRoute />)
    expect(mockUseAccount).toHaveBeenCalledWith(null)
    expect(view.getByText('invalid-id')).toBeOnTheScreen()
  })

  it('opens aggregate transactions from Accounts without a tab', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Transactions' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/transactions')
  })

  it('opens guarded manual account creation from Accounts', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Create' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/create')
  })

  it('opens nested transactions from account detail', async () => {
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({ isInvalidId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Account transactions' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/transactions', params: { accountId: '42' } })
  })

  it('opens bank connection, transaction creation and account editing from Accounts', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Connect' }))
    expect(mockPush).toHaveBeenCalledWith('/more/banking/connect?entry=add_account')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/transactions/create')
    await fireEvent.press(view.getByRole('button', { name: 'Edit' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/edit', params: { accountId: '42' } })
  })

  it('creates the first account before opening an empty household statement import', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: false, data: { accounts: [] }, refetch: jest.fn() })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Import' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/create?then=import')
  })

  it('opens the statement import from Accounts, and offers none on a server without file storage', async () => {
    mockUseAccounts.mockReturnValue({ isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Import' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/transactions/import')
    await view.unmount()

    mockFileStorage = false
    const without = await render(<AccountsRoute />)
    expect(without.queryByRole('button', { name: 'Import' })).not.toBeOnTheScreen()
  })

  it('opens the statement import on a manual account, and offers none on a server without file storage', async () => {
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({
      isInvalidId: false, isAccessTransition: false, isLoading: false, isRefreshFailure: false, refetch: jest.fn(),
      data: { account: { accountFinancialInstitutionKey: null, accountKey: 42, accountName: 'Cash', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' } },
    })
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Import' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/transactions/import', params: { accountId: '42' } })
    await view.unmount()

    mockFileStorage = false
    const without = await render(<AccountDetailRoute />)
    expect(without.queryByRole('button', { name: 'Import' })).not.toBeOnTheScreen()
  })

  it('keeps forecast review read-only on a role change and drops it on a failed refresh or lost access', async () => {
    mockParams = { accountId: '42' }
    mockProviders = []
    const account = {
      accountKey: 42, accountType: 'CASH', closed: false, source: 'manual', balance: 0,
      accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, currencyKey: { code: 'EUR' },
    }
    const now = Date.now()
    const points = Array.from({ length: 30 }, (_, i) => ({ date: new Date(now + i * 86400000).toISOString().slice(0, 10), balance: -4 }))
    const from = points[0].date
    const series = {
      accountKey: 42, complete: true, currency: 'EUR', openingBalance: 0, points, lowPoint: points[0],
      projected: [{ name: 'Water', date: from, amount: 4, accountKey: 42, currency: 'EUR', seriesKey: 1 }],
    }
    const data = { from, days: 30, accounts: [series] }
    mockForecast.mockReturnValue({ data })
    mockUseAccount.mockReturnValue({ data: { account: { ...account, myAccess: 'owner' } } })
    const view = await render(<AccountDetailRoute />)
    expect(view.getByText('shortfall -4')).toBeOnTheScreen()
    mockReadOnly = true
    mockUseAccount.mockReturnValue({ data: { account: { ...account, myAccess: 'read' } } })
    await view.rerender(<AccountDetailRoute />)
    expect(view.getByText('shortfall -4')).toBeOnTheScreen()
    expect(view.queryByText('stale forecast')).toBeNull()
    mockForecast.mockReturnValue({ data, isError: true, isRefreshFailure: true })
    await view.rerender(<AccountDetailRoute />)
    expect(view.queryByText('shortfall -4')).toBeNull()
    expect(view.getByText('stale forecast')).toBeOnTheScreen()
    expect(view.queryByText('stale balance')).toBeNull()
    const line = mockUseBalanceSeries()
    mockUseBalanceSeries.mockReturnValue({ ...line, isRefreshFailure: true })
    await view.rerender(<AccountDetailRoute />)
    expect(view.getByText('stale balance')).toBeOnTheScreen()
    mockUseBalanceSeries.mockReturnValue(line)
    mockForecast.mockReturnValue({ data })
    mockUseAccount.mockReturnValue({ isNotFound: true })
    await view.rerender(<AccountDetailRoute />)
    expect(view.queryByText('shortfall -4')).toBeNull()
  })

  it('only opens the connection list for an eligible account and drops the action after a refresh', async () => {
    mockParams = { accountId: '42' }
    mockProviders = ['enable_banking']
    const account = { accountKey: 42, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, currencyKey: { code: 'EUR' }, source: 'open_banking', bankUnavailableSince: '2026-12-01T12:00:00Z' }
    const data = { account, canReviewBankConnection: true }
    mockUseAccount.mockReturnValue({ data })
    const view = await render(<AccountDetailRoute />)
    expect(mockPush).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Review' }))
    expect(mockPush).toHaveBeenCalledWith('/more/banking')

    mockReadOnly = true
    await view.rerender(<AccountDetailRoute />)
    expect(view.queryByText('Review')).toBeNull()
    mockReadOnly = false
    mockProviders = ['simplefin']
    await view.rerender(<AccountDetailRoute />)
    expect(view.queryByText('Review')).toBeNull()
    mockProviders = ['enable_banking']
    for (const result of [{ data: { account } }, { data, isRefreshFailure: true }, { isNotFound: true }, { data: { ...data, account: { ...account, bankUnavailableSince: null } } }]) {
      mockUseAccount.mockReturnValue(result)
      await view.rerender(<AccountDetailRoute />)
      expect(view.queryByText('Review')).toBeNull()
    }
    expect(mockPush).toHaveBeenCalledTimes(1)
    mockProviders = undefined
  })

  it('offers a manual account the bank instead, through the bank picker, and a bank-linked one no such offer', async () => {
    mockParams = { accountId: '42' }
    const account = { accountFinancialInstitutionKey: null, accountKey: 42, accountName: 'Cash', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' }
    const loaded = (source: string) => ({ isInvalidId: false, isAccessTransition: false, isLoading: false, isRefreshFailure: false, refetch: jest.fn(), data: { account: { ...account, source } } })
    mockUseAccount.mockReturnValue(loaded('manual'))
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Connect instead' }))
    expect(mockPush).toHaveBeenCalledWith('/more/banking/connect?entry=add_account')
    await view.unmount()

    mockProviders = ['simplefin']
    const simplefin = await render(<AccountDetailRoute />)
    await fireEvent.press(simplefin.getByRole('button', { name: 'Connect instead' }))
    expect(mockPush).toHaveBeenLastCalledWith('/more/banking/simplefin/connect')
    await simplefin.unmount()

    mockProviders = []
    const disabled = await render(<AccountDetailRoute />)
    expect(disabled.queryByRole('button', { name: 'Connect instead' })).toBeNull()
    await disabled.unmount()
    mockProviders = undefined
    mockUseAccount.mockReturnValue(loaded('open_banking'))
    const linked = await render(<AccountDetailRoute />)
    expect(linked.queryByRole('button', { name: 'Connect instead' })).not.toBeOnTheScreen()
  })

  it('asks whether a portfolio holds an open manual account with only its opening balance, and holds the offer back until it knows', async () => {
    mockParams = { accountId: '42' }
    const account = { accountFinancialInstitutionKey: null, accountKey: 42, accountName: 'Cash', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 10, balance: 10, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' }
    const loaded = (extra: Record<string, unknown>) => ({ isInvalidId: false, isAccessTransition: false, isLoading: false, isRefreshFailure: false, refetch: jest.fn(), data: { account: { ...account, ...extra } } })
    mockUseAccount.mockReturnValue(loaded({}))
    mockHoldsPortfolio.mockReturnValue(null)
    const unknown = await render(<AccountDetailRoute />)
    expect(mockHoldsPortfolio).toHaveBeenLastCalledWith(42, true)
    expect(unknown.getByText('holds portfolio')).toBeOnTheScreen()
    await unknown.unmount()

    mockHoldsPortfolio.mockReturnValue(false)
    const free = await render(<AccountDetailRoute />)
    expect(free.getByText('holds no portfolio')).toBeOnTheScreen()
    await free.unmount()

    mockUseAccount.mockReturnValue(loaded({ closed: true }))
    await (await render(<AccountDetailRoute />)).unmount()
    expect(mockHoldsPortfolio).toHaveBeenLastCalledWith(42, false)

    mockUseAccount.mockReturnValue(loaded({ source: 'open_banking' }))
    await (await render(<AccountDetailRoute />)).unmount()
    expect(mockHoldsPortfolio).toHaveBeenLastCalledWith(42, false)
  })

  it('maps Back to Accounts rather than exposing a third tab', async () => {
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({ isInvalidId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
  })

  it('gives a card its installment commitment and opens plans and suggestions under the account', async () => {
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({
      isInvalidId: false, isAccessTransition: false, isLoading: false, isRefreshFailure: false, refetch: jest.fn(),
      data: { account: { accountFinancialInstitutionKey: null, accountKey: 42, accountName: 'Card', accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: -100, balance: -100, currencyKey: { code: 'EUR' }, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual', creditCard: { statementCloseDay: 5, paymentDueDay: 20, creditLimit: 1000 } } },
    })
    const view = await render(<AccountDetailRoute />)
    expect(view.getByText('commitment loaded 90')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Open plan' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/installments/[planId]', params: { accountId: '42', planId: '5' } })
    await fireEvent.press(view.getByRole('button', { name: 'Accept suggestion' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/installments/create', params: { accountId: '42', suggestion: 's-1' } })
  })

  it('opens an entry of the expected balance on its own day in the account\u2019s ledger', async () => {
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({ isInvalidId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Open entry' }))
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/accounts/[accountId]/transactions',
      params: { accountId: '42', focus: '90', fromDate: expect.any(String), toDate: expect.any(String) },
    })
  })

  it('uses router history when Back has a previous route', async () => {
    mockCanGoBack.mockReturnValue(true)
    mockParams = { accountId: '42' }
    mockUseAccount.mockReturnValue({ isInvalidId: false, isAccessTransition: false, isLoading: true, refetch: jest.fn() })
    const view = await render(<AccountDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
