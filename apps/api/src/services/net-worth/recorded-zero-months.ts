/** A history point, and whether everything it counts has a value once a portfolio's recorded zero is taken for one, which only such a zero makes so. */
export interface RecordedPoint<T> {
  closesOnRecordedZero: boolean;
  point: T;
}

/**
 * Marks the months that a recorded zero would have closed as whole, without moving the amount any
 * month closes on. The report and the installed mobile apps close a month on its last complete point,
 * else on its last known one, and call it whole only when its last point is complete. So where the
 * month's closing point holds a recorded zero:
 * - as the month's last point, it makes every point of the month incomplete, those before the
 *   purchase too, or the month would close on a day before it;
 * - with later points, themselves incomplete, it stays complete, or the month would close on one of
 *   them. They already mark the month.
 *
 * `points` run oldest first.
 */
export function markRecordedZeroMonths<T extends { date: string; isComplete: boolean }>(points: RecordedPoint<T>[]): T[] {
  return [...Map.groupBy(points, ({ point }) => point.date.slice(0, 7)).values()].flatMap((month) => {
    const close = month.findLast(({ closesOnRecordedZero, point }) => point.isComplete || closesOnRecordedZero);
    if (!close?.closesOnRecordedZero) return month.map(({ point }) => point);
    const isLast = close === month.at(-1);
    return month.map((entry) => ({ ...entry.point, isComplete: !isLast && (entry === close || entry.point.isComplete) }));
  });
}
