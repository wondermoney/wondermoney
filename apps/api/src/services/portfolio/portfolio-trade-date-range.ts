import { raw } from '@mikro-orm/core';
import { isTradeCalendarDay } from '@wondermoney/shared';
import { formatInTimeZone } from 'date-fns-tz';

import { boundsOf, type DateRangeBound, type DateRangeBounds, tradeDateRangeSql, type TransactionDateRange } from '@service/transaction/transaction-date-range';

/**
 * Date-range filtering of a portfolio's trades and splits, by the rule of `transaction-date-range.ts`:
 * a row dated by day (at 00:00 or 12:00 UTC) is in the range when its day is, and one with a real
 * time when its instant is.
 *
 * A client released before the lists took a time zone sends the range's ends alone. They are the
 * first and last instants of days on its calendar, so the times they fall at usually say which days.
 */

/** The day the trade list shows. Older clients without a time zone keep the UTC day. */
export function tradeCalendarDay(instant: Date, timeZone?: string): string {
  return !timeZone || isTradeCalendarDay(instant) ? instant.toISOString().slice(0, 10) : formatInTimeZone(instant, timeZone, 'yyyy-MM-dd');
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Where people live, a calendar is at most this far behind and ahead of UTC. */
const MIN_OFFSET_MINUTES = -11 * 60;
const MAX_OFFSET_MINUTES = 14 * 60;

/** Clocks change by an hour, or half of one. */
const CLOCK_CHANGE_MINUTES = 60;

/** The offsets from UTC, in minutes, at which a day starts at `instant`; none when it starts one nowhere. */
function offsetsStartingDayAt(instant: number): number[] {
  const minutes = (((instant % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS;
  if (minutes % 15 !== 0) return [];
  return [-minutes, 24 * 60 - minutes].filter((offset) => offset >= MIN_OFFSET_MINUTES && offset <= MAX_OFFSET_MINUTES);
}

/** The one offset both ends can have, give or take a clock change; undefined when none or several fit. */
function commonOffsets(starts: number[], ends: number[]): undefined | { end: number; start: number } {
  const pairs = starts.flatMap((start) => ends.filter((end) => Math.abs(start - end) <= CLOCK_CHANGE_MINUTES).map((end) => ({ end, start })));
  return pairs.length === 1 ? pairs[0] : undefined;
}

/**
 * The bounds of a range sent without a time zone. The days are read only from two ends that are the
 * start and the end of a day on one calendar. One end alone can be any instant, such as that of the
 * last trade a client has read, and two can fit the calendars on either side of the date line
 * (midnight at UTC+13 is midnight at UTC-11): every row is then compared by its instant, as before.
 */
function inferredBounds({ from, to }: TransactionDateRange): DateRangeBounds {
  const offsets = from && to && commonOffsets(offsetsStartingDayAt(from.getTime()), offsetsStartingDayAt(to.getTime() + 1));
  if (!offsets) return boundsOf({ from, to });
  const onDay = (instant: Date, offset: number): DateRangeBound => ({ day: new Date(Math.floor((instant.getTime() + offset * MINUTE_MS) / DAY_MS) * DAY_MS), instant });
  return { lower: onDay(from, offsets.start), upper: onDay(to, offsets.end) };
}

/** The condition on `column` (written by the caller, never input) with `?` placeholders; null when the range is open. */
export function portfolioTradeDateRangeSql(column: string, range: TransactionDateRange): null | { params: Date[]; sql: string } {
  return tradeDateRangeSql(column, range.timeZone ? boundsOf(range) : inferredBounds(range));
}

/** The condition as a `where` entry on `FinancialTransaction`. A fresh raw fragment per call, as MikroORM requires. */
export function portfolioTradeDateRangeWhere(range: TransactionDateRange): Record<string, unknown> {
  const placeholder = '__transaction_date__';
  const condition = portfolioTradeDateRangeSql(placeholder, range);
  if (!condition) return {};
  return { [raw((alias: string) => condition.sql.replaceAll(placeholder, `${alias}.transaction_date`), condition.params)]: true };
}
