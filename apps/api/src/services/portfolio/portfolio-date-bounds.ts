/**
 * The earliest day a portfolio holds anything on: a trade's date, a household's manual price and
 * the start of a snapshot rebuild. Snapshots are one row per day from the first trade, so this
 * day also bounds how many rows a rebuild writes.
 *
 * The validators refuse earlier dates; the snapshot service clamps to it, for rows stored before
 * the bound existed.
 */
export const MIN_PORTFOLIO_DAY = '1900-01-01';

export const MIN_PORTFOLIO_DATE = new Date(`${MIN_PORTFOLIO_DAY}T00:00:00.000Z`);

export const BEFORE_MIN_PORTFOLIO_DAY_MESSAGE = `Date cannot be before ${MIN_PORTFOLIO_DAY}`;

/** A `YYYY-MM-DD` day or an ISO timestamp on or after {@link MIN_PORTFOLIO_DAY} (as a UTC day). */
export function isOnOrAfterMinPortfolioDay(value: Date | string): boolean {
  if (value instanceof Date) return value.getTime() >= MIN_PORTFOLIO_DATE.getTime();
  return value.slice(0, 10) >= MIN_PORTFOLIO_DAY;
}

export const FUTURE_PORTFOLIO_DAY_MESSAGE = 'Date cannot be in the future';

/** UTC+14, the time zone where a day starts first. */
const EARLIEST_ZONE_OFFSET_MS = 14 * 60 * 60 * 1000;

/**
 * Whether a trade's UTC day is one that has started somewhere. A trade is sent as its calendar day
 * at 12:00 UTC, so today for a person ahead of UTC can be tomorrow in UTC; the client holds it to
 * the person's own calendar.
 */
export function isTodayOrEarlierSomewhere(value: Date, now = new Date()): boolean {
  const latestDay = new Date(now.getTime() + EARLIEST_ZONE_OFFSET_MS).toISOString().slice(0, 10);
  return value.getTime() < Date.parse(`${latestDay}T00:00:00.000Z`) + 86_400_000;
}

/**
 * Why a trade can't be on this date, or undefined when it can. The trade service refuses a write by
 * it, and the import's previews list a row by it, so a file is previewed as it will be written.
 */
export function portfolioTradeDateProblem(value: Date): string | undefined {
  if (!isOnOrAfterMinPortfolioDay(value)) return BEFORE_MIN_PORTFOLIO_DAY_MESSAGE;
  if (!isTodayOrEarlierSomewhere(value)) return FUTURE_PORTFOLIO_DAY_MESSAGE;
  return undefined;
}
