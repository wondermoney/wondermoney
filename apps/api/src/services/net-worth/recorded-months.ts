/** A history point as today's rules read it. */
export interface RecordedPoint<T> {
  /**
   * Whether every value the point counts was stored as a whole one. An incomplete point can still be:
   * a portfolio was stored at zero for want of a price, or with only some of its holdings priced.
   */
  isWholeAsRecorded: boolean;
  point: T;
}

/**
 * Marks the months that would have closed as whole on what was stored, without moving the amount any
 * month closes on. The report and the installed mobile apps close a month on its last complete point,
 * else on its last known one, and call it whole only when its last point is complete. So where the
 * month's closing point is whole only as recorded:
 * - as the month's last point, it makes every point of the month incomplete, those before the
 *   purchase too, or the month would close on a day before it;
 * - with later points, themselves incomplete, it stays complete, or the month would close on one of
 *   them. They already mark the month.
 *
 * `points` run oldest first.
 */
export function markRecordedMonths<T extends { date: string; isComplete: boolean }>(points: RecordedPoint<T>[]): T[] {
  return [...Map.groupBy(points, ({ point }) => point.date.slice(0, 7)).values()].flatMap((month) => {
    const close = month.findLast(({ isWholeAsRecorded, point }) => point.isComplete || isWholeAsRecorded);
    if (!close || close.point.isComplete) return month.map(({ point }) => point);
    const isLast = close === month.at(-1);
    return month.map((entry) => ({ ...entry.point, isComplete: !isLast && (entry === close || entry.point.isComplete) }));
  });
}
