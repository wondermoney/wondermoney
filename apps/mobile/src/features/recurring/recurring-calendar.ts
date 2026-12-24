import type { RecurringAgendaEntry } from './recurring-view-model'

const MONTH_PATTERN = /^(\d{4})-(\d{2})$/
const pad = (value: number) => String(value).padStart(2, '0')

export type RecurringAgendaGroup = Readonly<{
  day: string
  entries: readonly RecurringAgendaEntry[]
}>

/** The `YYYY-MM` key of a date, in the device's calendar. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
}

/** The `YYYY-MM` key `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthIndex] = monthParts(month)
  return monthKey(new Date(year, monthIndex + delta, 1))
}

/** Six weeks, so the grid's height never jumps between months. */
const CALENDAR_CELL_COUNT = 42

/** The days (`YYYY-MM-DD`) of a month's grid, Monday first, with the neighbouring months' days that fill its first and last weeks. */
export function calendarDays(month: string): string[] {
  const [year, monthIndex] = monthParts(month)
  // getDay(): Sunday is 0. Shift so Monday is 0.
  const leading = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  return Array.from({ length: CALENDAR_CELL_COUNT }, (_, index) => dayKey(new Date(year, monthIndex, 1 - leading + index)))
}

/** The seven weekday headings, Monday first. */
export function weekdayLabels(locale: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  // 1 January 2024 was a Monday.
  return Array.from({ length: 7 }, (_, index) => format.format(new Date(2024, 0, 1 + index)))
}

/** The grid's days plus the UTC days that can overlap either end of it in the device calendar. */
export function calendarRange(month: string): Readonly<{ from: string; to: string }> {
  const [year, monthIndex] = monthParts(month)
  const leading = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  return Object.freeze({ from: dayKey(new Date(year, monthIndex, -leading)), to: dayKey(new Date(year, monthIndex, 1 - leading + CALENDAR_CELL_COUNT)) })
}

/** A day's total when every payment has an amount in the same currency, else null. */
export function dayTotal(entries: readonly RecurringAgendaEntry[]): Readonly<{ amount: number; currency: string }> | null {
  const currency = entries[0]?.currency
  if (!currency) return null
  let amount = 0
  for (const entry of entries) {
    if (entry.amount === null || entry.currency !== currency) return null
    amount += entry.amount
  }
  return { amount, currency }
}

/** Agenda entries grouped by day, days and entries in date order. */
export function groupAgenda(entries: readonly RecurringAgendaEntry[]): RecurringAgendaGroup[] {
  const grouped = new Map<string, RecurringAgendaEntry[]>()
  for (const entry of entries) {
    const list = grouped.get(entry.day) ?? []
    list.push(entry)
    grouped.set(entry.day, list)
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([day, list]) => ({
      day,
      entries: [...list].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
    }))
}

/** The `YYYY-MM-DD` key of a date, in the device's calendar. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function monthParts(month: string): [number, number] {
  const match = MONTH_PATTERN.exec(month)
  if (!match) throw new Error(`Expected a YYYY-MM month, received "${month}"`)
  return [Number(match[1]), Number(match[2]) - 1]
}
