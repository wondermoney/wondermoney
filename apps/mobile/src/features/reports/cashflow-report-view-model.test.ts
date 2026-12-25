import { mapCashflowReport } from './cashflow-report-view-model'

const point = (month: string, income: number, expenses: number) => ({ month, income, expenses, net: income - expenses })

describe('cashflow report view model', () => {
  it('excludes months outside the viewer’s filter from the chart and its average', () => {
    const result = mapCashflowReport({
      data: [point('2026-05-01', 900, 0), point('2026-06-01', 200, 0), point('2026-07-01', 400, 0), point('2026-08-01', 1000, 0)],
    }, { fromDate: '2026-06-15T12:00:00Z', toDate: '2026-07-21T12:00:00Z' })
    expect(result.months).toEqual(['2026-06-01', '2026-07-01'])
    expect(result.trailingNetAverage).toBe(300)
  })

  it('states the totals the API worked out, unless a month it counted is not shown', () => {
    const data = [point('2026-06-01', 100.04, 0.04), point('2026-07-01', 100.04, 0.01)]
    const totals = { income: 200.09, expenses: 0.06, net: 200.03 }
    const july = { fromDate: '2026-07-01T12:00:00Z', toDate: '2026-07-21T12:00:00Z' }
    expect(mapCashflowReport({ data, totals }).totals).toEqual(totals)
    expect(mapCashflowReport({ data, totals }, july).totals).toMatchObject({ income: 100.04, expenses: 0.01 })
    expect(mapCashflowReport({ data: data.slice(1) }).totals).toMatchObject({ income: 100.04, expenses: 0.01 })
  })

  it('maps points to indexed series coordinates and collects their months', () => {
    const result = mapCashflowReport({ data: [point('2026-06-01', 1000, 600), point('2026-07-01', 1200, 700)] })
    expect(result.points).toEqual([{ x: 0, income: 1000, expenses: 600, net: 400 }, { x: 1, income: 1200, expenses: 700, net: 500 }])
    expect(result.months).toEqual(['2026-06-01', '2026-07-01'])
  })

  it('averages the amounts before rounding', () => {
    const data = ['2026-05-01', '2026-06-01', '2026-07-01'].map((month) => ({ ...point(month, 100, 0), exactNet: 100.004 }))
    expect(mapCashflowReport({ data }).trailingNetAverage).toBe(100.004)
  })

  it('averages net across the trailing 3 months when there are more than 3', () => {
    const result = mapCashflowReport({
      data: [point('2026-04-01', 1000, 1000), point('2026-05-01', 1000, 700), point('2026-06-01', 1000, 800), point('2026-07-01', 1000, 900)],
    })
    // trailing 3: May(300) + Jun(200) + Jul(100) = 600 / 3 = 200. April is excluded.
    expect(result.trailingNetAverage).toBe(200)
  })

  it('leaves a gap between reported months and preserves a recorded zero', () => {
    const result = mapCashflowReport({ data: [point('2026-05-01', 100, 100), point('2026-07-01', 200, 0)] })
    expect(result.months.map((month) => month.slice(0, 7))).toEqual(['2026-05', '2026-06', '2026-07'])
    expect(result.points).toEqual([
      { x: 0, income: 100, expenses: 100, net: 0 },
      { x: 1, income: null, expenses: null, net: null },
      { x: 2, income: 200, expenses: 0, net: 200 },
    ])
    expect(result.trailingNetAverage).toBe(100)
  })

  it('averages across fewer than 3 months when that is all there is', () => {
    const result = mapCashflowReport({ data: [point('2026-07-01', 1000, 800)] })
    expect(result.trailingNetAverage).toBe(200)
  })

  it('returns a zero average for no data', () => {
    expect(mapCashflowReport({ data: [] }).trailingNetAverage).toBe(0)
  })

  it('totals the months inside the period and names the ones cut short', () => {
    const result = mapCashflowReport(
      { data: [point('2026-05-01', 900, 0), point('2026-06-01', 200, 50), point('2026-07-01', 400, 100)] },
      { fromDate: '2026-06-15T12:00:00Z', toDate: '2026-07-31T23:59:59.999Z' },
      new Date('2026-09-15T12:00:00Z'),
    )
    expect(result.totals).toEqual({ income: 600, expenses: 150, net: 450 })
    expect(result.partialMonths[0]).toEqual({ month: '2026-06-01', current: false })
  })
})
