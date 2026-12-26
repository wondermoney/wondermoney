import { parseMemberFilter } from '@service/household/member-attribution';
import netWorthService, { type NetWorthHistoryPoint } from '@service/net-worth/net-worth.service';
import { sumMoney } from '@utils/money';
import type { ReportFilters } from '@validators/reports';

import { formatAmount, roundAmount, toCsv } from './csv';
import type { ReportServiceInput } from './report-filters';
import { getMonthKey, isSupportedTimeZone, resolveReportTimeZone } from './report-months';

export interface NetWorthHistoryRow {
  /** Null when something counts and none of it has a known value; zero when there is nothing to count. */
  breakdown: {
    assets: null | number;
    liabilities: null | number;
  };
  date: string;
  /** False when something counted by the end of the month could not be valued: its amounts then leave that out. */
  isComplete: boolean;
  netWorth: number;
}

/** A row as the JSON report sends it: apps up to 1.0.23 refuse a report whose totals are not all numbers. */
export interface NetWorthHistoryReportRow extends NetWorthHistoryRow {
  breakdown: { assets: number; liabilities: number };
  /** The totals of `breakdown` of which nothing is known: each is sent as zero and is not one. */
  unknownTotals: (keyof NetWorthHistoryRow['breakdown'])[];
}

export function toReportRow({ breakdown, ...row }: NetWorthHistoryRow): NetWorthHistoryReportRow {
  return {
    ...row,
    breakdown: { assets: breakdown.assets ?? 0, liabilities: breakdown.liabilities ?? 0 },
    unknownTotals: (['assets', 'liabilities'] as const).filter((total) => breakdown[total] === null),
  };
}

/** The months a request without a range covers (the home chart): the last year. */
const DEFAULT_HISTORY_MONTHS = 12;

/** The report's points with the currency every amount in them is in: the viewer's. */
export interface NetWorthHistoryReport {
  currencyCode: string;
  data: NetWorthHistoryRow[];
}

/** A report request whose `timezone` is absent when the caller named none. */
export type NetWorthHistoryReportInput = Omit<ReportServiceInput, 'filters'> & { filters: Omit<ReportFilters, 'timezone'> & { timezone?: string } };

/**
 * One row per month; `currency` names the currency of its amounts, the viewer's, as the JSON report's
 * `currencyCode` does, and `isComplete` is `false` on a month whose amounts leave something out. A
 * total of which nothing is known is an empty cell.
 */
export function buildNetWorthHistoryCsv({ currencyCode, data }: NetWorthHistoryReport): string {
  const header = ['date', 'netWorth', 'assets', 'liabilities', 'currency', 'isComplete'];
  const body = data.map((row) => [
    row.date,
    formatAmount(row.netWorth, currencyCode),
    row.breakdown.assets === null ? '' : formatAmount(row.breakdown.assets, currencyCode),
    row.breakdown.liabilities === null ? '' : formatAmount(row.breakdown.liabilities, currencyCode),
    currencyCode,
    String(row.isComplete),
  ]);
  return toCsv(header, body);
}

export async function getNetWorthHistoryReport(input: NetWorthHistoryReportInput): Promise<NetWorthHistoryReport> {
  // `fromDate` and `toDate` are *instants*; a Lisbon viewer picking August sends
  // `2026-07-31T23:00:00Z`, and a São Paulo one ends it at `2026-09-01T02:59:59Z`. Read in UTC, those
  // are in July and September. The months are the ones the range touches on the caller's calendar,
  // which also says what day it is now. A request that names no calendar has its end read in UTC.
  //
  // The points are not instants: `point.date` is a floating `YYYY-MM-DD`, so its
  // month key is a plain prefix and must not be run through a time zone.
  const fromMonthKey = input.filters.fromDate
    ? getMonthKey(new Date(input.filters.fromDate), resolveReportTimeZone(input.filters.timezone))
    : null;
  const toDate = input.filters.toDate ? new Date(input.filters.toDate) : undefined;
  const timeZone = input.filters.timezone !== undefined && isSupportedTimeZone(input.filters.timezone) ? input.filters.timezone : undefined;

  const summary = await netWorthService.getNetWorthHistory(input.user, {
    granularity: 'monthly',
    members: parseMemberFilter(input.filters.memberKeys),
    // Every month from the range's first to its last, however long the range.
    months: fromMonthKey === null ? DEFAULT_HISTORY_MONTHS : monthsThrough(fromMonthKey, toDate, timeZone ?? 'UTC'),
    // Not months of zeros before the household tracked anything, however far back the range goes.
    startAtFirstItem: true,
    timeZone,
    toDate,
  });

  // Both keys are zero-padded `YYYY-MM`, so string ordering is chronological.
  const periodPoints = summary.points
    .filter((point) => fromMonthKey === null || point.date.slice(0, 7) >= fromMonthKey);

  return { currencyCode: summary.currencyCode, data: closingPointPerMonth(periodPoints).map((point) => summarizeClosingPoint(point, summary.currencyCode)) };
}

function monthStartOf(date: string): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), 1));
}

/**
 * The calendar months from `fromMonthKey` (`YYYY-MM`) through the month the history ends in, both
 * included: `toDate`'s, or this one's when it is absent or later (the history stops at today),
 * read in `timeZone` as the history reads them.
 */
function monthsThrough(fromMonthKey: string, toDate: Date | undefined, timeZone: string): number {
  const now = new Date();
  const end = toDate && toDate.getTime() < now.getTime() ? toDate : now;
  return monthNumber(getMonthKey(end, timeZone)) - monthNumber(fromMonthKey) + 1;
}

/** Months since year 0, to count between two `YYYY-MM` keys. */
function monthNumber(monthKey: string): number {
  const [year, month] = monthKey.split('-').map(Number) as [number, number];
  return year * 12 + month;
}

function summarizeClosingPoint(point: NetWorthHistoryPoint, currency: string): NetWorthHistoryRow {
  const { accountsTotal: accounts, loansTotal, manualAssetsTotal: manualAssets, portfoliosTotal: portfolios } = point;
  const assets = Object.entries({ accounts, manualAssets, portfolios });
  // Something has no known value, and beside it there is nothing else to count.
  const isAssetsUnknown = assets.some(([, total]) => total === null)
    && assets.every(([kind, total]) => total === null || point.uncounted.some((uncounted) => uncounted === kind));
  return {
    breakdown: {
      assets: isAssetsUnknown ? null : roundAmount(sumMoney([accounts, portfolios, manualAssets]), currency),
      liabilities: loansTotal === null ? null : roundAmount(loansTotal, currency),
    },
    date: monthStartOf(point.date).toISOString(),
    isComplete: point.isComplete,
    netWorth: roundAmount(point.totalNetWorth ?? 0, currency),
  };
}

/**
 * The history service adds a point on every transaction day as well as each
 * month end, so a busy month carries many points. The report is month by month:
 * keep each month's latest complete point, its closing net worth, or its latest
 * known total when no point of the month is complete. The month is complete only
 * when its last point is: something added after the latest complete one, and not
 * valued yet, is missing from the total, and its first price is no gain. A month
 * in which nothing is known is left out.
 */
function closingPointPerMonth(points: NetWorthHistoryPoint[]): NetWorthHistoryPoint[] {
  const byMonth = Map.groupBy(points.toSorted((a, b) => a.date.localeCompare(b.date)), (point) => point.date.slice(0, 7));
  return [...byMonth.values()].flatMap((month) => {
    const close = month.findLast((point) => point.isComplete) ?? month.findLast((point) => point.totalNetWorth != null);
    return close ? [{ ...close, isComplete: close === month.at(-1) && close.isComplete }] : [];
  });
}
