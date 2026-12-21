import { earliestReportRangeStart } from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

import { REPORT_DEFAULT_TIME_ZONE } from '@service/reports/report-months';

import { MAX_REPORT_RANGE_DAYS, monthComparisonQuerySchema, reportFiltersSchema, spendingVsNormalQuerySchema } from '../reports';

const isoDaysApart = (days: number) => {
  const from = new Date('2020-01-01T00:00:00.000Z');
  const to = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
  return { fromDate: from.toISOString(), toDate: to.toISOString() };
};

describe('report filter keys', () => {
  it.each(['accountKeys', 'categoryKeys', 'merchantKeys', 'tagKeys'] as const)('rejects malformed or unsafe %s', (field) => {
    for (const value of ['0x10', '1e2', '1.5', '0', '9007199254740992']) {
      expect(reportFiltersSchema.safeParse({ [field]: value }).success).toBe(false);
    }
    expect(reportFiltersSchema.parse({ [field]: ['3', '4'] })[field]).toEqual(['3', '4']);
    expect(reportFiltersSchema.parse({ [field]: '3, 4' })[field]).toEqual(['3', '4']);
  });
});

/**
 * An unbounded span lets one authenticated account force a full-history aggregation per request,
 * which the generous `read` rate-limit budget does not contain.
 */
describe('reportFiltersSchema date range', () => {
  it('accepts a range at the cap', () => {
    expect(reportFiltersSchema.safeParse(isoDaysApart(MAX_REPORT_RANGE_DAYS)).success).toBe(true);
  });

  it('accepts the web and mobile "All time" range, the earliest start allowed through the end of today', () => {
    const now = new Date();
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const fromDate = earliestReportRangeStart(endOfToday);
    const dayBefore = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() - 1);

    expect(reportFiltersSchema.safeParse({ fromDate: fromDate.toISOString(), toDate: endOfToday.toISOString() }).success).toBe(true);
    expect(reportFiltersSchema.safeParse({ fromDate: dayBefore.toISOString(), toDate: endOfToday.toISOString() }).success).toBe(false);
  });

  it('rejects a range beyond the cap', () => {
    const result = reportFiltersSchema.safeParse(isoDaysApart(MAX_REPORT_RANGE_DAYS + 1));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain(String(MAX_REPORT_RANGE_DAYS));
  });

  it('rejects the full-history probe', () => {
    expect(
      reportFiltersSchema.safeParse({ fromDate: '0001-01-01T00:00:00.000Z', toDate: '9999-12-31T00:00:00.000Z' }).success,
    ).toBe(false);
  });

  it('rejects an inverted range', () => {
    expect(reportFiltersSchema.safeParse(isoDaysApart(-1)).success).toBe(false);
  });

  it('leaves a one-sided or absent range alone, so existing callers are unaffected', () => {
    expect(reportFiltersSchema.safeParse({}).success).toBe(true);
    expect(reportFiltersSchema.safeParse({ fromDate: '2026-01-01T00:00:00.000Z' }).success).toBe(true);
    expect(reportFiltersSchema.safeParse({ toDate: '2026-01-01T00:00:00.000Z' }).success).toBe(true);
  });
});

/**
 * The `timezone` filter is the calendar a report groups periods in. It is
 * optional: a caller that sends nothing gets the assumed default, echoed back
 * so the response says which calendar produced it.
 */
describe('reportFiltersSchema timezone', () => {
  it('defaults to the assumed report calendar when omitted', () => {
    expect(reportFiltersSchema.parse({}).timezone).toBe(REPORT_DEFAULT_TIME_ZONE);
  });

  it('accepts an IANA time zone name', () => {
    expect(reportFiltersSchema.parse({ timezone: 'America/New_York' }).timezone).toBe('America/New_York');
  });

  it('rejects a name Intl cannot resolve', () => {
    const result = reportFiltersSchema.safeParse({ timezone: 'Middle/Earth' });

    expect(result.success).toBe(false);
  });

  it('reads the pending and transfer switches as the words a query string carries', () => {
    // A client that sends the switch off (the web app always sends both) must get it off.
    expect(reportFiltersSchema.parse({ includePending: 'false', includeTransfers: 'false' })).toMatchObject({ includePending: false, includeTransfers: false });
    expect(reportFiltersSchema.parse({ includePending: 'true', includeTransfers: 'true' })).toMatchObject({ includePending: true, includeTransfers: true });
    expect(reportFiltersSchema.parse({ includePending: true, includeTransfers: false })).toMatchObject({ includePending: true, includeTransfers: false });
    expect(reportFiltersSchema.safeParse({ includePending: 'maybe' }).success).toBe(false);
  });

  it('leaves the rest of the envelope untouched', () => {
    const parsed = reportFiltersSchema.parse({ fromDate: '2026-08-01T00:00:00.000Z' });

    expect(parsed).toMatchObject({
      fromDate: '2026-08-01T00:00:00.000Z',
      includePending: false,
      includeTransfers: false,
    });
  });
});

/**
 * The month-comparison envelope names its two months instead of a date range.
 * A malformed month must be refused at the edge rather than reach the report.
 */
describe('monthComparisonQuerySchema', () => {
  it('accepts two calendar months and keeps the shared filters', () => {
    const parsed = monthComparisonQuerySchema.parse({ query: { accountKeys: '3,4', base: '2026-08', compare: '2026-07', timezone: 'Europe/Lisbon' } });

    expect(parsed.query).toMatchObject({ accountKeys: ['3', '4'], base: '2026-08', compare: '2026-07', includePending: false, includeTransfers: false });
  });

  it.each(['2026-13', '2026-00', '2026-8', '08-2026', '2026-08-01', ''])('rejects the malformed month %p', (month) => {
    expect(monthComparisonQuerySchema.safeParse({ query: { base: month, compare: '2026-07' } }).success).toBe(false);
  });

  it('requires both months', () => {
    expect(monthComparisonQuerySchema.safeParse({ query: { base: '2026-08' } }).success).toBe(false);
    expect(monthComparisonQuerySchema.safeParse({ query: { compare: '2026-07' } }).success).toBe(false);
  });
});

/**
 * The spending-vs-normal report names one month. A malformed month must be refused at the edge
 * rather than reach the report's calendar arithmetic.
 */
describe('spendingVsNormalQuerySchema', () => {
  it('accepts a calendar month and keeps the shared filters', () => {
    const parsed = spendingVsNormalQuerySchema.parse({ query: { accountKeys: '3,4', month: '2026-08', timezone: 'Europe/Lisbon' } });

    expect(parsed.query).toMatchObject({ accountKeys: ['3', '4'], includePending: false, includeTransfers: false, month: '2026-08' });
  });

  it.each(['2026-13', '2026-00', '2026-8', '08-2026', '2026-08-01', ''])('rejects the malformed month %p', (month) => {
    expect(spendingVsNormalQuerySchema.safeParse({ query: { month } }).success).toBe(false);
  });

  it('requires the month', () => {
    expect(spendingVsNormalQuerySchema.safeParse({ query: {} }).success).toBe(false);
  });
});
