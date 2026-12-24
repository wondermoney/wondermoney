import { calendarDays, calendarRange, dayTotal, groupAgenda, monthKey, shiftMonth } from './recurring-calendar'
import type { RecurringAgendaEntry } from './recurring-view-model'

const entry = (overrides: Partial<RecurringAgendaEntry> = {}): RecurringAgendaEntry => ({
  key: 'series-1',
  name: 'Rent',
  date: '2026-03-05T00:00:00.000Z',
  day: '2026-03-05',
  amount: 20,
  currency: 'EUR',
  status: 'projected',
  ...overrides,
})

describe('recurring calendar', () => {
  it('shifts months across a year boundary', () => {
    expect(monthKey(new Date(2026, 2, 15))).toBe('2026-03')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  })

  it('fills six weeks from the Monday on or before the 1st', () => {
    const days = calendarDays('2026-03')
    expect(days).toHaveLength(42)
    expect([days[0], days[41]]).toEqual(['2026-02-23', '2026-04-05'])
  })

  it('includes the UTC days that can overlap either end of the grid', () => {
    expect(calendarRange('2026-03')).toEqual({ from: '2026-02-22', to: '2026-04-06' })
  })

  it('totals a day only when its payments share a currency and all have an amount', () => {
    expect(dayTotal([entry(), entry({ amount: 5.5 })])).toEqual({ amount: 25.5, currency: 'EUR' })
    expect(dayTotal([entry(), entry({ currency: 'USD' })])).toBeNull()
    expect(dayTotal([entry(), entry({ amount: null })])).toBeNull()
    expect(dayTotal([])).toBeNull()
  })

  it('groups entries by day, days and entries in date order', () => {
    const groups = groupAgenda([
      entry({ day: '2026-03-07', date: '2026-03-07T00:00:00.000Z', name: 'Gym', key: 'series-3' }),
      entry(),
      entry({ name: 'Internet', key: 'series-2' }),
    ])

    expect(groups.map((group) => group.day)).toEqual(['2026-03-05', '2026-03-07'])
    expect(groups[0]!.entries.map((item) => item.name)).toEqual(['Internet', 'Rent'])
  })
})
