const HOUR_MS = 60 * 60 * 1000;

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
  /** Its first day, `yyyy-mm-dd`. */
  firstDay: string;
  /** An import finished from here on was made after the month: its end in the time zone furthest ahead. */
  importedFrom: Date;
  /** A file that reached this day, the 16th, has the month: a statement need not close with it. */
  secondHalf: string;
}

/**
 * The last time the days a reminder may go had passed: 00:00 UTC on the 9th. A file reviewed and not
 * imported before then can hold back no reminder any more; one reviewed since still may.
 */
export function reviewsReadFrom(now: Date): Date {
  const passed = IMPORT_REMINDER_DAYS.last + 1;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (now.getUTCDate() < passed ? 1 : 0), passed));
}

/** The month that ended, when `now` is one of the days a reminder may go; null on any other day. */
export function reminderMonth(now: Date): null | ReminderMonth {
  const day = now.getUTCDate();
  if (day < IMPORT_REMINDER_DAYS.first || day > IMPORT_REMINDER_DAYS.last) return null;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const firstDay = start.toISOString().slice(0, 10);
  return { firstDay, importedFrom: new Date(end.getTime() - 14 * HOUR_MS), secondHalf: `${firstDay.slice(0, 7)}-16` };
}
