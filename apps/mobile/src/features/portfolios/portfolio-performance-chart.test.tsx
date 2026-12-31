import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { plotScale } from '@/features/net-worth/chart-frame'
import { chartScale } from '@/features/net-worth/home-model'
import { formatAsIos } from '@/lib/formatters/ios-number-format.test-fixtures'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { formatDay, PortfolioBenchmarkChart, PortfolioPerformanceChart, type PortfolioPerformanceState } from './portfolio-performance-chart'

const palette = themeTokens.colors.light

// Real CartesianChart/Line render onto a Skia canvas, which needs a native (or WASM CanvasKit)
// backend unavailable in this project's jest environment. This suite only asserts on this
// component's own state-to-UI logic (loading/error/empty/ready branches, the summary text, the
// period selector), so a lightweight stand-in is enough — chart internals are victory-native's
// own responsibility, not this feature's.
let capturedChartData: unknown = null
jest.mock('victory-native', () => ({
  CartesianChart: (props: { data: unknown; children: (args: { points: { value: unknown; marked: unknown }; yScale: (value: number) => number }) => React.ReactNode }) => {
    capturedChartData = props.data
    return props.children({ points: { value: [], marked: [] }, yScale: () => 0 })
  },
  Area: () => null,
  Line: () => null,
  Scatter: () => null,
}))

async function renderChart(state: PortfolioPerformanceState) {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <PortfolioPerformanceChart currency="EUR" state={state} palette={palette} />
    </I18nextProvider>,
  )
  return { view, t: i18n.t.bind(i18n) }
}

describe('PortfolioPerformanceChart', () => {
  it.each(['en', 'pt-PT', 'es'] as const)('shows the selected benchmark and both numeric returns in %s', async (locale) => {
    const i18n = await initMobileI18n(locale)
    const view = await render(<I18nextProvider i18n={i18n}><PortfolioBenchmarkChart palette={palette} state={{ status: 'loaded', data: {
      points: [], totalReturnPercent: 10, returnEndDate: '2026-08-01', startDate: '2026-07-01', endDate: '2026-08-01', historyStatus: 'ready', flows: [],
      benchmark: { symbol: 'QQQ', status: 'ready', points: [{ x: 0, portfolio: 0, benchmark: 0 }, { x: 1, portfolio: 10, benchmark: 12 }] },
    } }} /></I18nextProvider>)
    expect(view.getByLabelText(/10\s*%.*QQQ.*12\s*%/)).toBeOnTheScreen()
  })
  // An iPhone ignores `signDisplay`, so the sign can't come from the formatter.
  it('signs both returns on an iPhone, and leaves one too small to show unsigned', async () => {
    const restore = formatAsIos()
    try {
      const i18n = await initMobileI18n('en')
      const view = await render(<I18nextProvider i18n={i18n}><PortfolioBenchmarkChart palette={palette} state={{ status: 'loaded', data: {
        points: [], totalReturnPercent: 12.25, returnEndDate: '2026-08-01', startDate: '2026-07-01', endDate: '2026-08-01', historyStatus: 'ready', flows: [],
        benchmark: { symbol: 'QQQ', status: 'ready', points: [{ x: 0, portfolio: 0, benchmark: 0 }, { x: 1, portfolio: 12.25, benchmark: 0.04 }] },
      } }} /></I18nextProvider>)
      expect(view.getByLabelText(/\+12\.3%.*QQQ.*[^+\d]0%/)).toBeOnTheScreen()
    } finally {
      restore()
    }
  })

  it('shows a loading indicator while the history loads', async () => {
    const { view } = await renderChart({ status: 'loading' })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows an alert when the history failed to load', async () => {
    const { view } = await renderChart({ status: 'error' })
    expect(view.getByRole('alert')).toHaveTextContent(/could not load performance history/i)
  })

  it('shows an empty-history message rather than a blank chart', async () => {
    const { view } = await renderChart({
      status: 'loaded',
      data: { points: [], totalReturnPercent: null, returnEndDate: null, startDate: null, endDate: null, historyStatus: 'empty', flows: [] },
    })
    expect(view.getByText(/no performance history is available yet/i)).toBeOnTheScreen()
    expect(view.queryByTestId('net-worth-chart')).not.toBeOnTheScreen()
  })

  it('shows an insufficient-history message when there are fewer than two points', async () => {
    const { view } = await renderChart({
      status: 'loaded',
      data: { points: [{ date: '2026-07-01', value: 100 }], totalReturnPercent: null, returnEndDate: null, startDate: '2026-08-01', endDate: '2026-08-01', historyStatus: 'insufficient_history', flows: [] },
    })
    expect(view.getByText(/not enough history yet/i)).toBeOnTheScreen()
    expect(view.queryByTestId('net-worth-chart')).not.toBeOnTheScreen()
  })

  it('renders the chart and its dates once real history is ready', async () => {
    const points = [{ date: '2026-07-01', value: 1000 }, { date: '2026-08-01', value: 1100 }]
    const { view } = await renderChart({
      status: 'loaded',
      data: { points, totalReturnPercent: 10, returnEndDate: '2026-08-01', startDate: '2026-07-01', endDate: '2026-08-01', historyStatus: 'ready', flows: [] },
    })
    expect(view.getByTestId('net-worth-chart')).toBeOnTheScreen()
    const plot = plotScale(chartScale([1000, 1100]))
    expect(capturedChartData).toEqual([{ x: Date.parse('2026-07-01'), value: plot.at(1000), marked: null }, { x: Date.parse('2026-08-01'), value: plot.at(1100), marked: null }])
    // The canvas says nothing to a screen reader: its container says where the value starts and ends.
    expect(view.getByTestId('net-worth-chart').props.accessibilityLabel).toBe(`Performance, ${formatDay('2026-07-01', 'en')}: €1,000.00, ${formatDay('2026-08-01', 'en')}: €1,100.00`)
    expect(view.getByText(formatDay('2026-07-01', 'en'))).toBeOnTheScreen()
    expect(view.getByText(formatDay('2026-08-01', 'en'))).toBeOnTheScreen()
  })

  it('says when some days left out a portfolio it could not convert', async () => {
    const points = [{ date: '2026-07-01', value: 1000 }, { date: '2026-08-01', value: 1100 }]
    const ready = { points, totalReturnPercent: 10, returnEndDate: '2026-08-01', startDate: '2026-07-01', endDate: '2026-08-01', historyStatus: 'ready' as const, flows: [] }
    const { view } = await renderChart({ status: 'loaded', data: { ...ready, currencyIncomplete: true } })
    expect(view.getByText(/no exchange rate/i)).toBeOnTheScreen()
    view.unmount()

    const complete = await renderChart({ status: 'loaded', data: { ...ready, currencyIncomplete: false } })
    expect(complete.view.queryByText(/no exchange rate/i)).not.toBeOnTheScreen()
  })

  it('marks the days money went in or out, and explains the marks only when money went in or out', async () => {
    const points = [{ date: '2026-07-01', value: 1000 }, { date: '2026-07-02', value: 1500 }]
    const ready = { points, totalReturnPercent: 0, returnEndDate: '2026-07-02', startDate: '2026-07-01', endDate: '2026-07-02', historyStatus: 'ready' as const }
    const { view, t } = await renderChart({ status: 'loaded', data: { ...ready, flows: [{ date: '2026-07-02', kind: 'deposit' as const, amount: 500 }] } })
    expect(view.getByText(t('portfolioDetail.performance.flowMarkers'))).toBeOnTheScreen()
    // The day of the deposit is marked on the line; the others are not.
    const plotted = capturedChartData as { value: number; marked: number | null }[]
    expect(plotted.map((point) => point.marked)).toEqual([null, plotted[1]!.value])
    view.unmount()

    const still = await renderChart({ status: 'loaded', data: { ...ready, flows: [] } })
    expect(still.view.queryByText(t('portfolioDetail.performance.flowMarkers'))).not.toBeOnTheScreen()
  })
})
