import { localCalendarDay } from '@/lib/dates/transaction-date'

import type { MatchTransactionDto } from './transaction-match-contract'
import type { TransactionViewModel } from './transactions-view-model'

/**
 * A person's own date on a transaction the bank sent. Mirrors the API's limit: at most this many days
 * from the bank's date, either way, and never in the future.
 */
export const OWN_DATE_LIMIT_DAYS = 31

const today = () => localCalendarDay(new Date())

/** The calendar day `days` after `day`, both `YYYY-MM-DD`. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** The bank's day of a row that has one beside its own date, or could have; null for any other row. */
export function bankDayOf(row: Pick<TransactionViewModel, 'bankTransactionDate' | 'date' | 'ownDateEditable'>): string | null {
  return row.ownDateEditable ? localCalendarDay(row.bankTransactionDate ?? row.date) : null
}

/** The day of a row whose date a person may change, typed or the bank's; null when it is fixed. */
export function editableDayOf(row: Pick<TransactionViewModel, 'date' | 'dateEditable' | 'ownDateEditable'>): string | null {
  return row.dateEditable || row.ownDateEditable ? localCalendarDay(row.date) : null
}

/** The first and last day a row the bank dated `bankDay` may be given. */
export function ownDateRange(bankDay: string): Readonly<{ max: string; min: string }> {
  const last = addDays(bankDay, OWN_DATE_LIMIT_DAYS)
  return { max: last < today() ? last : today(), min: addDays(bankDay, -OWN_DATE_LIMIT_DAYS) }
}

/** Why `day` can't be the date of a row the bank dated `bankDay`; its own day always can. */
export function ownDateRefusal(day: string, bankDay: string): 'future' | 'tooFar' | null {
  if (day === bankDay) return null
  if (day < addDays(bankDay, -OWN_DATE_LIMIT_DAYS) || day > addDays(bankDay, OWN_DATE_LIMIT_DAYS)) return 'tooFar'
  return day > today() ? 'future' : null
}

/** Why the day in the editor can't be saved over the row's; the day it already has is no change. */
export function dateDraftRefusal(row: TransactionViewModel, draft: string | null): 'future' | 'tooFar' | null {
  const bankDay = bankDayOf(row)
  return draft === null || bankDay === null || draft === editableDayOf(row) ? null : ownDateRefusal(draft, bankDay)
}

/**
 * The date an entry has once matched with the bank's transaction: the one typed, when a person could
 * choose it beside the bank's own date; otherwise, and for an imported entry, the one the bank's
 * transaction shows, which may be a date a person chose for it.
 */
export function dateAfterMatch(
  entered: Pick<TransactionViewModel, 'bankTransactionDate' | 'date' | 'dateEditable' | 'ownDateEditable'>,
  bank: Pick<MatchTransactionDto, 'bankTransactionDate' | 'transactionDate'>,
): string | null {
  const bankDate = bank.bankTransactionDate ?? bank.transactionDate
  const typed = entered.dateEditable || entered.bankTransactionDate != null
  // An API that knows of no own date (it sends no `ownDateEditable`) always takes the bank's.
  if (!typed || entered.ownDateEditable === undefined || !bankDate) return bank.transactionDate
  return ownDateRefusal(localCalendarDay(entered.date), localCalendarDay(bankDate)) ? bank.transactionDate : entered.date
}
