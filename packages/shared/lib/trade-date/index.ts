/**
 * The calendar day of a portfolio trade, shared by the web and mobile clients.
 *
 * A trade is dated by day. The clients save the day a person picks at **12:00 UTC**, and an import
 * whose file has no times stores it at **00:00 UTC**: either is that UTC calendar day for every
 * viewer. Any other time is a real instant (a broker that gives times, a trade saved on web before
 * it sent 12:00 UTC) and is on the viewer's own calendar.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/trade-date`).
 */

/** Whether a stored trade date is a calendar day (exactly 00:00 or 12:00 UTC), not an instant. */
export function isTradeCalendarDay(value: Date | string): boolean {
  const sinceMidday = new Date(value).getTime() % (12 * 60 * 60 * 1000);
  return sinceMidday === 0;
}

/**
 * The `Date` to show, group or edit a trade with, in local time: local midnight of its own day for
 * a calendar day, its instant otherwise. An invalid date when there is none.
 */
export function tradeDisplayDate(value: Date | null | string | undefined): Date {
  if (value == null) return new Date(Number.NaN);
  const date = new Date(value);
  if (!isTradeCalendarDay(date)) return date;
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** The date to save for the local calendar day `day` falls on: that day at 12:00 UTC. */
export function tradeDateOfDay(day: Date): Date {
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 12));
}
