import { inTimeZone } from '@/test/time-zone'

import { bankDayOf, ownDateRange, ownDateRefusal } from './own-date'

afterEach(() => jest.useRealTimers())

const at = (now: string) => jest.useFakeTimers({ now: new Date(now) })

it('takes 31 days either way from the bank’s date, and its own day', () => {
  at('2026-12-28T12:00:00.000Z')
  expect(ownDateRange('2026-06-15')).toEqual({ min: '2026-05-15', max: '2026-07-16' })
  expect(['2026-05-14', '2026-05-15', '2026-07-16', '2026-07-17'].map((day) => ownDateRefusal(day, '2026-06-15'))).toEqual(['tooFar', null, null, 'tooFar'])
})

it('stops at today, except for the day the bank itself gave', () => {
  at('2026-12-28T12:00:00.000Z')
  expect(ownDateRange('2026-12-20')).toEqual({ min: '2026-11-19', max: '2026-12-28' })
  expect(['2026-12-28', '2026-12-29'].map((day) => ownDateRefusal(day, '2026-12-20'))).toEqual([null, 'future'])
  expect(ownDateRefusal('2026-12-30', '2026-12-30')).toBeNull()
})

describe('west of UTC', () => {
  inTimeZone('America/New_York')

  it('reads the bank’s day, and only on a row that may have two dates', () => {
    expect(bankDayOf({ date: '2026-12-30T00:00:00.000Z', bankTransactionDate: '2027-01-02T00:00:00.000Z', ownDateEditable: true })).toBe('2027-01-02')
    expect(bankDayOf({ date: '2027-01-02T00:00:00.000Z', ownDateEditable: true })).toBe('2027-01-02')
    expect(bankDayOf({ date: '2027-01-02T00:00:00.000Z', ownDateEditable: false })).toBeNull()
    expect(bankDayOf({ date: '2027-01-02T00:00:00.000Z' })).toBeNull()
  })
})
