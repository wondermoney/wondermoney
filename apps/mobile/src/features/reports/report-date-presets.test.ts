import { isReportRangeAllowed, MAX_REPORT_RANGE_DAYS } from '@wondermoney/shared/report-range'

import { localCalendarDay } from '@/lib/dates/transaction-date'
import { inTimeZone } from '@/test/time-zone'

import {
  customReportDateRange,
  DEFAULT_REPORT_DATE_PRESET,
  formatReportDateRange,
  isCustomReportDatePreset,
  REPORT_DATE_PRESETS,
  ReportCustomRangeError,
  reportPresetDateRange,
  reportPresetKey,
} from './report-date-presets'

const now = new Date(2026, 7, 15) // 15 Aug 2026 (local)

describe('report date presets', () => {
  it('defaults to last3Months', () => {
    expect(DEFAULT_REPORT_DATE_PRESET).toBe('last3Months')
  })

  it('offers only the named periods, not a custom placeholder', () => {
    expect(REPORT_DATE_PRESETS).toEqual(['thisMonth', 'lastMonth', 'last3Months', 'last6Months', 'last12Months', 'allTime'])
  })

  it('computes thisMonth as the full current calendar month', () => {
    const range = reportPresetDateRange('thisMonth', now)
    expect(range.from).toEqual(new Date(2026, 7, 1, 0, 0, 0, 0))
    expect(range.to).toEqual(new Date(2026, 7, 31, 23, 59, 59, 999))
  })

  it('computes lastMonth as the full prior calendar month', () => {
    const range = reportPresetDateRange('lastMonth', now)
    expect(range.from).toEqual(new Date(2026, 6, 1, 0, 0, 0, 0))
    expect(range.to).toEqual(new Date(2026, 6, 31, 23, 59, 59, 999))
  })

  it('computes last3Months as a rolling window ending today', () => {
    const range = reportPresetDateRange('last3Months', now)
    expect(range.from).toEqual(new Date(2026, 4, 15, 0, 0, 0, 0))
    expect(range.to).toEqual(new Date(2026, 7, 15, 23, 59, 59, 999))
  })

  it('computes last6Months and last12Months as rolling windows', () => {
    expect(reportPresetDateRange('last6Months', now).from).toEqual(new Date(2026, 1, 15, 0, 0, 0, 0))
    expect(reportPresetDateRange('last12Months', now).from).toEqual(new Date(2025, 7, 15, 0, 0, 0, 0))
  })

  it('computes allTime as the longest range ending today that a report accepts', () => {
    const range = reportPresetDateRange('allTime', now)
    expect(range.from).toEqual(new Date(2026, 7, 15 - (MAX_REPORT_RANGE_DAYS - 1), 0, 0, 0, 0))
    expect(range.to).toEqual(new Date(2026, 7, 15, 23, 59, 59, 999))
  })

  it('handles year rollover across January', () => {
    const jan = new Date(2026, 0, 15)
    expect(reportPresetDateRange('lastMonth', jan).from).toEqual(new Date(2025, 11, 1, 0, 0, 0, 0))
  })

  it('keeps the previous month and rolling windows on their intended calendars at month end', () => {
    const marchEnd = new Date(2026, 2, 31, 12)
    const lastMonth = reportPresetDateRange('lastMonth', marchEnd)
    expect(lastMonth.from).toEqual(new Date(2026, 1, 1))
    expect(lastMonth.to).toEqual(new Date(2026, 1, 28, 23, 59, 59, 999))
    expect(reportPresetDateRange('last3Months', new Date(2026, 4, 31, 12)).from).toEqual(new Date(2026, 1, 28))
    expect(reportPresetDateRange('last12Months', new Date(2024, 1, 29, 12)).from).toEqual(new Date(2023, 1, 28))
  })

  it('falls back to the default preset for an unrecognized value', () => {
    expect(reportPresetDateRange('bogus' as never, now)).toEqual(reportPresetDateRange('last3Months', now))
  })
})

// `isReportRangeAllowed` is the rule the API's `reportFiltersSchema` runs: a range it refuses
// answers 400, which left every report on "All time" (then from 2000-01-01) in its error state.
describe.each(['Europe/Lisbon', 'America/New_York', 'Australia/Sydney'])('the allTime range in %s', (zone) => {
  inTimeZone(zone)

  it('is accepted by the API, whatever day it is', () => {
    for (let offset = 0; offset < 366; offset += 1) {
      const range = reportPresetDateRange('allTime', new Date(2026, 0, 1 + offset, 12))
      expect(isReportRangeAllowed(range.from.toISOString(), range.to.toISOString())).toBe(true)
      expect(range.from).toEqual(new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate()))
    }
  })
})

describe('a custom report date range', () => {
  inTimeZone('America/New_York')

  it('carries the chosen local days, start of the first to end of the last', () => {
    const custom = customReportDateRange('2026-08-03', '2026-08-17')
    expect(custom.kind).toBe('custom')
    expect(custom.from).toEqual(new Date(2026, 7, 3, 0, 0, 0, 0))
    expect(custom.to).toEqual(new Date(2026, 7, 17, 23, 59, 59, 999))
    expect(reportPresetDateRange(custom)).toEqual({ from: custom.from, to: custom.to })
  })

  it('is the custom value the picker and the label recognise', () => {
    const custom = customReportDateRange('2026-08-03', '2026-08-17')
    expect(isCustomReportDatePreset(custom)).toBe(true)
    expect(isCustomReportDatePreset('last3Months')).toBe(false)
    expect(reportPresetKey(custom)).toBe('custom')
    expect(reportPresetKey('last3Months')).toBe('last3Months')
  })

  it('rejects a start after the end with an order problem', () => {
    expect(() => customReportDateRange('2026-08-17', '2026-08-03')).toThrow(ReportCustomRangeError)
    try {
      customReportDateRange('2026-08-17', '2026-08-03')
    } catch (error) {
      expect(error).toBeInstanceOf(ReportCustomRangeError)
      expect((error as ReportCustomRangeError).problem).toBe('order')
    }
  })

  it('rejects an incomplete or unreal day', () => {
    expect(() => customReportDateRange(null, '2026-08-03')).toThrow(ReportCustomRangeError)
    try {
      customReportDateRange('2026-02-30', '2026-03-01')
    } catch (error) {
      expect((error as ReportCustomRangeError).problem).toBe('invalid')
    }
  })

  it('accepts the longest range the API does and refuses one a day longer as too long', () => {
    const longest = reportPresetDateRange('allTime', new Date(2026, 7, 15, 12))
    const dayBefore = new Date(longest.from.getFullYear(), longest.from.getMonth(), longest.from.getDate() - 1)
    expect(customReportDateRange(localCalendarDay(longest.from), '2026-08-15')).toMatchObject({ from: longest.from, to: longest.to })
    try {
      customReportDateRange(localCalendarDay(dayBefore), '2026-08-15')
      throw new Error('expected a refusal')
    } catch (error) {
      expect(error).toBeInstanceOf(ReportCustomRangeError)
      expect((error as ReportCustomRangeError).problem).toBe('tooLong')
    }
  })

  it('formats the label as the transactions range does', () => {
    const custom = customReportDateRange('2026-08-03', '2026-08-17')
    expect(formatReportDateRange(custom.from, custom.to, 'en-US')).toBe('Aug 3, 2026 – Aug 17, 2026')
  })
})
