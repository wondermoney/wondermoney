import { fireEvent, render } from '@testing-library/react-native'
import { AppState } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { inTimeZone } from '@/test/time-zone'
import { themeTokens } from '@/theme/tokens'

import { createCashflowEndpoint, type ReportFilters } from './reports-contract'
import { ReportsHubRoute } from './reports-hub-route'

jest.mock('@/features/net-worth/weekly-summary', () => ({ WeeklyReviewHistory: () => null }))

// Real CartesianChart/Line render onto a Skia canvas, unavailable in this project's jest
// environment — same rationale/mock as portfolio-performance-chart.test.tsx.
jest.mock('victory-native', () => ({
  CartesianChart: () => null,
}))

const mockStore = new Map<string, string>()
let mockHidden = false
let mockServer = 'http://127.0.0.1:3100'
const mockMembers = [{ appuserKey: 1, role: 'owner' }, { appuserKey: 2, role: 'viewer' }]
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockStore.set(key, value) },
}))
jest.mock('@/features/household/use-household', () => ({
  useHousehold: () => ({ isSuccess: true, data: { members: mockMembers, viewerAppuserKey: 2 } }),
}))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: mockServer }) }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))

const mockTrack = jest.fn()
const initialAppState = AppState.currentState
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))
const mockReplace = jest.fn()
const mockPush = jest.fn()
let mockCategoryTree: unknown
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ replace: mockReplace, push: mockPush }) }))
jest.mock('./use-report-filter-options', () => ({
  useReportFilterOptions: () => ({
    accounts: [], categories: [], merchants: [], currencies: [], categoryTree: mockCategoryTree,
    tags: [{ tagKey: 5, name: 'Trip', color: '#ef4444' }],
    members: { multiMember: true, members: mockMembers.map((member) => ({ ...member, name: String(member.appuserKey) })) },
  }),
}))
// The household's first account belongs to a member who keeps dollars; the viewer keeps euros.
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: 'USD' } }, currencyKey: { code: 'USD' } }] } }) }))
jest.mock('./use-report-export', () => ({ useReportExport: () => ({ state: { status: 'idle' }, exportCsv: jest.fn() }) }))

type MockQuery = { data?: unknown; priorData?: unknown; isLoading: boolean; isFetching: boolean; isAccessTransition: boolean; error: unknown; refetch: jest.Mock }

const idleQuery = (): MockQuery => ({ data: undefined, isLoading: true, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() })

const today = new Date()
const loadedCashflow: MockQuery = {
  ...idleQuery(),
  isLoading: false,
  data: {
    completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 },
    data: [{ month: new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)).toISOString(), income: 2000, expenses: 1500, net: 500 }],
    generatedAt: today.toISOString(),
    filters: {},
  },
}

let mockSankeyQuery = idleQuery()
let mockCashflowQuery = idleQuery()
let mockNormalQuery: MockQuery = idleQuery()
jest.mock('./use-spending-vs-normal', () => ({ useSpendingVsNormal: () => ({ ...mockNormalQuery, month: '2026-12', setMonth: jest.fn() }) }))
let mockSpendingQuery: MockQuery = { ...idleQuery(), priorData: undefined }
let mockNetWorthQuery = idleQuery()
let mockBudgetQuery = idleQuery()
let mockPortfolioQuery = idleQuery()
let mockComparisonQuery = idleQuery()

jest.mock('./use-sankey-report', () => ({ useSankeyReport: () => mockSankeyQuery }))
let mockReport: ((filters: ReportFilters) => MockQuery) | undefined
jest.mock('./use-cashflow-report', () => ({ useCashflowReport: (filters: ReportFilters) => mockReport?.(filters) ?? mockCashflowQuery }))
jest.mock('./use-spending-by-category-report', () => ({ useSpendingByCategoryReport: () => mockSpendingQuery }))
jest.mock('./use-net-worth-history-report', () => ({ useNetWorthHistoryReport: () => mockNetWorthQuery }))
jest.mock('./use-budget-vs-actual', () => ({ useBudgetVsActualReport: () => mockBudgetQuery }))
jest.mock('./use-portfolio-performance-report', () => ({ usePortfolioPerformanceReport: () => mockPortfolioQuery }))
jest.mock('./use-month-comparison-report', () => ({
  useMonthComparisonMonths: () => ({ base: '2026-08', compare: '2026-07', setBase: jest.fn(), setCompare: jest.fn() }),
  useMonthComparisonReport: () => mockComparisonQuery,
}))

async function renderRoute(locale = 'en') {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}><ReportsHubRoute /></I18nextProvider>)
}

describe('ReportsHubRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset()
    mockPush.mockReset()
    mockCategoryTree = [{ categoryKey: 8, childCategory: [{ categoryKey: 9 }, { categoryKey: 10 }, { categoryKey: 11 }, { categoryKey: 12 }] }]
    mockSankeyQuery = idleQuery()
    mockCashflowQuery = idleQuery()
    mockNormalQuery = idleQuery()
    mockSpendingQuery = { ...idleQuery(), priorData: undefined }
    mockNetWorthQuery = idleQuery()
    mockBudgetQuery = idleQuery()
    mockPortfolioQuery = idleQuery()
    mockComparisonQuery = idleQuery()
  })

  it('distinguishes a missing normal from a real monthly change', async () => {
    mockNormalQuery = {
      ...idleQuery(), isLoading: false,
      data: { completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, data: { month: '2026-12', rows: [
        { categoryKey: '8', name: 'Trips', total: 125, normal: 100, ratio: 1.25, parentKey: null },
        { categoryKey: '10', name: 'Bus', total: 40, normal: 40, ratio: 1, parentKey: '8' },
        { categoryKey: '11', name: 'Taxi', total: 26, normal: 40, ratio: 0.65, parentKey: '8' },
        { categoryKey: '9', name: 'Train', total: 40, normal: null, ratio: null, parentKey: '8' },
      ] } },
    }
    const view = await renderRoute()
    expect(view.getByText('Spending vs normal')).toBeOnTheScreen()
    expect(view.getByText('+25%')).toBeOnTheScreen()
    expect(view.getByText('0%')).toBeOnTheScreen()
    expect(view.getByText('-35%')).toBeOnTheScreen()
    expect(view.getByText('No baseline')).toBeOnTheScreen()
    expect(view.getByText('Train')).toBeOnTheScreen()
  })

  const normalReport = (): MockQuery => ({
    ...idleQuery(), isLoading: false,
    data: { generatedAt: '2026-12-10T09:00:00.000Z', completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, data: { month: '2026-12', rows: [
      { categoryKey: '8', name: 'Trips', total: 125, normal: 100, ratio: 1.25, parentKey: null },
      { categoryKey: '10', name: 'Bus', total: 40, normal: 40, ratio: 1, parentKey: '8' },
    ] } },
  })

  it('says in words which categories ran over their usual amount', async () => {
    mockNormalQuery = normalReport()
    const view = await renderRoute()
    expect(view.getAllByText('Above normal')).toHaveLength(1)
    // Amounts stay in ink; the change beside the words is the one in red.
    expect(view.getByText('+25%')).toHaveStyle({ color: themeTokens.colors.light.destructiveText })
    expect(view.getByText('0%')).toHaveStyle({ color: themeTokens.colors.light.foreground })
  })

  it('opens what a category spent, with every subcategory in it, up to the moment it was read', async () => {
    mockNormalQuery = normalReport()
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('link', { name: 'Trips, Spent, €125.00. See the transactions behind this amount' }))
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/accounts/transactions',
      params: expect.objectContaining({ categoryKeys: '8,10,9,11,12', excludeNonSpending: 'true', excludeTransfers: 'true', report: 'spending-vs-normal', toDate: '2026-12-10T09:00:00.000Z' }),
    })
    expect(mockPush.mock.calls[0][0].params).not.toHaveProperty('direction')
  })

  it('opens nothing from spending vs normal until the subcategories are known', async () => {
    mockCategoryTree = undefined
    mockNormalQuery = normalReport()
    const view = await renderRoute()
    expect(view.queryByRole('link')).toBeNull()
    expect(view.getByLabelText('Trips, Above normal, Spent, €125.00, Normal, €100.00, Change vs normal, +25%')).toBeTruthy()
  })

  it('opens the total spent and each month compared with the filters in force', async () => {
    mockSpendingQuery = {
      ...idleQuery(), isLoading: false, priorData: undefined,
      data: { completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, data: [{ categoryKey: '8', parentKey: null, name: 'Trips', color: '#111111', totalAmount: 125, transactionCount: 2, percentOfTotal: 100 }], filters: {}, generatedAt: today.toISOString() },
    }
    const totals = (month: string) => ({ month, income: 0, expenses: 125, net: -125, savingsRate: null })
    mockComparisonQuery = {
      ...idleQuery(), isLoading: false,
      data: { completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, filters: {}, generatedAt: today.toISOString(), data: { base: totals('2026-08'), compare: totals('2026-07'), categories: [
        { categoryKey: '8', name: 'Trips', color: '#111111', base: 125, compare: 100, delta: 25, deltaPct: 25 },
        { categoryKey: '-1', name: 'Uncategorized', color: '#111111', base: 9, compare: 8, delta: 1, deltaPct: 12.5 },
      ] } },
    }
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Filters' }))
    await fireEvent.press(view.getByRole('button', { name: /^Tags, Any/ }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Trip' }))
    await fireEvent.press(view.getByRole('button', { name: 'Close filters' }))

    await fireEvent.press(view.getByRole('link', { name: 'Total spent, €125.00. See the transactions behind this amount' }))
    expect(mockPush.mock.calls.at(-1)[0].params).toMatchObject({ direction: 'out', report: 'spending-by-category', statuses: 'BOOKED', tagKeys: '5' })
    for (const [month, label, amount] of [['2026-08', 'August 2026', '125'], ['2026-07', 'July 2026', '100']]) {
      await fireEvent.press(view.getByRole('link', { name: `Trips, ${label}, €${amount}.00. See the transactions behind this amount` }))
      const { params } = mockPush.mock.calls.at(-1)[0]
      expect(params).toMatchObject({ categoryKeys: '8', direction: 'out', report: 'month-comparison', tagKeys: '5' })
      expect(new Date(Date.parse(params.fromDate) + 43_200_000).toISOString().slice(0, 7)).toBe(month)
    }
    // Spending without a category has no key to ask the list for.
    expect(view.queryByRole('link', { name: /^Uncategorized/ })).toBeNull()
  })

  it('shows the reports in web\'s order', async () => {
    const view = await renderRoute()
    const order = ['cashflow-report', 'spending-by-category-report', 'sankey-report', 'month-comparison-report', 'spending-vs-normal-report', 'net-worth-history-report', 'budget-vs-actual-report', 'portfolio-performance-report']
    expect(view.getAllByTestId(/-report$/).map((node) => node.props.testID).filter((id) => order.includes(id))).toEqual(order)
  })

  it('shows a loading state per section while every report is still loading', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Loading cash flow flows')).toBeTruthy()
    expect(view.getByLabelText('Loading cash flow')).toBeTruthy()
    expect(view.getByLabelText('Loading portfolio performance')).toBeTruthy()
  })

  it("does not let one report's failure block the others from loading", async () => {
    mockSankeyQuery = { data: undefined, isLoading: false, isFetching: false, isAccessTransition: false, error: new Error('boom'), refetch: jest.fn() }
    mockCashflowQuery = { ...loadedCashflow }
    const view = await renderRoute()
    expect(view.getByText('Check your connection and try again')).toBeOnTheScreen()
    expect(view.getByLabelText('Cash flow, €500.00')).toBeTruthy()
  })

  it('labels each section with the currency its own report names', async () => {
    mockCashflowQuery = { ...loadedCashflow }
    // The household's budget is kept in pounds, whoever views it.
    mockBudgetQuery = { data: { completeness: { currencyCode: 'GBP', isComplete: true, unconvertedTransactions: 0 }, data: [{ categoryKey: '10', name: 'Food', color: '#f3f3f3', budgeted: 500, actual: 400, variance: 100, percentUsed: 80 }], generatedAt: '2026-08-11T00:00:00.000Z', filters: {} }, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByLabelText('Cash flow, €500.00')).toBeTruthy()
    expect(view.queryAllByText(/£400/).length).toBeGreaterThan(0)
    expect(view.queryAllByText(/\$/)).toHaveLength(0)
  })

  it('shows one filter row for every report', async () => {
    const view = await renderRoute()
    expect(view.getAllByTestId('report-filters-bar')).toHaveLength(1)
    expect(view.getByRole('button', { name: 'Filters' })).toBeTruthy()
  })
})

describe('monthly review in Reports', () => {
  inTimeZone('America/New_York')
  let request: URLSearchParams

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2027-01-01T05:15:00Z'))
    mockTrack.mockClear()
    AppState.currentState = 'active'
    mockStore.clear()
    mockHidden = false
    mockServer = 'http://127.0.0.1:3100'
    mockReport = (filters) => {
      const endpoint = createCashflowEndpoint(filters)
      request = new URLSearchParams(endpoint.path.split('?')[1])
      const december = { month: '2026-12-01T00:00:00.000Z', income: 705, expenses: 212, net: 493 }
      const november = { month: '2026-11-01T00:00:00.000Z', income: 500, expenses: 300, net: 200 }
      return {
        ...loadedCashflow,
        data: endpoint.schema.parse({
          filters,
          generatedAt: new Date().toISOString(),
          completeness: { currencyCode: 'GBP', isComplete: true, unconvertedTransactions: 0 },
          data: request.get('fromDate') === '2026-12-01T05:00:00.000Z' ? [december] : [november, december],
        }),
      }
    }
  })

  afterEach(() => {
    AppState.currentState = initialAppState
    mockReport = undefined
    jest.useRealTimers()
  })

  it('opens the actual December report for Shared and shows its net after applying the local dates', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Filters' }))
    await fireEvent.press(view.getByRole('button', { name: /^Member, Everyone/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'Shared' }))
    await fireEvent.press(view.getByRole('button', { name: 'Close filters' }))
    expect(view.getByRole('header', { name: /December 2026/ })).toBeOnTheScreen()
    expect(view.getByText(/lower than in November 2026/)).toBeOnTheScreen()
    let card = view.getByText(/lower than in November 2026/).parent
    while (card && !card.props.onLayout) card = card.parent
    const reports = card?.parent
    let scroll = reports?.parent
    while (scroll && !scroll.props.onScroll) scroll = scroll.parent
    if (!card || !reports || !scroll) throw new Error('Missing layout')
    const layout = (y: number, height: number) => ({ nativeEvent: { layout: { y, height } } })
    await fireEvent(scroll, 'layout', layout(0, 500))
    await fireEvent(reports, 'layout', layout(140, 1800))
    await fireEvent(card, 'layout', layout(520, 200))
    expect(mockTrack).not.toHaveBeenCalled()
    await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 400 } } })
    expect(mockTrack).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'View monthly report' }))
    expect(Object.fromEntries(request)).toMatchObject({
      memberKeys: 'shared', timezone: 'America/New_York',
      fromDate: '2026-12-01T05:00:00.000Z', toDate: '2027-01-01T04:59:59.999Z',
    })
    expect(view.getByRole('button', { name: 'Date range, Dec 1, 2026 – Dec 31, 2026' })).toBeOnTheScreen()
    expect(view.getByLabelText('Cash flow, £493.00')).toBeOnTheScreen()
    expect(mockTrack).toHaveBeenCalledTimes(2)
    await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 0 } } })
    expect(mockTrack.mock.calls).toEqual(['shown', 'clicked', 'completed'].map(action => [
      'in_app_nudge_interacted', { action, nudge: 'monthly_review' },
    ]))
    expect(view.queryByText(/Monthly review/)).toBeNull()
  })

  it('hides the entire review in privacy mode and isolates dismissal by server', async () => {
    mockHidden = true
    const hidden = await renderRoute()
    expect(hidden.queryByText(/Monthly review/)).toBeNull()
    await hidden.unmount()
    mockHidden = false
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Dismiss monthly review' }))
    expect(view.queryByText(/Monthly review/)).toBeNull()
    expect(mockTrack.mock.calls.map(([, event]) => event.action)).toEqual(['shown', 'dismissed'])
    expect([...mockStore.values()]).toEqual([expect.stringMatching(/^\d+$/)])
    await view.unmount()
    const reopened = await renderRoute()
    expect(reopened.queryByText(/Monthly review/)).toBeNull()
    await reopened.unmount()
    mockServer = 'http://127.0.0.1:3200'
    expect((await renderRoute()).getByText(/Monthly review/)).toBeOnTheScreen()
  })

  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('names the month and both controls in %s', async (locale) => {
    const i18n = await initMobileI18n(locale)
    const view = await renderRoute(locale)
    const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(2026, 11, 1))
    expect(view.getByRole('header', { name: i18n.t('reports.monthReview.title', { month }) })).toBeOnTheScreen()
    for (const action of ['open', 'dismiss']) {
      expect(view.getByRole('button', { name: i18n.t(`reports.monthReview.${action}`) })).toBeOnTheScreen()
    }
  })
})
