import { formatMonthName } from "@/lib/home/month-overview";

import { isMonthAfter } from "./net-worth-labels";

interface MonthPoint {
  date: string;
  /** False when the month's amounts leave out something that could not be valued; absent from older APIs, which send whole months only. */
  isComplete?: boolean;
}

/** Whether a month counts everything. A change is stated only between two that do. */
export const isWholeMonth = (point: MonthPoint) => point.isComplete !== false;

/**
 * The months today's total can be compared with: those after the last one known only in part, or
 * missing because nothing in it is known. Something counted since then may have had no value before
 * (a portfolio's first price), and its whole value would read as a gain.
 */
export function comparableMonths<T extends MonthPoint>(points: T[]): T[] {
  const start = points.findLastIndex(
    (point, index) =>
      !isWholeMonth(point) ||
      (index > 0 && !isMonthAfter(point.date, points[index - 1].date)),
  );
  if (start === -1) return points;
  return points.slice(isWholeMonth(points[start]) ? start : start + 1);
}

/** The months known only in part, neighbours joined: "Aug 2026, Nov 2026 – Jan 2027"; null when there are none. */
export function incompleteMonths(
  points: MonthPoint[],
  locale: string,
): string | null {
  const runs: MonthPoint[][] = [];
  for (const point of points) {
    if (isWholeMonth(point)) continue;
    const run = runs.at(-1);
    // A month between two of these is whole, or missing because nothing in it is known.
    if (run && isMonthAfter(point.date, run.at(-1)!.date)) run.push(point);
    else runs.push([point]);
  }
  if (runs.length === 0) return null;

  const month = (point: MonthPoint) =>
    formatMonthName(new Date(point.date), locale, {
      short: true,
      utc: true,
      withYear: true,
    });
  return runs
    .map((run) =>
      run.length === 1 ? month(run[0]) : `${month(run[0])} – ${month(run.at(-1)!)}`,
    )
    .join(", ");
}
