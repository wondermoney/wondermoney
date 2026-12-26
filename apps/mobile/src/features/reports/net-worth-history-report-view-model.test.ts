import { mapNetWorthHistoryReport } from './net-worth-history-report-view-model'

const point = (date: string, netWorth: number, assets = netWorth, liabilities = 0) => ({
  date, netWorth, breakdown: { assets, liabilities },
})

describe('net-worth history report view model', () => {
  it('maps points to indexed chart coordinates and collects their dates', () => {
    const result = mapNetWorthHistoryReport({ data: [point('2026-06-01', 1000), point('2026-07-01', 1200)] })
    expect(result.points).toEqual([{ x: 0, value: 1000 }, { x: 1, value: 1200 }])
    expect(result.dates).toEqual(['2026-06-01', '2026-07-01'])
  })

  it('computes the delta and percent between the two most recent points', () => {
    const result = mapNetWorthHistoryReport({ data: [point('2026-06-01', 1000), point('2026-07-01', 1200)] })
    expect(result.trend).toEqual({ delta: 200, percent: 20 })
  })

  it('uses the last point in each month for the chart and the month-over-month change', () => {
    const result = mapNetWorthHistoryReport({ data: [
      point('2026-06-01', 900),
      point('2026-06-01', 1000),
      point('2026-07-01', 1250),
      point('2026-07-01', 1200, 1500, 300),
    ] })
    expect(result.points).toEqual([{ x: 0, value: 1000 }, { x: 1, value: 1200 }])
    expect(result.trend).toEqual({ delta: 200, percent: 20 })
    expect(result.latestBreakdown).toEqual({ assets: 1500, liabilities: 300 })
  })

  it('states no change into or out of a month known only in part', () => {
    const [june, july, august] = [point('2026-06-01', 1000), { ...point('2026-07-01', 1200), isComplete: false }, point('2026-08-01', 21_200)]
    expect(mapNetWorthHistoryReport({ data: [june, july] })).toMatchObject({ points: [{ value: 1000 }, { value: 1200 }], trend: null })
    expect(mapNetWorthHistoryReport({ data: [july, august] }).trend).toBeNull()
  })

  it('treats fewer than two points as no trend', () => {
    expect(mapNetWorthHistoryReport({ data: [] }).trend).toBeNull()
    expect(mapNetWorthHistoryReport({ data: [point('2026-06-01', 1000)] }).trend).toBeNull()
  })

  it('withholds the percentage when the previous value was zero rather than calling it 0%', () => {
    const result = mapNetWorthHistoryReport({ data: [point('2026-06-01', 0), point('2026-07-01', 500)] })
    expect(result.trend).toEqual({ delta: 500, percent: null })
  })

  it('exposes the latest breakdown, or null with no points', () => {
    const result = mapNetWorthHistoryReport({ data: [point('2026-06-01', 1000, 1200, 200), point('2026-07-01', 1200, 1500, 300)] })
    expect(result.latestBreakdown).toEqual({ assets: 1500, liabilities: 300 })
    expect(mapNetWorthHistoryReport({ data: [] }).latestBreakdown).toBeNull()
  })

  it('has no figure for a total of which nothing is known', () => {
    const latest = { ...point('2026-07-01', -300, 0, 300), isComplete: false, unknownTotals: ['assets'] }
    expect(mapNetWorthHistoryReport({ data: [latest] }).latestBreakdown).toEqual({ assets: null, liabilities: 300 })
  })

  it('keeps every month of a range longer than a year', () => {
    const months = Array.from({ length: 25 }, (_, index) => new Date(Date.UTC(2024, 11 + index, 1)).toISOString().slice(0, 10))
    const result = mapNetWorthHistoryReport({ data: months.map((date, index) => point(date, index)) })
    expect(result.points).toHaveLength(25)
    expect(result.dates[0]).toBe('2024-12-01')
    expect(result.dates.at(-1)).toBe('2026-12-01')
  })
})

it('keeps a five-cent movement on 100 at the tenth-percent rounding boundary', () => {
  const result = mapNetWorthHistoryReport({ data: [point('2026-06-01', 100), point('2026-07-01', 100.05)] })
  expect(result.trend).toEqual({ delta: 0.05, percent: 0.1 })
})

it('states a dinar trend to the fils', () => {
  const data = [point('2026-06-01', 100.001), point('2026-07-01', 100.004)]
  expect(mapNetWorthHistoryReport({ currencyCode: 'KWD', data }).trend).toMatchObject({ delta: 0.003 })
})
