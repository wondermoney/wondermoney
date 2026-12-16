/**
 * The longest date range a report accepts, shared by the API, which refuses a longer one
 * (`reportFiltersSchema` in `apps/api/src/validators/reports.ts`), and the web and mobile
 * clients, whose "All time" preset is the longest range that rule accepts.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/report-range`).
 */

/**
 * Upper bound on a report's `fromDate`..`toDate`, in days of elapsed time. Without it a caller
 * could ask for `0001-01-01`..`9999-12-31` and force a full-history aggregation per request.
 * Ten years covers every report a household can have data for: WonderMoney has not existed
 * for longer.
 */
export const MAX_REPORT_RANGE_DAYS = 10 * 366;

const DAY_MS = 24 * 60 * 60 * 1000;

const toTime = (value: Date | string): number => (typeof value === 'string' ? new Date(value).getTime() : value.getTime());

/**
 * The API's rule for a report range: `to` is not before `from`, and at most
 * {@link MAX_REPORT_RANGE_DAYS} days of elapsed time after it. The clients check their ranges
 * against this same function, so a range they send is one the API accepts.
 */
export function isReportRangeAllowed(from: Date | string, to: Date | string): boolean {
  const spanMs = toTime(to) - toTime(from);
  return spanMs >= 0 && spanMs <= MAX_REPORT_RANGE_DAYS * DAY_MS;
}

/**
 * The earliest start a report ending at `to` may have: the first instant of the first day, on
 * the calendar of the time zone this runs in (the viewer's), that is no more than
 * {@link MAX_REPORT_RANGE_DAYS} days before `to`.
 *
 * For a range ending at the last instant of today that is the start of the day
 * `MAX_REPORT_RANGE_DAYS - 1` days ago, so the range covers `MAX_REPORT_RANGE_DAYS` whole
 * days. Daylight-saving changes between the two ends move it by a day when the hour gained
 * would otherwise take the range past the limit.
 */
export function earliestReportRangeStart(to: Date): Date {
  const limit = to.getTime() - MAX_REPORT_RANGE_DAYS * DAY_MS;
  const day = new Date(limit);
  const startOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  return startOfDay.getTime() >= limit ? startOfDay : new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
}

/**
 * The range with its start moved to {@link earliestReportRangeStart} when it reaches back
 * further than a report accepts; a range within the limit comes back unchanged.
 */
export function clampReportRange(range: Readonly<{ from: Date; to: Date }>): { from: Date; to: Date } {
  if (isReportRangeAllowed(range.from, range.to) || range.from.getTime() > range.to.getTime()) {
    return { from: range.from, to: range.to };
  }
  return { from: earliestReportRangeStart(range.to), to: range.to };
}

function localDayStart(date: Date, offset = 0): Date {
  const start = new Date(date);
  start.setDate(date.getDate() + offset);
  start.setHours(0, 0, 0, 0);
  return start;
}

function localCalendarDayNumber(date: Date): number {
  const day = new Date(0);
  day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  return day.getTime() / DAY_MS;
}

/** The preceding inclusive range. Whole local days stay whole across clock changes. */
export function previousReportRange(from: Date, to: Date): { from: Date; to: Date } {
  const fromTime = from.getTime();
  const toTime = to.getTime();
  const priorTo = new Date(fromTime - 1);
  if (fromTime === localDayStart(from).getTime() && toTime === localDayStart(to, 1).getTime() - 1) {
    const days = localCalendarDayNumber(to) - localCalendarDayNumber(from) + 1;
    return clampReportRange({ from: localDayStart(from, -days), to: priorTo });
  }
  return { from: new Date(fromTime - (toTime - fromTime + 1)), to: priorTo };
}
