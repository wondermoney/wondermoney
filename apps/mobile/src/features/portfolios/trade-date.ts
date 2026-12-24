import { isTradeCalendarDay, tradeDisplayDate } from '@wondermoney/shared/trade-date'

import { formatTransactionDate, localCalendarDay } from '@/lib/dates/transaction-date'

/*
 * A trade's date on the device. Unlike an account transaction, a trade stored at noon UTC is a
 * calendar day too, as one at midnight UTC is (`@wondermoney/shared/trade-date`).
 */

/** The calendar day (`YYYY-MM-DD`) a trade is shown and edited on. */
export function tradeCalendarDay(value: string): string {
  const date = tradeDisplayDate(value)
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : localCalendarDay(date)
}

/** A trade's date in `locale`, with its time when `withTime` and it has one. */
export function formatTradeDate(value: string, locale: string, { withTime = false }: { withTime?: boolean } = {}): string {
  const date = tradeDisplayDate(value)
  if (Number.isNaN(date.getTime())) return value
  return formatTransactionDate(date.toISOString(), locale, withTime && !isTradeCalendarDay(value) ? { dateStyle: 'medium', timeStyle: 'short' } : undefined)
}
