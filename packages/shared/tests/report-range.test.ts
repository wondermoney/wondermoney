import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  clampReportRange,
  earliestReportRangeStart,
  isReportRangeAllowed,
  MAX_REPORT_RANGE_DAYS,
  previousReportRange,
} from '../lib/report-range';

const DAY_MS = 24 * 60 * 60 * 1000;

const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
const previousDayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);

/** Runs the block's tests on the calendar of `zone`; Node reads `TZ` on every date operation. */
function inTimeZone(zone: string) {
  let original: string | undefined;
  beforeEach(() => {
    original = process.env.TZ;
    process.env.TZ = zone;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
}

describe('isReportRangeAllowed', () => {
  const from = new Date('2020-01-01T00:00:00.000Z');

  it('accepts a range at the limit and refuses one a millisecond past it', () => {
    expect(isReportRangeAllowed(from, new Date(from.getTime() + MAX_REPORT_RANGE_DAYS * DAY_MS))).toBe(true);
    expect(isReportRangeAllowed(from, new Date(from.getTime() + MAX_REPORT_RANGE_DAYS * DAY_MS + 1))).toBe(false);
  });

  it('refuses an inverted range and accepts an empty one', () => {
    expect(isReportRangeAllowed(from, new Date(from.getTime() - 1))).toBe(false);
    expect(isReportRangeAllowed(from, from)).toBe(true);
  });

  it('reads ISO strings as the API receives them', () => {
    expect(isReportRangeAllowed('2000-01-01T00:00:00.000Z', '2026-12-14T23:59:59.999Z')).toBe(false);
    expect(isReportRangeAllowed('2020-01-01T00:00:00.000Z', '2026-12-14T23:59:59.999Z')).toBe(true);
  });
});

describe.each(['Europe/Lisbon', 'America/New_York', 'Australia/Sydney', 'Pacific/Kiritimati'])(
  'earliestReportRangeStart in %s',
  (zone) => {
    inTimeZone(zone);

    it('is the start of the day MAX_REPORT_RANGE_DAYS - 1 days before a range ending today', () => {
      const today = new Date(2026, 11, 14, 10, 30);
      expect(earliestReportRangeStart(endOfDay(today))).toEqual(new Date(2026, 11, 14 - (MAX_REPORT_RANGE_DAYS - 1)));
    });

    it('gives, for every day of a year, the earliest start of a day the rule accepts', () => {
      for (let offset = 0; offset < 366; offset += 1) {
        const to = endOfDay(new Date(2026, 0, 1 + offset));
        const from = earliestReportRangeStart(to);

        expect(isReportRangeAllowed(from, to)).toBe(true);
        expect(isReportRangeAllowed(previousDayStart(from), to)).toBe(false);
        expect(from).toEqual(new Date(from.getFullYear(), from.getMonth(), from.getDate()));
      }
    });
  },
);

describe('clampReportRange', () => {
  inTimeZone('Europe/Lisbon');

  const to = endOfDay(new Date(2026, 11, 14));

  it('moves a start that reaches back too far to the earliest one allowed', () => {
    expect(clampReportRange({ from: new Date(2000, 0, 1), to })).toEqual({ from: earliestReportRangeStart(to), to });
  });

  it('leaves a range within the limit as it is', () => {
    const from = new Date(2020, 0, 1);
    expect(clampReportRange({ from, to })).toEqual({ from, to });
  });

  it('leaves an inverted range for the caller to refuse', () => {
    const from = new Date(2027, 0, 1);
    expect(clampReportRange({ from, to })).toEqual({ from, to });
  });
});

describe('previousReportRange', () => {
  inTimeZone('Europe/Lisbon');

  it('starts on the previous local day even when the selected day has 23 hours', () => {
    const from = new Date(2026, 2, 29);
    const to = endOfDay(from);
    expect(previousReportRange(from, to)).toEqual({
      from: new Date(2026, 2, 28),
      to: endOfDay(new Date(2026, 2, 28)),
    });
  });

  it('keeps the previous period within the API limit when the clock shift gives it an extra hour', () => {
    const to = endOfDay(new Date(2026, 5, 1));
    const from = earliestReportRangeStart(to);
    const previous = previousReportRange(from, to);
    expect(previous.to.getTime()).toBe(from.getTime() - 1);
    expect(previous.from).toEqual(earliestReportRangeStart(previous.to));
    expect(isReportRangeAllowed(previous.from, previous.to)).toBe(true);
  });
});
