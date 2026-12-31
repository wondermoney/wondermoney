import { render, renderHook } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ReportsHubScreen, type ReportsHubScreenProps } from './reports-hub-screen'
import { useReportFilters } from './use-report-filters'

// Real CartesianChart/Line render onto a Skia canvas, unavailable in this project's jest
// environment — same rationale/mock as portfolio-performance-chart.test.tsx.
jest.mock('victory-native', () => ({
  CartesianChart: () => null,
}))

const filterOptions = { accounts: [], categories: [], merchants: [], currencies: [] }

async function renderWithI18n(overrides: Partial<ReportsHubScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const filterStateHook = await renderHook(() => useReportFilters())
  const loading = { state: { status: 'loading' as const }, currencyCode: 'EUR', exportState: { status: 'idle' as const }, onExport: jest.fn(), onRefresh: jest.fn() }
  const props: ReportsHubScreenProps = {
    preset: 'last3Months',
    filterState: filterStateHook.result.current,
    filterOptions,
    onSelectPreset: jest.fn(),
    refreshing: false,
    onRefreshAll: jest.fn(),
    sankey: loading,
    cashflow: loading,
    spendingByCategory: { ...loading, state: { status: 'loading' } },
    normal: {
      query: {
        month: '2026-08', setMonth: jest.fn(), refetch: jest.fn(), data: undefined,
        isFetching: true, isLoading: true, isAccessTransition: false, invalid: false,
      },
    },
    monthComparison: { ...loading, months: { base: '2026-08', compare: '2026-07', setBase: jest.fn(), setCompare: jest.fn() } },
    netWorthHistory: loading,
    budgetVsActual: loading,
    portfolioPerformance: loading,
    ...overrides,
  }
  return render(<I18nextProvider i18n={i18n}><ReportsHubScreen {...props} /></I18nextProvider>)
}

describe('ReportsHubScreen', () => {
  it('shows all eight reports inline', async () => {
    const view = await renderWithI18n()
    expect(view.getByText('Cash flow Sankey')).toBeOnTheScreen()
    // The cash flow opens the page under its title, with none of its own.
    expect(view.getByLabelText('Loading cash flow')).toBeOnTheScreen()
    expect(view.getByText('Spending by category')).toBeOnTheScreen()
    expect(view.getByText('Spending vs normal')).toBeOnTheScreen()
    expect(view.getByText('Compare months')).toBeOnTheScreen()
    expect(view.getByText('Net worth over time')).toBeOnTheScreen()
    expect(view.getByText('Budget vs actual')).toBeOnTheScreen()
    expect(view.getByText('Portfolio performance')).toBeOnTheScreen()
  })

  it('shares one preset/filter bar across every section rather than one per report', async () => {
    const view = await renderWithI18n()
    // The date-range preset chip appears exactly once, not once per section — this is the
    // hub's whole point versus the standalone per-report screens, which each have their own.
    expect(view.getAllByText('Last 3 months').length).toBe(1)
  })

  it('is a destination with its own title and no back link, as on web', async () => {
    const view = await renderWithI18n()
    expect(view.getByText('Reports')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Back' })).toBeNull()
  })
})

jest.mock('@/features/net-worth/weekly-summary', () => ({ WeeklyReviewHistory: () => null }))
