import { reportPriorPeriodFilters } from './report-prior-period'

describe('reportPriorPeriodFilters', () => {
  it('shifts the date range back by its own length, preserving other filters', () => {
    const filters = {
      fromDate: new Date(2026, 6, 1).toISOString(),
      toDate: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString(),
      accountKeys: ['a1'],
      currencyKey: 'EUR',
    }
    const prior = reportPriorPeriodFilters(filters)
    expect(prior.fromDate).toBe(new Date(2026, 4, 31).toISOString())
    expect(prior.toDate).toBe(new Date(2026, 5, 30, 23, 59, 59, 999).toISOString())
    expect(prior.accountKeys).toEqual(['a1'])
    expect(prior.currencyKey).toBe('EUR')
  })

  it('compares a day that changes clocks with the previous whole day', () => {
    const prior = reportPriorPeriodFilters({
      fromDate: new Date(2026, 2, 29).toISOString(),
      toDate: new Date(2026, 2, 29, 23, 59, 59, 999).toISOString(),
    })
    expect(prior.fromDate).toBe(new Date(2026, 2, 28).toISOString())
    expect(prior.toDate).toBe(new Date(2026, 2, 28, 23, 59, 59, 999).toISOString())
  })

  it('keeps the same number of inclusive instants for a partial-day range', () => {
    const filters = { fromDate: '2026-08-05T12:00:00.000Z', toDate: '2026-08-11T12:00:00.000Z' }
    const prior = reportPriorPeriodFilters(filters)
    expect(prior.toDate).toBe('2026-08-05T11:59:59.999Z')
    expect(prior.fromDate).toBe('2026-07-30T11:59:59.999Z')
  })
})
