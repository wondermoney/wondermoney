/**
 * Mirrors web's date-range preset math (components/reports/filters/useReportFilters.ts) without
 * pulling in date-fns — mobile has no existing dependency on it, and this is plain calendar
 * arithmetic in the device's local timezone, matching web's use of the browser's local timezone.
 */
import { earliestReportRangeStart, isReportRangeAllowed, MAX_REPORT_RANGE_DAYS } from '@wondermoney/shared/report-range'

import { LocalDayRangeError, localDayRange } from '@/lib/dates/transaction-date'

/** The named periods the picker offers; `custom` is the range the person picks instead. */
export type ReportDatePresetName = 'thisMonth' | 'lastMonth' | 'last3Months' | 'last6Months' | 'last12Months' | 'allTime'

/** A range of whole local days picked by hand, carrying the days it covers. */
export type ReportCustomDateRange = Readonly<{ kind: 'custom'; from: Date; to: Date }>

export type ReportDatePreset = ReportDatePresetName | ReportCustomDateRange

export const REPORT_DATE_PRESETS: readonly ReportDatePresetName[] = ['thisMonth', 'lastMonth', 'last3Months', 'last6Months', 'last12Months', 'allTime']

export const DEFAULT_REPORT_DATE_PRESET: ReportDatePresetName = 'last3Months'

/** The longest custom range, in whole years, as the refusal words it. */
export const REPORT_MAX_RANGE_YEARS = Math.floor(MAX_REPORT_RANGE_DAYS / 366)

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999)
const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0)
const endOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999)
function subMonths(date: Date, months: number): Date {
  const first = new Date(date.getFullYear(), date.getMonth() - months, 1)
  const lastDay = endOfMonth(first).getDate()
  first.setDate(Math.min(date.getDate(), lastDay))
  return first
}

export function isCustomReportDatePreset(preset: ReportDatePreset): preset is ReportCustomDateRange {
  return typeof preset !== 'string'
}

/** The picker's own key for a selection: the preset name, or `custom` for a hand-picked range. */
export function reportPresetKey(preset: ReportDatePreset): ReportDatePresetName | 'custom' {
  return typeof preset === 'string' ? preset : 'custom'
}

export function reportPresetDateRange(preset: ReportDatePreset, now: Date = new Date()): Readonly<{ from: Date; to: Date }> {
  if (isCustomReportDatePreset(preset)) {
    return { from: startOfDay(preset.from), to: endOfDay(preset.to) }
  }
  switch (preset) {
    case 'thisMonth':
      return { from: startOfMonth(now), to: endOfMonth(now) }
    case 'lastMonth':
      return { from: startOfMonth(subMonths(now, 1)), to: endOfMonth(subMonths(now, 1)) }
    case 'last3Months':
      return { from: startOfDay(subMonths(now, 3)), to: endOfDay(now) }
    case 'last6Months':
      return { from: startOfDay(subMonths(now, 6)), to: endOfDay(now) }
    case 'last12Months':
      return { from: startOfDay(subMonths(now, 12)), to: endOfDay(now) }
    case 'allTime': {
      // The longest range ending today that the API accepts (`MAX_REPORT_RANGE_DAYS`): from the
      // start of the day `MAX_REPORT_RANGE_DAYS - 1` days ago to the end of today.
      const to = endOfDay(now)
      return { from: earliestReportRangeStart(to), to }
    }
    default:
      return reportPresetDateRange(DEFAULT_REPORT_DATE_PRESET, now)
  }
}

/**
 * Why a hand-picked range was refused: a field is empty, a day is not real, the start is after
 * the end, or the range is longer than a report accepts (`MAX_REPORT_RANGE_DAYS`).
 */
export type ReportCustomRangeProblem = 'incomplete' | 'invalid' | 'order' | 'tooLong'

export class ReportCustomRangeError extends Error {
  constructor(readonly problem: ReportCustomRangeProblem) {
    super(problem)
    this.name = 'ReportCustomRangeError'
  }
}

/**
 * The custom preset for two `YYYY-MM-DD` days, the same whole-local-day rule the transactions
 * screen applies ({@link localDayRange}): the start is the first instant of its day, the end the
 * last instant of its day. A start after the end is refused rather than silently swapped, and a
 * range the API would refuse as too long is refused here, with its own message.
 */
export function customReportDateRange(fromDay: string | null, toDay: string | null): ReportCustomDateRange {
  if (!fromDay || !toDay) throw new ReportCustomRangeError('incomplete')
  let range: { fromDate: string; toDate: string }
  try {
    range = localDayRange(fromDay, toDay)
  } catch (error) {
    throw new ReportCustomRangeError(error instanceof LocalDayRangeError && error.problem === 'order' ? 'order' : 'invalid')
  }
  if (!isReportRangeAllowed(range.fromDate, range.toDate)) throw new ReportCustomRangeError('tooLong')
  return Object.freeze({ kind: 'custom', from: new Date(range.fromDate), to: new Date(range.toDate) })
}

/**
 * The chosen days as the filter label, worded as the transactions range is
 * (`formatRange` in transactions-date-range.ts): "Aug 3, 2026 – Aug 17, 2026".
 */
export function formatReportDateRange(from: Date, to: Date, locale: string): string {
  const format = (value: Date) => {
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(value)
    } catch {
      return value.toISOString().slice(0, 10)
    }
  }
  return `${format(from)} – ${format(to)}`
}
