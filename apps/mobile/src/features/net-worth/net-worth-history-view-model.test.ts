import type { NetWorthHistorySummaryDto } from './net-worth-contract'
import { incompleteMonths, mapNetWorthHistory } from './net-worth-history-view-model'

const point = (date: string, total: number | null, isComplete = true) => ({
  date, totalNetWorth: total, accountsTotal: total, portfoliosTotal: 0, loansTotal: 0, isComplete,
})

describe('mapNetWorthHistory', () => {
  it('states no change across a month in which nothing is known, and never treats null as zero', () => {
    const summary: NetWorthHistorySummaryDto = {
      currencyCode: 'EUR',
      granularity: 'monthly',
      readiness: 'ready',
      points: [point('2026-01-01', 1000), point('2026-02-01', null, false), point('2026-03-01', 1500), point('2026-04-01', 1700)],
    }
    const vm = mapNetWorthHistory(summary)
    expect(vm.points.map((p) => p.change)).toEqual([null, null, null, 200])
    expect(vm.stats.netChange).toBeNull()
    expect(vm.points[1].value).toBeNull()
    expect(vm.points[1].isComplete).toBe(false)
  })

  it('derives stats only from resolved points', () => {
    const summary: NetWorthHistorySummaryDto = {
      currencyCode: 'USD',
      granularity: 'monthly',
      readiness: 'ready',
      points: [point('2026-01-01', 800), point('2026-02-01', 1200), point('2026-03-01', 600), point('2026-04-01', null, false)],
    }
    const vm = mapNetWorthHistory(summary)
    expect(vm.stats).toEqual({ earliest: 800, earliestDate: '2026-01-01', latest: 600, high: 1200, low: 600, netChange: -200 })
  })

  it('shows what is known of a month, and compares only complete ones', () => {
    const summary: NetWorthHistorySummaryDto = {
      currencyCode: 'EUR',
      granularity: 'monthly',
      readiness: 'ready',
      points: [point('2026-05-31', 900), point('2026-06-30', 1000), point('2026-07-02', 200, false)],
    }

    const vm = mapNetWorthHistory(summary)
    expect(vm.points[2]).toMatchObject({ change: null, isComplete: false, value: 200 })
    expect(vm.stats).toEqual({ earliest: 900, earliestDate: '2026-05-31', latest: 200, high: 1000, low: 900, netChange: null })
  })

  it('does not call a portfolio\'s first price a gain', () => {
    const vm = mapNetWorthHistory({
      currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready',
      points: [point('2026-05-31', 3000, false), point('2026-06-30', 4000, false), point('2026-07-31', 25_000), point('2026-08-31', 26_000)],
    })
    expect(vm.points.map((p) => [p.value, p.change])).toEqual([[3000, null], [4000, null], [25_000, null], [26_000, 1000]])
    expect(vm.stats).toEqual({ earliest: 25_000, earliestDate: '2026-07-31', latest: 26_000, high: 26_000, low: 25_000, netChange: 1000 })
  })

  it('states no net change across a month known only in part', () => {
    const vm = mapNetWorthHistory({
      currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready',
      points: [point('2026-05-31', 3000), point('2026-06-30', 4000, false), point('2026-07-31', 25_000)],
    })
    expect(vm.points.map((p) => p.change)).toEqual([null, null, null])
    expect(vm.stats).toMatchObject({ earliest: 3000, latest: 25_000, netChange: null })
  })

  it('closes a month on its last complete day, else on the last one known in part', () => {
    const vm = mapNetWorthHistory({
      currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready',
      points: [point('2026-05-03', 900), point('2026-05-31', 100, false), point('2026-06-03', 150, false), point('2026-06-20', 160, false), point('2026-06-30', null, false)],
    })
    expect(vm.points.map((p) => [p.date, p.value, p.isComplete])).toEqual([['2026-05-03', 900, false], ['2026-06-20', 160, false]])
  })

  it('marks a month incomplete when something added later in it has no value, so its first price is no gain', () => {
    const vm = mapNetWorthHistory({
      currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready',
      points: [point('2026-11-03', 3000), point('2026-11-20', 3000, false), point('2026-11-30', 3000, false), point('2026-12-20', 23_000)],
    })
    expect(vm.points.map((p) => [p.date, p.value, p.isComplete, p.change])).toEqual([['2026-11-03', 3000, false, null], ['2026-12-20', 23_000, true, null]])
    expect(vm.stats.netChange).toBeNull()
  })

  it('yields null stats when nothing is resolved', () => {
    const summary: NetWorthHistorySummaryDto = {
      currencyCode: 'GBP', granularity: 'monthly', readiness: 'empty',
      points: [point('2026-01-01', null, false), point('2026-02-01', null, false)],
    }
    const vm = mapNetWorthHistory(summary)
    expect(vm.stats).toEqual({ earliest: null, earliestDate: null, latest: null, high: null, low: null, netChange: null })
    expect(vm.readiness).toBe('empty')
  })

  it('keeps one point per month, the last one, when the server sends daily points', () => {
    const summary: NetWorthHistorySummaryDto = {
      currencyCode: 'EUR', granularity: 'monthly', readiness: 'ready',
      points: [point('2026-05-31', 900), point('2026-06-03', 950), point('2026-06-17', 1000), point('2026-06-30', 1100), point('2026-07-02', 1200)],
    }
    const vm = mapNetWorthHistory(summary)
    expect(vm.points.map((p) => p.date)).toEqual(['2026-05-31', '2026-06-30', '2026-07-02'])
    expect(vm.points.map((p) => p.change)).toEqual([null, 200, 100])
  })
})

describe('incompleteMonths', () => {
  it('joins neighbours, and not across a month with nothing known', () => {
    const month = (key: string, isComplete: boolean) => ({ date: `${key}-01`, isComplete })
    expect(incompleteMonths([month('2026-07', true), month('2026-08', false), month('2026-10', false), month('2026-11', false), month('2027-01', true)], 'en')).toBe('Aug 2026, Oct 2026 – Nov 2026')
    expect(incompleteMonths([month('2026-07', true), { date: '2026-08-01' }], 'en')).toBeNull()
  })
})
