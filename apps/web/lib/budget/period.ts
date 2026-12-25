/** The days a budget month covers, as the API sends them (`YYYY-MM-DD`, both inclusive). */
export interface BudgetPeriod {
  firstDay: string;
  lastDay: string;
}

/** The day of the month a budget month can start on: 1 (the calendar month) to 28. */
export const BUDGET_PERIOD_START_DAYS = Array.from(
  { length: 28 },
  (_, index) => index + 1,
);

/**
 * The days a budget month covers, for under its name ("Oct 25 – Nov 24"), or
 * null when the month is its calendar month (start day 1) and the name says it
 * all. The year shows only when the month spans two.
 */
export function budgetPeriodLabel(
  period: BudgetPeriod | undefined,
  periodStartDay: number | undefined,
  locale: string,
): string | null {
  if (!period || !periodStartDay || periodStartDay === 1) return null;
  const first = new Date(`${period.firstDay}T00:00:00Z`);
  const last = new Date(`${period.lastDay}T00:00:00Z`);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()))
    return null;
  const spansYears = first.getUTCFullYear() !== last.getUTCFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(spansYears ? { year: "numeric" } : {}),
    // The days are calendar days, not instants: read them in UTC so no zone moves them.
    timeZone: "UTC",
  }).formatRange(first, last);
}

/** A budget month: `month` 1 to 12 of `year`. */
export interface BudgetMonth {
  year: number;
  month: number;
}

/**
 * The budget month `date` is in, as the API reads it (`budget-period.ts`): the
 * month of its UTC day, or the next one from the budget's start day on. With
 * start day 25, 25 November is in December.
 */
export function budgetMonthOf(
  periodStartDay: number | undefined,
  date: Date,
): BudgetMonth {
  const startDay = periodStartDay ?? 1;
  const shift = startDay > 1 && date.getUTCDate() >= startDay ? 1 : 0;
  const index = date.getUTCFullYear() * 12 + date.getUTCMonth() + shift;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * The last month the "Year to date" comparison of budget year `year` covers:
 * every month of a past year, the months through the current budget month in
 * the current year, and none of a year that has not started (`null`).
 */
export function budgetYearToDateMonth(
  year: number,
  periodStartDay: number | undefined,
  today: Date,
): number | null {
  const current = budgetMonthOf(periodStartDay, today);
  if (year < current.year) return 12;
  if (year > current.year) return null;
  return current.month;
}

/**
 * The month the year page of budget year `year` keeps selected, for its switch
 * back to Month, when no month page chose one: the current budget month (its
 * start day decides which, so with start day 25 it is December from 25
 * November on) when `year` is the year that month is in, and today's calendar
 * month for any other year.
 */
export function budgetYearViewMonth(
  year: number,
  periodStartDay: number | undefined,
  today: Date = new Date(),
): number {
  const current = budgetMonthOf(periodStartDay, today);
  return year === current.year ? current.month : today.getMonth() + 1;
}

/** Where `today` falls in a budget period. */
export interface BudgetPace {
  /** Days still to go after today, as `daysLeftInBudgetPeriod` counts them. */
  daysLeft: number;
  /** How much of the period has gone, today included (0 to 1). */
  passed: number;
  today: Date;
}

const DAY = 86_400_000;

/**
 * How far into `period` today is, or null when it is not in it: a past or a
 * future month has no "today". Days are UTC days, as the API counts them.
 */
export function budgetPace(
  period: BudgetPeriod | undefined,
  today: Date = new Date(),
): BudgetPace | null {
  if (!period) return null;
  const first = Date.parse(`${period.firstDay}T00:00:00Z`);
  const last = Date.parse(`${period.lastDay}T00:00:00Z`);
  const now = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  if (!(first <= now && now <= last)) return null;
  const days = Math.round((last - first) / DAY) + 1;
  const gone = Math.round((now - first) / DAY) + 1;
  return { daysLeft: days - gone, passed: gone / days, today: new Date(now) };
}
