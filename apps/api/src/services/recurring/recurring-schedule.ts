import { expectedOccurrenceAmount } from './recurring-expectation';
import { type RecurringAmountType, RecurringCadence, RecurringOccurrenceMatchStatus } from './recurring-types';

/**
 * The widest range the occurrences endpoint accepts, in whole days. Two months covers a month
 * grid with its leading and trailing days from the neighbouring months, and keeps one request
 * from expanding years of a weekly series.
 */
export const MAX_RECURRING_OCCURRENCE_RANGE_DAYS = 62;

const DAY_MS = 86_400_000;
const CADENCE_INTERVAL = {
  [RecurringCadence.biweekly]: { days: 14 },
  [RecurringCadence.monthly]: { months: 1 },
  [RecurringCadence.quarterly]: { months: 3 },
  [RecurringCadence.weekly]: { days: 7 },
  [RecurringCadence.yearly]: { months: 12 },
} as const;
/** Protects callers that supply a very wide interval. */
const MAX_STEPS = 500;

export type RecurringOccurrenceStatus = 'due' | 'overdue' | 'paid' | 'projected';

/** The series fields the schedule reads; a full `RecurringSeries` satisfies it. */
export interface RecurringScheduleSeries {
  amountType: RecurringAmountType;
  averageAmount?: null | number;
  cadence: RecurringCadence;
  currency?: null | string;
  displayName: string;
  expectedAmount?: null | number;
  expectedAmountMax?: null | number;
  firstSeenAt?: Date | null;
  lastSeenAt?: Date | null;
  nextExpectedAt?: Date | null;
  recurringSeriesKey: number;
}

/** A `RecurringOccurrence` row, already scoped to its series. */
export interface RecurringScheduleEntry {
  currency: null | string;
  date: Date;
  expectedAmount: null | number;
  name: string;
  seriesKey: number;
  status: RecurringOccurrenceStatus;
}

export interface RecurringScheduleOccurrence {
  amount?: null | number;
  currency?: null | string;
  date: Date;
  matchStatus: RecurringOccurrenceMatchStatus;
  seriesKey: number;
}

export interface RecurringScheduleRange {
  /** A caller's expected dates by series when it has already projected the eligible cycles. */
  expectedDates?: ReadonlyMap<number, readonly Date[]>;
  from: Date;
  to: Date;
  /** The day the statuses are judged against. Defaults to now. */
  today?: Date;
  /**
   * What one occurrence of a series is expected to take. Defaults to
   * `expectedOccurrenceAmount` (a variable series' maximum); a caller that projects a balance
   * passes its own rule (for example a variable bill's average).
   */
  amountFor?: (series: RecurringScheduleSeries) => null | number;
}

/**
 * Every expected date of `series` inside `[from, to]`, as UTC midnights.
 *
 * The series stores only its next expected date and a cadence. Jump to the cycle that
 * contains the start of the requested range, then advance one cycle at a time. A monthly series
 * keeps its anchor day and clamps to the end of a shorter month. The 31st falls on the 28th of
 * February and returns to the 31st in March.
 */
export function expandRecurringSchedule(
  series: Pick<RecurringScheduleSeries, 'cadence' | 'firstSeenAt' | 'lastSeenAt' | 'nextExpectedAt'>,
  from: Date,
  to: Date,
): Date[] {
  const next = series.nextExpectedAt;
  if (!next || !Number.isFinite(next.getTime())) return [];
  const start = startOfUtcDay(series.firstSeenAt && series.firstSeenAt > from ? series.firstSeenAt : from);
  const end = endOfUtcDay(to);
  if (start.getTime() > end.getTime()) return [];

  const interval = CADENCE_INTERVAL[series.cadence];
  const observedDates = [next, series.firstSeenAt, series.lastSeenAt].filter((date): date is Date => date != null);
  const largestDay = Math.max(...observedDates.map((date) => date.getUTCDate()));
  // Recover a clipped day only when every known date agrees with that anchor.
  const anchorDay = observedDates.every((date) => date.getUTCDate() === Math.min(largestDay, daysInMonth(date.getUTCFullYear(), date.getUTCMonth())))
    ? largestDay
    : next.getUTCDate();
  const elapsedMonths = (start.getUTCFullYear() - next.getUTCFullYear()) * 12 + start.getUTCMonth() - next.getUTCMonth();
  const cycleAtStart = 'days' in interval
    ? Math.floor((start.getTime() - next.getTime()) / (interval.days * DAY_MS))
    : Math.floor(elapsedMonths / interval.months);
  const dateAt = (cycle: number) => 'days' in interval
    ? new Date(next.getTime() + cycle * interval.days * DAY_MS)
    : addMonths(next, cycle * interval.months, anchorDay);

  const dates: Date[] = [];
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const date = dateAt(cycleAtStart + step);
    if (date.getTime() > end.getTime()) break;
    if (date.getTime() >= start.getTime()) dates.push(startOfUtcDay(date));
  }
  return dates;
}

/**
 * The expected date of the cycle a payment on `paidOn` settles: the nearest one within the matching
 * window, the earlier of two equally near. Null when the payment is near none.
 */
export function expectedDateSettledBy(series: Pick<RecurringScheduleSeries, 'cadence' | 'firstSeenAt' | 'lastSeenAt' | 'nextExpectedAt'>, paidOn: Date): Date | null {
  const day = startOfUtcDay(paidOn).getTime();
  const window = matchWindowDays(series.cadence) * DAY_MS;
  const distance = (date: Date) => Math.abs(date.getTime() - day);
  return expandRecurringSchedule({ ...series, firstSeenAt: null }, new Date(day - window), new Date(day + window))
    .reduce<Date | null>((nearest, date) => (nearest === null || distance(date) < distance(nearest) ? date : nearest), null);
}

/**
 * The calendar entries for a set of series: a paid entry on the day each matched payment landed,
 * and due, overdue or projected entries for expected dates with no payment. A payment is matched
 * to the nearest expected date within a cadence-sized window, so a bill paid a few days late is
 * still that cycle's payment and never settles two cycles.
 */
export function buildRecurringSchedule(
  seriesList: readonly RecurringScheduleSeries[],
  occurrences: readonly RecurringScheduleOccurrence[],
  range: RecurringScheduleRange,
): RecurringScheduleEntry[] {
  const start = startOfUtcDay(range.from);
  const end = endOfUtcDay(range.to);
  const today = startOfUtcDay(range.today ?? new Date());
  const paidBySeries = groupPaidOccurrences(occurrences);
  const entries: RecurringScheduleEntry[] = [];
  const amountFor = range.amountFor ?? defaultOccurrenceAmount;

  for (const series of seriesList) {
    const paid = paidBySeries.get(series.recurringSeriesKey) ?? [];
    const used = new Set<number>();
    const window = matchWindowDays(series.cadence) * DAY_MS;
    const expectedAmount = amountFor(series);

    const expectedDates = range.expectedDates?.get(series.recurringSeriesKey) ?? expandRecurringSchedule(series, range.from, range.to);
    for (const expected of expectedDates) {
      const match = nearestUnusedPayment(paid, used, expected, window, series.cadence === RecurringCadence.biweekly);
      if (match !== -1) {
        used.add(match);
        continue;
      }
      const expectedDay = startOfUtcDay(expected).getTime();
      const status: RecurringOccurrenceStatus = expectedDay < today.getTime()
        ? 'overdue'
        : expectedDay === today.getTime()
          ? 'due'
          : 'projected';
      entries.push(entry(series, expected, status, expectedAmount, series.currency));
    }

    paid.forEach((occurrence) => {
      if (occurrence.date.getTime() < start.getTime() || occurrence.date.getTime() > end.getTime()) return;
      entries.push(entry(series, occurrence.date, 'paid', occurrence.amount ?? null, occurrence.currency));
    });
  }

  return entries.sort((left, right) =>
    left.date.getTime() - right.date.getTime()
    || left.name.localeCompare(right.name)
    || left.seriesKey - right.seriesKey);
}

function defaultOccurrenceAmount(series: RecurringScheduleSeries): null | number {
  return expectedOccurrenceAmount({
    amountType: series.amountType,
    averageAmount: series.averageAmount ?? undefined,
    expectedAmount: series.expectedAmount ?? undefined,
    expectedAmountMax: series.expectedAmountMax ?? undefined,
  });
}

function endOfUtcDay(date: Date): Date {
  const day = startOfUtcDay(date);
  return new Date(day.getTime() + DAY_MS - 1);
}

function entry(
  series: RecurringScheduleSeries,
  date: Date,
  status: RecurringOccurrenceStatus,
  expectedAmount: null | number,
  currency: null | string | undefined,
): RecurringScheduleEntry {
  return {
    currency: currency ?? null,
    date,
    expectedAmount: expectedAmount ?? null,
    name: series.displayName,
    seriesKey: series.recurringSeriesKey,
    status,
  };
}

function groupPaidOccurrences(occurrences: readonly RecurringScheduleOccurrence[]) {
  const grouped = new Map<number, RecurringScheduleOccurrence[]>();
  for (const occurrence of occurrences) {
    if (!isPaid(occurrence) || !Number.isFinite(occurrence.date.getTime())) continue;
    const list = grouped.get(occurrence.seriesKey) ?? [];
    list.push(occurrence);
    grouped.set(occurrence.seriesKey, list);
  }
  for (const list of grouped.values()) list.sort((left, right) => left.date.getTime() - right.date.getTime());
  return grouped;
}

function isPaid(occurrence: RecurringScheduleOccurrence): boolean {
  return occurrence.matchStatus === RecurringOccurrenceMatchStatus.matched
    || occurrence.matchStatus === RecurringOccurrenceMatchStatus.manual_added;
}

/** Half a cadence, capped so a monthly bill paid ten days late still settles its own cycle. */
export function matchWindowDays(cadence: RecurringCadence): number {
  switch (cadence) {
    case RecurringCadence.biweekly:
      return 7;
    case RecurringCadence.monthly:
    case RecurringCadence.quarterly:
    case RecurringCadence.yearly:
      return 10;
    case RecurringCadence.weekly:
      return 3;
  }
}

function nearestUnusedPayment(
  paid: readonly RecurringScheduleOccurrence[],
  used: ReadonlySet<number>,
  expected: Date,
  window: number,
  preferPreviousOnTie: boolean,
): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  const expectedDay = startOfUtcDay(expected).getTime();
  paid.forEach((occurrence, index) => {
    if (used.has(index)) return;
    const offset = startOfUtcDay(occurrence.date).getTime() - expectedDay;
    // At the midpoint of two biweekly cycles, the payment belongs to the earlier one.
    // This holds even when that earlier cycle falls outside the requested range.
    if (preferPreviousOnTie && offset === -window) return;
    const distance = Math.abs(offset);
    if (distance > window) return;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/** Add months keeping the anchor day of month, clamped to the target month's last day. */
function addMonths(date: Date, months: number, anchorDay: number): Date {
  const target = new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth() + months,
    1,
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  ));
  target.setUTCDate(Math.min(anchorDay, daysInMonth(target.getUTCFullYear(), target.getUTCMonth())));
  return target;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
