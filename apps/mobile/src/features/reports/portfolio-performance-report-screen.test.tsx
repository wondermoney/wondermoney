import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { mapPortfolioPerformanceReport } from './portfolio-performance-report-view-model'
import { PortfolioPerformanceReportScreen } from './portfolio-performance-report-screen'

const renderWithI18n = async (props: Omit<React.ComponentProps<typeof PortfolioPerformanceReportScreen>, 'exportState' | 'onExport'>) => {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <PortfolioPerformanceReportScreen {...props} exportState={{ status: 'idle' }} onExport={jest.fn()} />
    </I18nextProvider>,
  )
}

const report = mapPortfolioPerformanceReport({
  data: [
    { portfolioKey: '7', name: 'Long-term', currency: 'EUR', startValue: 10000, netContributions: 500, change: 2035.86, changePercent: 19.39, dividends: 12.5, endValue: 12535.86 },
    { portfolioKey: '8', name: 'Tech picks', currency: 'EUR', startValue: 2000, netContributions: 0, change: -100, changePercent: -5, dividends: 0, endValue: 1900 },
  ],
  generatedAt: '2026-08-11T00:00:00.000Z',
})

const baseProps = { preset: 'last3Months' as const, currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() }

describe('PortfolioPerformanceReportScreen', () => {
  it('shows each portfolio with its start value, net contributions, change and end value', async () => {
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report } })
    expect(view.getByLabelText(/^Long-term, Start value, €10,000\.00, Net contributions, €500\.00, Change, \+€2,035\.86 \(\+19\.39%\), Dividends, €12\.50, End value, €12,535\.86$/)).toBeTruthy()
    expect(view.getByLabelText(/^Tech picks, .*Change, -€100\.00/)).toBeTruthy()
  })

  it('shows a Total row with the combined change across portfolios', async () => {
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report } })
    expect(view.getByText('Total')).toBeOnTheScreen()
    expect(view.getByLabelText(/^Total, Start value, €12,000\.00, .*Change, \+€1,935\.86 \(\+15\.49%\)/)).toBeTruthy()
  })

  it('shows an unknown start as a dash, never as zero, and leaves the combined change out', async () => {
    const unknown = mapPortfolioPerformanceReport({
      data: [{ portfolioKey: '7', name: 'Long-term', currency: 'EUR', startValue: null, netContributions: 0, change: null, changePercent: null, dividends: 0, endValue: 900 }],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report: unknown } })
    expect(view.getByLabelText(/Start value, No value recorded, .*Change, No value recorded/)).toBeTruthy()
    expect(view.getAllByText('—').length).toBeGreaterThan(0)
    expect(view.queryByText('Total')).toBeNull()
  })

  it('says when contributions and dividends have no exchange rate yet, never showing them as zero', async () => {
    const unconverted = mapPortfolioPerformanceReport({
      data: [{ portfolioKey: '7', name: 'Long-term', currency: 'EUR', startValue: 1000, netContributions: null, change: null, changePercent: null, dividends: null, endValue: 1100 }],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report: unconverted } })
    expect(view.getByLabelText(/Net contributions, No exchange rate yet, .*Dividends, No exchange rate yet,/)).toBeTruthy()
  })

  it('says when a holding has no current price, and measures no change or return against the value left', async () => {
    const i18n = await initMobileI18n('en')
    const t = i18n.t.bind(i18n)
    const unpriced = mapPortfolioPerformanceReport({
      data: [
        { portfolioKey: '7', name: 'Long-term', currency: 'EUR', startValue: 10000, netContributions: 0, change: null, changePercent: null, dividends: 0, endValue: 4000, timeWeightedReturn: null, moneyWeightedReturn: null, moneyWeightedReturnAnnualized: false, isComplete: false },
        { portfolioKey: '8', name: 'Tech picks', currency: 'EUR', startValue: 2000, netContributions: 0, change: -100, changePercent: -5, dividends: 0, endValue: 1900, timeWeightedReturn: -5, moneyWeightedReturn: -5, moneyWeightedReturnAnnualized: false, isComplete: true },
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report: unpriced } })
    const noPrice = t('reports.portfolioPerformance.noCurrentPrice')
    expect(view.getAllByText(noPrice)).toHaveLength(1)
    expect(view.getByLabelText(new RegExp(`^Long-term, .*Change, ${noPrice}, Time-weighted, ${noPrice}, Money-weighted, ${noPrice}, .*End value, €4,000\\.00, ${noPrice}$`))).toBeTruthy()
    expect(view.getByLabelText(/^Tech picks, .*Change, -€100\.00/)).toBeTruthy()
    // The household total would leave the missing holding out too: its end value is unknown, and says why.
    expect(view.getByLabelText(new RegExp(`^Total, .*Change, ${noPrice}, .*End value, ${noPrice}$`))).toBeTruthy()
  })

  it('shows each portfolio\'s time- and money-weighted returns, the yearly rate marked, and leaves them out of the Total', async () => {
    const i18n = await initMobileI18n('en')
    const t = i18n.t.bind(i18n)
    const withReturns = mapPortfolioPerformanceReport({
      data: [
        { portfolioKey: '7', name: 'Long-term', currency: 'EUR', startValue: 10000, netContributions: 500, change: 2035.86, changePercent: 19.39, dividends: 12.5, endValue: 12535.86, timeWeightedReturn: 18.25, moneyWeightedReturn: 17.5, moneyWeightedReturnAnnualized: true, missingSnapshotDates: ['2026-06-01', '2026-06-02'] },
        { portfolioKey: '8', name: 'Tech picks', currency: 'EUR', startValue: 2000, netContributions: 0, change: -100, changePercent: -5, dividends: 0, endValue: 1900, timeWeightedReturn: -5, moneyWeightedReturn: null, moneyWeightedReturnAnnualized: false, missingSnapshotDates: [] },
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report: withReturns } })
    const tw = t('portfolioSections.timeWeighted')
    const mw = t('portfolioSections.moneyWeighted')
    // On each of the two portfolios, not on the Total.
    expect(view.getAllByText(tw)).toHaveLength(2)
    expect(view.getAllByText(mw)).toHaveLength(2)
    expect(view.getByText('+18.25%')).toBeOnTheScreen()
    expect(view.getByLabelText(new RegExp(`^Long-term, .*${tw}, \\+18\\.25%, ${mw}, \\+17\\.50% ${t('portfolioSections.perYear')}, `))).toBeTruthy()
    expect(view.getByLabelText(new RegExp(`^Tech picks, .*${tw}, -5\\.00%, ${mw}, ${t('reports.portfolioPerformance.unknownValue')}, `))).toBeTruthy()
    expect(view.getByLabelText(new RegExp(`^Total, .*${tw}, ${t('reports.portfolioPerformance.notCombined')}, ${mw}, ${t('reports.portfolioPerformance.notCombined')}, `))).toBeTruthy()
    expect(view.getByText(t('reports.portfolioPerformance.daysWithoutSnapshot', { count: 2 }))).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-performance-returns-notes')).toHaveTextContent(new RegExp(t('portfolioSections.timeWeightedHelp')))
  })

  it('shows no weighted-return columns for an API that sends none', async () => {
    const i18n = await initMobileI18n('en')
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report } })
    expect(view.queryByText(i18n.t('portfolioSections.timeWeighted'))).not.toBeOnTheScreen()
    expect(view.queryByTestId('portfolio-performance-returns-notes')).not.toBeOnTheScreen()
  })

  it('shows an honest empty state with no portfolios', async () => {
    const empty = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report: { rows: [], generatedAt: '2026-08-11T00:00:00.000Z', aggregateChange: 0, totals: { startValue: 0, netContributions: 0, change: 0, changePercent: null, dividends: 0, endValue: 0, isComplete: true }, hasPeriodReturns: false } } })
    expect(empty.getByText('No portfolios to show')).toBeOnTheScreen()
  })

  it('switches presets and renders loading/error/access-transition states', async () => {
    const onSelectPreset = jest.fn()
    const view = await renderWithI18n({ ...baseProps, onSelectPreset, state: { status: 'loaded', report } })
    await fireEvent.press(view.getByRole('button', { name: 'Date range, Last 3 months' }))
    await fireEvent.press(view.getByRole('radio', { name: 'This month' }))
    expect(onSelectPreset).toHaveBeenCalledWith('thisMonth')

    const loading = await renderWithI18n({ ...baseProps, state: { status: 'loading' } })
    expect(loading.getByRole('progressbar')).toBeOnTheScreen()

    const accessTransition = await renderWithI18n({ ...baseProps, state: { status: 'access-transition' } })
    expect(accessTransition.toJSON()).toBeNull()
  })

  it('shows the export button', async () => {
    const view = await renderWithI18n({ ...baseProps, state: { status: 'loaded', report } })
    expect(view.getByRole('button', { name: 'Export CSV' })).toBeTruthy()
  })
})
