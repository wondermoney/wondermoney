import { raw } from '@mikro-orm/core';
import { formatInTimeZone } from 'date-fns-tz';
import { type Expression, sql, type SqlBool } from 'kysely';

/**
 * Date-range filtering for transactions, shared by every endpoint that filters them by date: the
 * transaction list and its total, category spending, money in and out, cash flow and the reports.
 *
 * ## Two kinds of transaction date
 *
 * A bank booking carries a date and no time. Bank sync (`booking_date`, else `value_date`), statement
 * import and OCR store it at **UTC midnight** of that date. A manual entry and anything else with a
 * real time is stored at its exact instant. The column cannot tell them apart, so the rule is: a
 * `transaction_date` at exactly UTC midnight is a date-only row ({@link isDateOnlyTransactionDate}).
 * A real time of exactly 00:00:00.000 UTC is then read as a date, which for that row is the same day.
 *
 * ## The rule
 *
 * A client sends a range of whole days on the viewer's calendar as two instants (the first instant
 * of the first day and the last instant of the last day) plus the viewer's time zone. A row with a
 * real time is in the range when its instant is. A date-only row is in it when its date is one of
 * those calendar days. Comparing a date-only row's UTC midnight against the instants instead puts it
 * on the wrong day for anyone west of UTC: the first day's bookings fall before the range and the
 * day after's fall inside it.
 *
 * Without a time zone the viewer's days are unknown, so every row is compared as an instant, which
 * is what clients that send no time zone have always had.
 */

/** One end of a range. */
export interface DateRangeBound {
  /** The bound a date-only row is compared with: UTC midnight of the viewer's calendar day. Absent when the days are unknown: every row is then compared with the instant. */
  day?: Date;
  /** The bound a row with a time is compared with. */
  instant: Date;
}

export interface DateRangeBounds {
  lower?: DateRangeBound;
  upper?: DateRangeBound;
}

/** A range as a client sends it: instants, and the calendar the viewer picked the days in. */
export interface TransactionDateRange {
  /** First instant counted (inclusive). */
  from?: Date;
  /** IANA name of the viewer's time zone; without it the range is instants only. */
  timeZone?: string;
  /** Last instant counted (inclusive). */
  to?: Date;
}

/** Which rows of a column are a date with no time, and how SQL tells. */
interface DateOnlyRule {
  /** The UTC midnight a date-only row is compared by. */
  day: (column: string) => string;
  isDateOnly: (column: string) => string;
  /** The latest time of day a date-only row is stored at, in milliseconds. */
  latestTime: number;
}

const BOOKING: DateOnlyRule = {
  day: (column) => column,
  isDateOnly: (column) => `${column} = date_trunc('day', ${column}, 'UTC')`,
  latestTime: 0,
};

/** A portfolio trade is dated by day at 12:00 UTC too (`@wondermoney/shared/trade-date`). */
const TRADE: DateOnlyRule = {
  day: (column) => `date_trunc('day', ${column}, 'UTC')`,
  isDateOnly: (column) => `(${column} at time zone 'UTC')::time in ('00:00', '12:00')`,
  latestTime: 12 * 60 * 60 * 1000,
};

/** Whether a stored transaction date is a date with no time (UTC midnight). */
export function isDateOnlyTransactionDate(date: Date): boolean {
  return date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
}

/**
 * The calendar day (`YYYY-MM-DD`) a transaction falls on for a viewer in `timeZone`: its own date
 * for a date-only row, the day of its instant in `timeZone` otherwise.
 */
export function transactionCalendarDay(date: Date, timeZone: string): string {
  return isDateOnlyTransactionDate(date) ? date.toISOString().slice(0, 10) : formatInTimeZone(date, timeZone, 'yyyy-MM-dd');
}

/**
 * Whether a transaction dated `date` is in `range`, by the rule above: the JavaScript twin of
 * {@link transactionDateRangeSql}, for rows a query already loaded and a caller buckets by period.
 */
export function isInTransactionDateRange(date: Date, range: TransactionDateRange): boolean {
  return isInTransactionDateBounds(date, boundsOf(range));
}

/** The same test for many transactions in one range, with its calendar days resolved once. */
export function isInTransactionDateBounds(date: Date, { lower, upper }: DateRangeBounds): boolean {
  const bound = (value: DateRangeBound) => (isDateOnlyTransactionDate(date) ? value.day ?? value.instant : value.instant);
  return (!lower || date >= bound(lower)) && (!upper || date <= bound(upper));
}

/**
 * The half-open range of instants `[start, end)` (a period's first instant and the next period's)
 * as the whole days it covers on the calendar of `timeZone`.
 */
export function calendarDateRange(range: { end: Date; start: Date }, timeZone: string): TransactionDateRange {
  return { from: range.start, timeZone, to: new Date(range.end.getTime() - 1) };
}

/** The range's ends, with the viewer's calendar days they fall on. */
export function boundsOf(range: TransactionDateRange): DateRangeBounds {
  return {
    ...(range.from && { lower: { day: dayOf(range.from, range.timeZone), instant: range.from } }),
    ...(range.to && { upper: { day: dayOf(range.to, range.timeZone), instant: range.to } }),
  };
}

function dayOf(instant: Date, timeZone: string | undefined): Date | undefined {
  if (!timeZone) return undefined;
  return new Date(`${formatInTimeZone(instant, timeZone, 'yyyy-MM-dd')}T00:00:00.000Z`);
}

/** A condition as SQL text and the values between its parts: `parts.length === values.length + 1`. */
interface SqlTemplate {
  parts: string[];
  values: Date[];
}

/**
 * The condition on `column` as a template. `column` is a `transaction_date` reference written by the
 * caller (e.g. `t.transaction_date`), never input. Each bound is an index-friendly instant
 * comparison widened to cover both kinds of row, then the exact rule per row.
 */
function rangeTemplate(column: string, { lower, upper }: DateRangeBounds, rule: DateOnlyRule): null | SqlTemplate {
  if (!lower && !upper) return null;
  const tokens: (Date | string)[] = ['('];
  const bound = (operator: '<=' | '>=', { day, instant }: DateRangeBound) => {
    if (tokens.length > 1) tokens.push(' and ');
    // The latest a date-only row of the last day is stored at.
    const lastOfDay = day && operator === '<=' ? new Date(day.getTime() + rule.latestTime) : day;
    if (!day || !lastOfDay || lastOfDay.getTime() === instant.getTime()) {
      tokens.push(`${column} ${operator} `, instant);
      return;
    }
    const widest = (operator === '>=') === (lastOfDay < instant) ? lastOfDay : instant;
    tokens.push(
      `${column} ${operator} `, widest,
      ` and (case when ${rule.isDateOnly(column)} then ${rule.day(column)} ${operator} `, day,
      ` else ${column} ${operator} `, instant, ' end)',
    );
  };
  if (lower) bound('>=', lower);
  if (upper) bound('<=', upper);
  tokens.push(')');
  const parts: string[] = [];
  const values: Date[] = [];
  let text = '';
  for (const token of tokens) {
    if (typeof token === 'string') {
      text += token;
      continue;
    }
    parts.push(text);
    values.push(token);
    text = '';
  }
  parts.push(text);
  return { parts, values };
}

/** The condition as SQL with `?` placeholders, for a hand-written query; `null` when the range has no bound. */
export function transactionDateRangeSql(column: string, range: TransactionDateRange): null | { params: Date[]; sql: string } {
  return placeholderSql(rangeTemplate(column, boundsOf(range), BOOKING));
}

/** {@link transactionDateRangeSql} for the trades of a portfolio, from the bounds `portfolio-trade-date-range.ts` reads. */
export function tradeDateRangeSql(column: string, bounds: DateRangeBounds): null | { params: Date[]; sql: string } {
  return placeholderSql(rangeTemplate(column, bounds, TRADE));
}

function placeholderSql(template: null | SqlTemplate): null | { params: Date[]; sql: string } {
  return template && { params: template.values, sql: template.parts.join('?') };
}

/** The condition as a Kysely expression; `true` when the range has no bound. */
export function transactionDateRangeExpression(column: string, range: TransactionDateRange): Expression<SqlBool> {
  const template = rangeTemplate(column, boundsOf(range), BOOKING);
  if (!template) return sql<SqlBool>`true`;
  const [first = '', ...rest] = template.parts;
  return sql<SqlBool>`${sql.join([sql.raw(first), ...rest.flatMap((part, index) => [sql`${template.values[index]}`, sql.raw(part)])], sql.raw(''))}`;
}

/**
 * The condition as a MikroORM `where` entry on the `Transaction` root, to spread into a filter.
 * Empty when the range has no bound. A fresh raw fragment per call, as MikroORM requires.
 */
export function transactionDateRangeWhere(range: TransactionDateRange): Record<string, unknown> {
  const placeholder = '__transaction_date__';
  const condition = transactionDateRangeSql(placeholder, range);
  if (!condition) return {};
  return { [raw((alias: string) => condition.sql.replaceAll(placeholder, `${alias}.transaction_date`), condition.params)]: true };
}
