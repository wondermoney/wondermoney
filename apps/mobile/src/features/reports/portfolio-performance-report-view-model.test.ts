import { mapPortfolioPerformanceReport } from './portfolio-performance-report-view-model'
import type { PortfolioPerformanceReportRow } from './reports-contract'

const row = (overrides: Partial<PortfolioPerformanceReportRow> = {}): PortfolioPerformanceReportRow => ({
  portfolioKey: '7',
  name: 'Long-term',
  currency: 'EUR',
  startValue: 1000,
  netContributions: 0,
  change: 100,
  changePercent: 10,
  dividends: 0,
  endValue: 1100,
  ...overrides,
})

describe('portfolio-performance report view model', () => {
  it('sorts rows by absolute change descending, regardless of sign, with unknown changes last', () => {
    const result = mapPortfolioPerformanceReport({
      data: [
        row({ portfolioKey: 'small', change: 0.5 }),
        row({ portfolioKey: 'unknown', change: null }),
        row({ portfolioKey: 'unchanged', change: 0 }),
        row({ portfolioKey: 'bigLoss', change: -200 }),
        row({ portfolioKey: 'medium', change: 50 }),
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.rows.map((r) => r.portfolioKey)).toEqual(['bigLoss', 'medium', 'small', 'unchanged', 'unknown'])
  })

  it('states the totals the API worked out from unrounded amounts', () => {
    const totals = { startValue: 2000.01, netContributions: 0, change: 199.99, changePercent: 10, dividends: 0, endValue: 2200, isComplete: true }
    const result = mapPortfolioPerformanceReport({ data: [row(), row({ portfolioKey: '8' })], generatedAt: '2026-08-11T00:00:00.000Z', totals })
    expect(result.totals).toEqual(totals)
    expect(result.aggregateChange).toBe(199.99)
  })

  it.each([
    { change: 33, currency: 'JPY', percent: 3.3, total: 66 },
    { change: 33.33, currency: 'EUR', percent: 3.33, total: 66.66 },
    { change: 33.333, currency: 'KWD', percent: 3.33, total: 66.666 },
  ])('adds $currency portfolios up in their decimals', ({ change, currency, percent, total }) => {
    const { aggregateChange, totals } = mapPortfolioPerformanceReport({ data: [row({ change, currency }), row({ change, currency, portfolioKey: '8' })], generatedAt: '2026-08-11T00:00:00.000Z' })
    expect(aggregateChange).toBe(total)
    expect(totals).toMatchObject({ change: total, changePercent: percent })
  })

  it('sums the change across portfolios exactly, since amounts are already in one shared currency server-side', () => {
    const result = mapPortfolioPerformanceReport({
      data: [row({ portfolioKey: 'a', change: 100.1 }), row({ portfolioKey: 'b', change: -30.2 })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.aggregateChange).toBe(69.9)
  })

  it('leaves the combined change unknown when any portfolio has no start value', () => {
    const result = mapPortfolioPerformanceReport({
      data: [row({ portfolioKey: 'a' }), row({ portfolioKey: 'b', startValue: null, change: null, changePercent: null })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.aggregateChange).toBeNull()
  })

  it('leaves contributions and dividends unknown when a portfolio\'s trades had no exchange rate', () => {
    const result = mapPortfolioPerformanceReport({
      data: [row({ portfolioKey: 'a', netContributions: 100, dividends: 5 }), row({ portfolioKey: 'b', netContributions: null, change: null, changePercent: null, dividends: null })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.totals).toMatchObject({ netContributions: null, dividends: null, change: null, changePercent: null, startValue: 2000 })
  })

  it('leaves the total end value unknown when a portfolio leaves out a holding with no current price', () => {
    const result = mapPortfolioPerformanceReport({
      data: [row({ portfolioKey: 'a', isComplete: true }), row({ portfolioKey: 'b', isComplete: false, endValue: 400, change: null, changePercent: null })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.totals).toMatchObject({ endValue: null, change: null, isComplete: false, startValue: 2000 })
  })

  it('passes generatedAt through and returns an empty list with a zero aggregate for no rows', () => {
    const result = mapPortfolioPerformanceReport({ data: [], generatedAt: '2026-08-11T00:00:00.000Z' })
    expect(result).toEqual({
      rows: [],
      generatedAt: '2026-08-11T00:00:00.000Z',
      aggregateChange: 0,
      totals: { startValue: 0, netContributions: 0, change: 0, changePercent: null, dividends: 0, endValue: 0, isComplete: true },
      hasPeriodReturns: false,
    })
  })

  it('shows the weighted returns only when the API sends them, keeping each row\'s own figures', () => {
    const withReturns = mapPortfolioPerformanceReport({
      data: [row({ portfolioKey: 'a', timeWeightedReturn: 4.5, moneyWeightedReturn: null, moneyWeightedReturnAnnualized: false, missingSnapshotDates: [] })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(withReturns.hasPeriodReturns).toBe(true)
    expect(withReturns.rows[0]).toMatchObject({ timeWeightedReturn: 4.5, moneyWeightedReturn: null })
    expect(mapPortfolioPerformanceReport({ data: [row()], generatedAt: '2026-08-11T00:00:00.000Z' }).hasPeriodReturns).toBe(false)
  })
})

it('rounds a household return at a half basis point symmetrically', () => {
  for (const sign of [1, -1]) {
    const result = mapPortfolioPerformanceReport({
      data: [row({ startValue: 200, change: sign * 0.03, endValue: 200 + sign * 0.03 })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.totals.changePercent).toBe(sign * 0.02)
  }
})
