import { isDateOnlyTransactionDate } from '@service/transaction/transaction-date-range';

import { RecurringCadence } from './recurring-types';

const DAY_MS = 86_400_000;

/**
 * How far back recurrence detection looks. Bounds what was an unbounded whole-tenant
 * scan. Annual detection needs three charges, with room for two 385-day
 * intervals and the time since the most recent charge.
 */
const RECURRING_DETECTION_LOOKBACK_MONTHS = 28;

/** The oldest charge that says anything about a series at `referenceDate`. */
export function recurringLookbackStart(referenceDate: Date): Date {
  return addMonths(referenceDate, -RECURRING_DETECTION_LOOKBACK_MONTHS);
}

/** The day of the month a series is paid on, read from its payment `dates`. */
export function preferredPaymentDay(dates: readonly Date[], lastSeenAt: Date): number {
  const largestDay = dates.reduce((largest, date) => Math.max(largest, date.getUTCDate()), 1);
  // Infer a clipped monthly payment day only when every observed booking fits that pattern.
  return dates.every((date) => date.getUTCDate() === Math.min(largestDay, getDaysInMonth(date))) ? largestDay : lastSeenAt.getUTCDate();
}

/**
 * The first cadence date after `lastSeenAt` that is not over at `referenceDate`. A date-only
 * booking (UTC midnight, see `transaction-date-range.ts`) recurs as a date: the cadence steps in
 * UTC days and months, so it stays on its date, and an expected date stays the next one until that
 * whole date has passed (in UTC: detection runs with no viewer's calendar), not from its first
 * instant. Any other date is over once its instant has passed.
 */
export function getNextExpectedAt(lastSeenAt: Date, cadence: RecurringCadence, referenceDate: Date, dayOfMonth: number): Date {
  const isOver = (date: Date) => (isDateOnlyTransactionDate(date) ? date.getTime() + DAY_MS <= referenceDate.getTime() : date.getTime() < referenceDate.getTime());
  let next = getNextCadenceDate(lastSeenAt, cadence, dayOfMonth);
  while (isOver(next)) {
    next = getNextCadenceDate(next, cadence, dayOfMonth);
  }
  return next;
}

function addMonths(date: Date, months: number, dayOfMonth = date.getUTCDate()): Date {
  const next = new Date(date);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  next.setUTCDate(Math.min(dayOfMonth, getDaysInMonth(next)));
  return next;
}

function getDaysInMonth(date: Date): number {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/** One cycle after `lastSeenAt`, on `dayOfMonth` or the last day of a shorter month. */
export function getNextCadenceDate(lastSeenAt: Date, cadence: RecurringCadence, dayOfMonth: number): Date {
  const next = new Date(lastSeenAt);
  switch (cadence) {
    case RecurringCadence.biweekly:
      next.setUTCDate(next.getUTCDate() + 14);
      return next;
    case RecurringCadence.monthly:
      return addMonths(next, 1, dayOfMonth);
    case RecurringCadence.quarterly:
      return addMonths(next, 3, dayOfMonth);
    case RecurringCadence.weekly:
      next.setUTCDate(next.getUTCDate() + 7);
      return next;
    case RecurringCadence.yearly:
      return addMonths(next, 12, dayOfMonth);
  }
}
