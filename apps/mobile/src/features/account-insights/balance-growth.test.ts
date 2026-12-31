import { projectionAfter, toBalancePoints } from './balance-growth'

const line = (...days: [date: string, balance: number][]) => toBalancePoints(days.map(([date, balance]) => ({ balance, dailyAmount: 0, date })))
const forecast = (currency: string, ...days: [date: string, balance: number][]) => ({ currency, points: days.map(([date, balance]) => ({ balance, date })) })

// The cases web's `mergeForecastIntoChartData` is tested with.
describe('projectionAfter', () => {
  it('starts on the last recorded day and goes on to the last day of the forecast', () => {
    const projected = projectionAfter(line(['2026-03-01', 1000], ['2026-03-02', 950]), forecast('EUR', ['2026-03-02', 950], ['2026-03-03', 900], ['2026-03-04', 850]), 'EUR')
    expect(projected).toEqual(line(['2026-03-02', 950], ['2026-03-03', 900], ['2026-03-04', 850]))
  })

  it('keeps the balances as the API sent them, below zero and in currencies with none or three decimals', () => {
    expect(projectionAfter(line(['2026-03-01', 35]), forecast('JPY', ['2026-03-01', 25], ['2026-03-02', -5]), 'JPY').map((point) => point.balance)).toEqual([25, -5])
    expect(projectionAfter(line(['2026-03-01', 10.125]), forecast('KWD', ['2026-03-01', 10.125], ['2026-03-02', -0.375]), 'KWD').map((point) => point.balance)).toEqual([10.125, -0.375])
  })

  it('projects nothing in another currency than the chart', () => {
    expect(projectionAfter(line(['2026-03-01', 1000]), forecast('USD', ['2026-03-01', 1100], ['2026-03-02', 900]), 'EUR')).toEqual([])
  })

  it('projects nothing without a forecast, without a day after the line, or without a line', () => {
    const past = line(['2026-03-01', 1000], ['2026-03-02', 950])
    expect(projectionAfter(past, null, 'EUR')).toEqual([])
    expect(projectionAfter(past, forecast('EUR'), 'EUR')).toEqual([])
    expect(projectionAfter(past, forecast('EUR', ['2026-03-01', 980], ['2026-03-02', 950]), 'EUR')).toEqual([])
    expect(projectionAfter([], forecast('EUR', ['2026-03-02', 950], ['2026-03-03', 900]), 'EUR')).toEqual([])
  })

  it('leaves out the forecast days the line already has, where the device is a day ahead of the server', () => {
    expect(projectionAfter(line(['2026-03-03', 950]), forecast('EUR', ['2026-03-02', 980], ['2026-03-04', 900]), 'EUR')).toEqual(line(['2026-03-04', 900]))
  })
})
