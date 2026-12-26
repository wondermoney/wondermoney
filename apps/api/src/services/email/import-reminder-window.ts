const DAY_MS = 24 * 60 * 60 * 1000;

/** An account counts as kept by imports while the last one is this recent, as a PostgreSQL interval. */
export const IMPORTED_WITHIN = '3 months';

/**
 * The days of the month a reminder may go. The monthly story goes on the 1st and the weekly summary
 * on Mondays, both at 09:00, and a reminder keeps three days from either: so from the 4th, Thursday
 * to Sunday. Whatever weekday a month starts on, at least two of the days 4 to 8 qualify; with 4 to 7
 * a month that starts on a Thursday (only Sunday the 4th) or a Friday (only the 7th) would have one.
 */
export const IMPORT_REMINDER_DAYS = { first: 4, last: 8 } as const;

/** The month a reminder at a given time asks for, in UTC. */
export interface ReminderMonth {
  /** The first moment after it. */
  end: Date;
  /** Its first day, `yyyy-mm-dd`. */
  firstDay: string;
  /** Data from here to the month's end says a file reached the end of it: its last seven days. */
  lastWeek: Date;
  start: Date;
}

/** The month that ended, when `now` is one of the days a reminder may go; null on any other day. */
export function reminderMonth(now: Date): null | ReminderMonth {
  const day = now.getUTCDate();
  if (day < IMPORT_REMINDER_DAYS.first || day > IMPORT_REMINDER_DAYS.last) return null;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { end, firstDay: start.toISOString().slice(0, 10), lastWeek: new Date(end.getTime() - 7 * DAY_MS), start };
}
