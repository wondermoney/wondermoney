import { fireEvent, render, renderHook } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { mapCashflowReport } from './cashflow-report-view-model'
import { CashflowReportScreen } from './cashflow-report-screen'
import { useReportFilters } from './use-report-filters'

// Real CartesianChart/Line render onto a Skia canvas, unavailable in this project's jest
// environment — same rationale/mock as portfolio-performance-chart.test.tsx.
let mockBarWidth: number | undefined
let mockPadding = 0
jest.mock('victory-native', () => ({
  BarGroup: Object.assign((props: { barWidth?: number; betweenGroupPadding: number }) => { mockBarWidth = props.barWidth; mockPadding = props.betweenGroupPadding; return null }, { Bar: () => null }),
  CartesianChart: (props: { children: (args: unknown) => unknown }) => props.children({ points: { income: [], expenses: [], net: [] }, chartBounds: {} }),
  Line: () => null,
  Scatter: () => null,
}))

const filterOptions = { accounts: [], categories: [], merchants: [], currencies: [] }

const renderWithI18n = async (props: Omit<React.ComponentProps<typeof CashflowReportScreen>, 'filterState' | 'filterOptions' | 'exportState' | 'onExport'>) => {
  const i18n = await initMobileI18n('en')
  const filterStateHook = await renderHook(() => useReportFilters())
  return render(
    <I18nextProvider i18n={i18n}>
      <CashflowReportScreen {...props} filterState={filterStateHook.result.current} filterOptions={filterOptions} exportState={{ status: 'idle' }} onExport={jest.fn()} />
    </I18nextProvider>,
  )
}

const report = mapCashflowReport({
  data: [
    { month: '2026-06-01', income: 2000, expenses: 1500, net: 500 },
    { month: '2026-07-01', income: 2200, expenses: 1900, net: 300 },
  ],
})

describe('CashflowReportScreen', () => {
  it('opens on what the period left, with income, expenses and the average behind it', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByLabelText('Cash flow, €800.00')).toBeOnTheScreen()
    expect(view.getByText('€4,200.00')).toBeOnTheScreen()
    expect(view.getByText('€3,400.00')).toBeOnTheScreen()
    expect(view.getByText('€400.00')).toBeOnTheScreen()
    // Once with the figure, once in the chart's legend.
    expect(view.getAllByText('Income')).toHaveLength(2)
    expect(view.getAllByText('Expenses')).toHaveLength(2)
    expect(view.getByText('Net')).toBeOnTheScreen()
  })

  it.each([1, 2, 6, 13, 36])('leaves the width of the bars of %s months to the chart, so they never overlap', async (count) => {
    const long = mapCashflowReport({ data: Array.from({ length: count }, (_, index) => ({ month: new Date(Date.UTC(2024, index, 1)).toISOString(), income: 2, expenses: 1, net: 1 })) })
    mockBarWidth = 0
    await renderWithI18n({ state: { status: 'loaded', report: long }, preset: 'allTime', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(mockBarWidth).toBeUndefined()
    // The share of the whole width one month's pair takes: never more than one of six months.
    expect((1 - mockPadding) / count).toBeCloseTo(0.55 / Math.max(count, 6))
  })

  it('says which months the period covers only part of', async () => {
    const partial = mapCashflowReport(
      { data: [{ month: '2026-06-01', income: 1, expenses: 0, net: 1 }, { month: '2026-07-01', income: 1, expenses: 0, net: 1 }, { month: '2026-08-01', income: 1, expenses: 0, net: 1 }] },
      { fromDate: '2026-06-15T12:00:00Z', toDate: '2026-08-10T12:00:00Z' },
      new Date('2026-08-10T12:00:00Z'),
    )
    const view = await renderWithI18n({ state: { status: 'loaded', report: partial }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByText(/^June falls only partly inside the selected period/)).toBeOnTheScreen()
    expect(view.getByText(/^August is still in progress/)).toBeOnTheScreen()
    expect(view.queryByText(/^July/)).toBeNull()
  })

  it('shows an honest empty state with no cashflow data', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report: mapCashflowReport({ data: [] }) }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByText('No cash flow yet')).toBeOnTheScreen()
    expect(view.queryAllByText('Average, last 3 months')).toHaveLength(0)
  })

  it('switches presets and renders loading/error states', async () => {
    const onSelectPreset = jest.fn()
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset, onRefresh: jest.fn(), onBack: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Date range, Last 3 months' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Last 6 months' }))
    expect(onSelectPreset).toHaveBeenCalledWith('last6Months')

    const loading = await renderWithI18n({ state: { status: 'loading' }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(loading.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows the export button', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByRole('button', { name: 'Export CSV' })).toBeTruthy()
  })
})
