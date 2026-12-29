/** A check-in without news can go from day 14 through the day the news window opens. */
export const CHECK_IN_AFTER_DAYS = 14;
/** Give a statement reminder due today or in the next five days priority over a check-in. */
export const IMPORT_REMINDER_LOOKAHEAD_DAYS = 5;
/** News goes to someone whose last day of use was this many days ago... */
export const QUIET_AFTER_DAYS = 21;
/** ...up to this many. Past that they are gone, not quiet, and get none. */
export const QUIET_UNTIL_DAYS = 35;
/** At most one in this long, as a PostgreSQL interval. */
export const QUIET_EMAIL_EVERY = '6 months';
