/**
 * Transaction dates as the API stores them, read on the device's calendar.
 *
 * A bank booking carries a date and no time. The API stores it at **UTC midnight** of that date;
 * anything with a real time (a manual entry, a receipt) is stored at its instant. The API reads a
 * `transactionDate` at exactly UTC midnight as date-only and counts it on that calendar day for
 * every viewer, whatever their time zone. This file is the same rule on the device, so a booking
 * is shown on the day the filters count it on: formatting UTC midnight in local time would put a
 * 1 August booking on 31 July for anyone west of UTC.
 */

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** Whether a transaction date from the API is a date with no time (exactly UTC midnight). */
export function isDateOnlyTransactionDate(value: string | Date): boolean {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return false
  return date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
}

/**
 * The `Date` to show a transaction date with, in local time: local midnight of its own date for a
 * date-only booking (so any local formatting, month or year check reads that date), its instant
 * otherwise. An invalid date for a value that is not one.
 */
export function transactionDisplayDate(value: string | Date): Date {
  const date = new Date(value)
  if (!isDateOnlyTransactionDate(date)) return date
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/**
 * The last instant a transaction date covers, in local time: the end of its own day for a
 * date-only booking, its instant otherwise. For "still to come" checks, so a payment expected on
 * a date stays upcoming all that day. An invalid date for a value that is not one.
 */
export function transactionDateEnd(value: string | Date): Date {
  const date = transactionDisplayDate(value)
  if (isDateOnlyTransactionDate(value)) date.setHours(23, 59, 59, 999)
  return date
}

/**
 * A transaction date in `locale` (`dateStyle: 'medium'` by default): its own date for a date-only
 * booking, the local day otherwise. A value that is not a date comes back as it is.
 */
export function formatTransactionDate(value: string, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  const date = transactionDisplayDate(value)
  if (Number.isNaN(date.getTime())) return value
  try {
    return new Intl.DateTimeFormat(locale, options).format(date)
  } catch {
    return localCalendarDay(date)
  }
}

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * The `transactionDate` to send for an entry of `day` (`YYYY-MM-DD`): the date with no time, as a
 * bank booking and an edited entry are stored, so it counts on that day in every time zone.
 * `null` for a day that is not on the calendar.
 */
export function dateOnlyTransactionDate(day: string): string | null {
  const instant = DAY_PATTERN.test(day) ? new Date(`${day}T00:00:00.000Z`) : null
  if (!instant || Number.isNaN(instant.getTime())) return null
  const iso = instant.toISOString()
  return iso.slice(0, 10) === day ? iso : null
}

/** The local calendar day (`YYYY-MM-DD`) a transaction date falls on: its own date when it is date-only. */
export function localCalendarDay(value: string | Date): string {
  const date = transactionDisplayDate(value)
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value.slice(0, 10) : ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function localDay(day: string, end: boolean): Date | null {
  const match = DAY_PATTERN.exec(day)
  if (!match) return null
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const value = end ? new Date(year, month, date, 23, 59, 59, 999) : new Date(year, month, date, 0, 0, 0, 0)
  return value.getFullYear() === year && value.getMonth() === month && value.getDate() === date ? value : null
}

/** Which part of a {@link localDayRange} the caller got wrong. */
export type LocalDayRangeProblem = 'format' | 'invalid-from' | 'invalid-to' | 'order'

/** A rejected {@link localDayRange}: `problem` says which part, `message` is the sentence to show. */
export class LocalDayRangeError extends Error {
  constructor(readonly problem: LocalDayRangeProblem, message: string) {
    super(message)
    this.name = 'LocalDayRangeError'
  }
}

/**
 * A range of whole local calendar days (`YYYY-MM-DD`, both included) as the first and last
 * instant, the form the transaction endpoints take with the device's time zone.
 */
export function localDayRange(fromDay: string, toDay: string): Readonly<{ fromDate: string; toDate: string }> {
  if (!DAY_PATTERN.test(fromDay) || !DAY_PATTERN.test(toDay)) throw new LocalDayRangeError('format', 'Enter both dates as YYYY-MM-DD.')
  const from = localDay(fromDay, false)
  if (!from) throw new LocalDayRangeError('invalid-from', 'The start date is not a real calendar date.')
  const to = localDay(toDay, true)
  if (!to) throw new LocalDayRangeError('invalid-to', 'The end date is not a real calendar date.')
  if (from.getTime() > to.getTime()) throw new LocalDayRangeError('order', 'The start date must not be after the end date.')
  return Object.freeze({ fromDate: from.toISOString(), toDate: to.toISOString() })
}

/** A named IANA zone (`Europe/Lisbon`, `UTC`, `Etc/GMT+1`), as web accepts it: not an offset. */
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_+-]+)*$/

/** `value` when it is a time zone this device knows, else `undefined`: a link can carry anything. */
export function supportedTimeZone(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return value
  } catch {
    return undefined
  }
}

/** The calendar day (`YYYY-MM-DD`) a range's bound falls on, in the zone the range was counted in. */
export function rangeBoundDay(bound: string, timeZone: string | undefined): string {
  if (!timeZone) return localCalendarDay(bound)
  const parts = new Intl.DateTimeFormat('en-US', { day: '2-digit', month: '2-digit', timeZone, year: 'numeric' }).formatToParts(new Date(bound))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((candidate) => candidate.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/**
 * The device's IANA time zone, the calendar ranges are picked in. Sent with a range so the API
 * counts a date-only booking on the same calendar days. `undefined` when the runtime cannot name
 * one, or answers with an offset (`GMT+01:00`), which the API refuses: it then compares every row
 * as an instant.
 */
export function deviceTimeZone(): string | undefined {
  try {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
    return ZONE_NAME.test(timeZone) ? supportedTimeZone(timeZone) : undefined
  } catch {
    return undefined
  }
}

/**
 * `endpoint` with the device's time zone, for a request about loans, net worth or an asset a loan is
 * secured against. The API reads the days of a loan's repayments on the calendar it names, so all of
 * them send it, or two screens could show two balances for one loan.
 */
export function onDeviceCalendar<Endpoint extends Readonly<{ path: string }>>(endpoint: Endpoint): Endpoint {
  const timeZone = deviceTimeZone()
  if (!timeZone) return endpoint
  return { ...endpoint, path: `${endpoint.path}${endpoint.path.includes('?') ? '&' : '?'}timezone=${encodeURIComponent(timeZone)}` }
}

/** `queryKey` of an {@link onDeviceCalendar} answer: another zone's is another answer. A prefix still finds it. */
export function deviceCalendarKey(queryKey: readonly unknown[]): readonly unknown[] {
  const timeZone = deviceTimeZone()
  return timeZone ? [...queryKey, { timeZone }] : queryKey
}
