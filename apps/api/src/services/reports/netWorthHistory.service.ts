import { parseMemberFilter } from '@service/household/member-attribution';
import netWorthService, { type NetWorthHistoryPoint } from '@service/net-worth/net-worth.service';
import { sumMoney } from '@utils/money';

import { round2, toCsv } from './csv';
import type { ReportServiceInput } from './report-filters';
import { getMonthKey, resolveReportTimeZone } from './report-months';

export interface NetWorthHistoryRow {
  breakdown: {
    assets: number;
    liabilities: number;
  };
  date: string;
  netWorth: number;
}

/** The months a request without a range covers (the home chart): the last year. */
const DEFAULT_HISTORY_MONTHS = 12;

/** The report's points with the currency every amount in them is in: the viewer's. */
export interface NetWorthHistoryReport {
  currencyCode: string;
  data: NetWorthHistoryRow[];
}

/** One row per month; `currency` names the currency of its amounts, the viewer's, as the JSON report's `currencyCode` does. */
export function buildNetWorthHistoryCsv({ currencyCode, data }: NetWorthHistoryReport): string {
  const header = ['date', 'netWorth', 'assets', 'liabilities', 'currency'];
  const body = data.map((row) => [
    row.date,
    row.netWorth.toFixed(2),
    row.breakdown.assets.toFixed(2),
    row.breakdown.liabilities.toFixed(2),
    currencyCode,
  ]);
  return toCsv(header, body);
}

export async function getNetWorthHistoryReport(input: ReportServiceInput): Promise<NetWorthHistoryReport> {
  // `fromDate` is an *instant*; a Lisbon viewer picking August sends
  // `2026-07-31T23:00:00Z`. Reading its month in UTC resolved to July, so a July
  // point cleared a filter for August. Resolve it in the caller's calendar.
  //
  // The points are not instants: `point.date` is a floating `YYYY-MM-DD`, so its
  // month key is a plain prefix and must not be run through a time zone.
  const fromMonthKey = input.filters.fromDate
    ? getMonthKey(new Date(input.filters.fromDate), resolveReportTimeZone(input.filters.timezone))
    : null;
  const toDate = input.filters.toDate ? new Date(input.filters.toDate) : undefined;

  const summary = await netWorthService.getNetWorthHistory(input.user, {
    granularity: 'monthly',
    members: parseMemberFilter(input.filters.memberKeys),
    // Every month from the range's first to its last, however long the range.
    months: fromMonthKey === null ? DEFAULT_HISTORY_MONTHS : monthsThrough(fromMonthKey, toDate),
    // Not months of zeros before the household tracked anything, however far back the range goes.
    startAtFirstItem: true,
    toDate,
  });

  const periodPoints = summary.points
    .filter((point) => point.totalNetWorth != null)
    // Both keys are zero-padded `YYYY-MM`, so string ordering is chronological.
    .filter((point) => fromMonthKey === null || point.date.slice(0, 7) >= fromMonthKey);

  return { currencyCode: summary.currencyCode, data: closingPointPerMonth(periodPoints).map(summarizeClosingPoint) };
}

function monthStartOf(date: string): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), 1));
}

/**
 * The calendar months from `fromMonthKey` (`YYYY-MM`) through the month the history ends in, both
 * included: `toDate`'s, or this one's when it is absent or later (the history stops at today).
 * The history's monthly points run in UTC months, so the end's month is read in UTC.
 */
function monthsThrough(fromMonthKey: string, toDate: Date | undefined): number {
  const now = new Date();
  const end = toDate && toDate.getTime() < now.getTime() ? toDate : now;
  const [fromYear, fromMonth] = fromMonthKey.split('-').map(Number) as [number, number];
  return (end.getUTCFullYear() - fromYear) * 12 + (end.getUTCMonth() + 1 - fromMonth) + 1;
}

function summarizeClosingPoint(point: NetWorthHistoryPoint): NetWorthHistoryRow {
  const assets = sumMoney([point.accountsTotal, point.portfoliosTotal, point.manualAssetsTotal]);
  return {
    breakdown: {
      assets: round2(assets),
      liabilities: round2(point.loansTotal ?? 0),
    },
    date: monthStartOf(point.date).toISOString(),
    netWorth: round2(point.totalNetWorth ?? 0),
  };
}

/**
 * The history service adds a point on every transaction day as well as each
 * month end, so a busy month carries many points. The report is month by month:
 * keep each month's latest complete point, its closing net worth. Visit dates in
 * order so a later complete point replaces an earlier one in the same month.
 */
function closingPointPerMonth(points: NetWorthHistoryPoint[]): NetWorthHistoryPoint[] {
  const byMonth = new Map<string, NetWorthHistoryPoint>();
  for (const point of points.toSorted((a, b) => a.date.localeCompare(b.date))) {
    // The live point can carry a numeric subtotal when some positions or balances are unknown.
    if (!point.isComplete) continue;
    const monthKey = point.date.slice(0, 7);
    byMonth.set(monthKey, point);
  }
  return [...byMonth.values()];
}
