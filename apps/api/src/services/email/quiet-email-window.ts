/** It goes to someone whose last day of use was this many days ago... */
export const QUIET_AFTER_DAYS = 21;
/** ...up to this many. Past that they are gone, not quiet, and get none. */
export const QUIET_UNTIL_DAYS = 35;
/** At most one in this long, as a PostgreSQL interval. */
export const QUIET_EMAIL_EVERY = '6 months';
