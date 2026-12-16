import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ReportsHubRoute } from './reports-hub-route'

// Real CartesianChart/Line render onto a Skia canvas, unavailable in this project's jest
// environment — same rationale/mock as portfolio-performance-chart.test.tsx.
jest.mock('victory-native', () => ({
  CartesianChart: (props: { children: (args: { points: { income: unknown; expenses: unknown; net: unknown; value: unknown } }) => React.ReactNode }) => props.children({ points: { income: [], expenses: [], net: [], value: [] } }),
  Line: () => null,
  Scatter: () => null,
}))

const mockReplace = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }))
jest.mock('./use-report-filter-options', () => ({ useReportFilterOptions: () => ({ accounts: [], categories: [], merchants: [], currencies: [] }) }))
// The household's first account belongs to a member who keeps dollars; the viewer keeps euros.
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: 'USD' } }, currencyKey: { code: 'USD' } }] } }) }))
jest.mock('./use-report-export', () => ({ useReportExport: () => ({ state: { status: 'idle' }, exportCsv: jest.fn() }) }))

type MockQuery = { data?: unknown; priorData?: unknown; isLoading: boolean; isFetching: boolean; isAccessTransition: boolean; error: unknown; refetch: jest.Mock }

const idleQuery = (): MockQuery => ({ data: undefined, isLoading: true, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() })

let mockSankeyQuery = idleQuery()
let mockCashflowQuery = idleQuery()
let mockSpendingQuery: MockQuery = { ...idleQuery(), priorData: undefined }
let mockNetWorthQuery = idleQuery()
let mockBudgetQuery = idleQuery()
let mockPortfolioQuery = idleQuery()
let mockComparisonQuery = idleQuery()

jest.mock('./use-sankey-report', () => ({ useSankeyReport: () => mockSankeyQuery }))
jest.mock('./use-cashflow-report', () => ({ useCashflowReport: () => mockCashflowQuery }))
jest.mock('./use-spending-by-category-report', () => ({ useSpendingByCategoryReport: () => mockSpendingQuery }))
jest.mock('./use-net-worth-history-report', () => ({ useNetWorthHistoryReport: () => mockNetWorthQuery }))
jest.mock('./use-budget-vs-actual', () => ({ useBudgetVsActualReport: () => mockBudgetQuery }))
jest.mock('./use-portfolio-performance-report', () => ({ usePortfolioPerformanceReport: () => mockPortfolioQuery }))
jest.mock('./use-month-comparison-report', () => ({
  useMonthComparisonMonths: () => ({ base: '2026-08', compare: '2026-07', setBase: jest.fn(), setCompare: jest.fn() }),
  useMonthComparisonReport: () => mockComparisonQuery,
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><ReportsHubRoute /></I18nextProvider>)
}

describe('ReportsHubRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset()
    mockSankeyQuery = idleQuery()
    mockCashflowQuery = idleQuery()
    mockSpendingQuery = { ...idleQuery(), priorData: undefined }
    mockNetWorthQuery = idleQuery()
    mockBudgetQuery = idleQuery()
    mockPortfolioQuery = idleQuery()
    mockComparisonQuery = idleQuery()
  })

  it('shows a loading state per section while every report is still loading', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Loading cash flow flows')).toBeTruthy()
    expect(view.getByLabelText('Loading cash flow')).toBeTruthy()
    expect(view.getByLabelText('Loading portfolio performance')).toBeTruthy()
  })

  it("does not let one report's failure block the others from loading", async () => {
    mockSankeyQuery = { data: undefined, isLoading: false, isFetching: false, isAccessTransition: false, error: new Error('boom'), refetch: jest.fn() }
    mockCashflowQuery = { data: { completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, data: [{ month: '2026-07-01', income: 2000, expenses: 1500, net: 500 }], generatedAt: '2026-08-11T00:00:00.000Z', filters: {} }, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByText('Check your connection and try again')).toBeOnTheScreen()
    expect(view.getByLabelText('+€500.00 trailing 3-month net average')).toBeTruthy()
  })

  it('labels each section with the currency its own report names', async () => {
    mockCashflowQuery = { data: { completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, data: [{ month: '2026-07-01', income: 2000, expenses: 1500, net: 500 }], generatedAt: '2026-08-11T00:00:00.000Z', filters: {} }, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() }
    // The household's budget is kept in pounds, whoever views it.
    mockBudgetQuery = { data: { completeness: { currencyCode: 'GBP', isComplete: true, unconvertedTransactions: 0 }, data: [{ categoryKey: '10', name: 'Food', color: '#f3f3f3', budgeted: 500, actual: 400, variance: 100, percentUsed: 80 }], generatedAt: '2026-08-11T00:00:00.000Z', filters: {} }, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByLabelText('+€500.00 trailing 3-month net average')).toBeTruthy()
    expect(view.queryAllByText(/£400/).length).toBeGreaterThan(0)
    expect(view.queryAllByText(/\$/)).toHaveLength(0)
  })

  it('shows one filter row for every report', async () => {
    const view = await renderRoute()
    expect(view.getAllByTestId('report-filters-bar')).toHaveLength(1)
    expect(view.getByRole('button', { name: 'Filters' })).toBeTruthy()
  })
})
