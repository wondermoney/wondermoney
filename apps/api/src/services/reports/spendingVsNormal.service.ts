import { formatInTimeZone } from 'date-fns-tz';

import { classifyTransactions, createDiagnostics } from '@service/budget/aggregation-classifier';
import type { TenantAggregationRepository, TransactionAggregationRow } from '@service/budget/aggregation-types';
import { MikroOrmTenantAggregationRepository } from '@service/budget/tenant-aggregation.repository';
import { matchesMemberFilter, parseMemberFilter } from '@service/household/member-attribution';
import { INSIGHTS } from '@service/insights/insights.constants';
import { compareSpendingToNormal, type SpendingComparison } from '@service/insights/insights.generators';
import type { SpendingBaselineMonth, SpendingVsNormalInput } from '@service/insights/insights.types';
import { isInTransactionDateRange, type TransactionDateRange } from '@service/transaction/transaction-date-range';

import { roundAmount } from './csv';
import type { ReportCompleteness, ReportResult } from './report-currency';
import type { ReportServiceInput } from './report-filters';
import { monthRange, resolveReportTimeZone } from './report-months';

/**
 * Spending vs normal.
 *
 * The report answers one question — where this month's money went, and which categories are
 * running above or below their own normal — with the arithmetic the home insight already uses.
 * `compareSpendingToNormal` is #108's generator, not a copy: the three-month baseline, the
 * same-days-of-month cutoff, the refund netting and the floor at zero are the same code, so a
 * category's `total` and `normal` here are the `currentAmount` and `baselineAmount` on its
 * insight card for the same month.
 *
 * The rows are the top-level categories (the unit #108 reports) plus their subcategories, so the
 * table can break a parent down without inventing a second total. A subcategory is only included
 * when its parent has a positive total, since a parent whose refunds cancel its spend is not a
 * destination this month.
 *
 * The rows come through the aggregation repository the weekly and monthly emails use, so the
 * viewer's currency, the transfer and non-spending exclusions are #108's, and the rows are the
 * reports': every row the viewer sees in the household, whoever made or categorized it, never a
 * hidden one, each on its day of the viewer's calendar (a bank booking on its own date).
 * The report filters it applies on top are the ones that are expressible on those rows: the
 * account filter, the category filter, the member filter and the tag filter (any of the tags).
 * `includePending`, `includeTransfers`, `merchantKeys` and `currencyKey` are not applied: the insight's definition counts a pending row as
 * committed, never counts a transfer or a non-spending category, and values every row in the
 * viewer's currency. Applying them here would make the report disagree with the insight it
 * exists to explain.
 */

export interface SpendingVsNormalData {
  /** `YYYY-MM`. */
  month: string;
  rows: SpendingVsNormalRow[];
}

export interface SpendingVsNormalPeriod {
  /** The instant the month is read up to: now for the current month, its end for a past one. */
  asOf: Date;
  baselineMonths: BaselinePeriod[];
  daysElapsed: number;
  month: number;
  monthKey: string;
  range: Range;
  year: number;
}

export interface SpendingVsNormalRow {
  categoryKey: string;
  name: string;
  /** The top-level category this row breaks down; null for a top-level row. */
  parentKey: null | string;
  /** Spend this period, in the viewer's currency. */
  total: number;
  /** The three-month normal for the same days, or null when there is no usable baseline. */
  normal: null | number;
  /** `total / normal`; null when there is no usable baseline (shown neutral). */
  ratio: null | number;
}

interface BaselinePeriod extends Range {
  key: string;
  month: number;
  year: number;
}

interface Range {
  fromDate: string;
  toDate: string;
}

/**
 * The month the report is about and how much of it has elapsed, in the caller's calendar. A past
 * month is complete; the current month is read up to `now`; a future month has nothing to say.
 */
export function resolveSpendingVsNormalPeriod(monthKey: string, now: Date, timeZone: string): SpendingVsNormalPeriod {
  const range = monthRange(monthKey, timeZone);
  const start = new Date(range.fromDate);
  const end = new Date(new Date(range.toDate).getTime() + 1);
  const asOf = now < start ? start : now < end ? now : end;
  const daysInMonth = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const daysElapsed = asOf >= end ? daysInMonth : Number(formatInTimeZone(asOf, timeZone, 'd'));
  const [year, month] = monthKey.split('-').map(Number) as [number, number];

  return {
    asOf,
    baselineMonths: [1, 2, 3].map((monthsBack) => {
      const key = shiftMonthKey(monthKey, -monthsBack);
      const [baselineYear, baselineMonth] = key.split('-').map(Number) as [number, number];
      return { ...monthRange(key, timeZone), key, month: baselineMonth, year: baselineYear };
    }),
    daysElapsed,
    month,
    monthKey,
    range,
    year,
  };
}

/**
 * The report service: the month's rows, through the aggregation repository. Injectable so a test
 * can fix the clock and the repository.
 */
export class SpendingVsNormalReportService {
  constructor(
    private readonly repository: Pick<TenantAggregationRepository, 'hasActiveMembership' | 'loadTransactions'> = new MikroOrmTenantAggregationRepository(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async getReport(input: ReportServiceInput, monthKey: string): Promise<ReportResult<SpendingVsNormalData>> {
    const { filters, tenant, user } = input;
    const timeZone = resolveReportTimeZone(filters.timezone);
    const period = resolveSpendingVsNormalPeriod(monthKey, this.clock(), timeZone);
    const empty = (unconvertedTransactions = 0): ReportResult<SpendingVsNormalData> => ({
      completeness: completeness(user.currencyKey.code, unconvertedTransactions),
      data: { month: monthKey, rows: [] },
    });

    if (!(await this.repository.hasActiveMembership(user.appuserKey, tenant.tenantKey))) return empty();

    const oldestBaseline = period.baselineMonths[period.baselineMonths.length - 1];
    if (!oldestBaseline) return empty();
    const tagKeys = numberFilter(filters.tagKeys);
    const rows = await this.repository.loadTransactions(user.appuserKey, tenant.tenantKey, {
      end: period.asOf,
      start: new Date(oldestBaseline.fromDate),
    }, timeZone, tagKeys);
    const diagnostics = createDiagnostics();
    // A member filter keeps those members' rows (`member-attribution.ts`), a tag filter the rows with
    // one of the tags; whether the baseline is complete is still read from every row, below.
    const members = parseMemberFilter(filters.memberKeys);
    const kept = rows.filter((row) => matchesMemberFilter(row.attribution ?? null, members) && (tagKeys === undefined || row.hasTag === true));
    const transactions = classifyTransactions(kept, tenant.tenantKey, diagnostics);

    const accountKeys = numberFilter(filters.accountKeys);
    const categoryKeys = numberFilter(filters.categoryKeys);
    const scoped = transactions.filter(
      (transaction) =>
        (accountKeys === undefined || accountKeys.includes(transaction.accountKey)) &&
        (categoryKeys === undefined || categoryKeys.includes(transaction.categoryKey)),
    );

    // #108 fires only with a complete baseline and a week of the month behind it; the report shows
    // the same rows neutral until then rather than comparing three days with three days.
    const baselineAvailable =
      period.daysElapsed >= INSIGHTS.MIN_DAYS_ELAPSED &&
      period.baselineMonths.every((baseline) => hasRows(rows, baseline, timeZone));

    const baselineMonths: SpendingBaselineMonth[] = period.baselineMonths.map((baseline) => ({
      month: baseline.month,
      transactions: scoped.filter((transaction) => inRange(transaction.transactionDate, baseline, timeZone)),
      year: baseline.year,
    }));
    // The month up to `asOf`: the instant before it is the last one read.
    const current = { fromDate: period.range.fromDate, toDate: new Date(Math.min(new Date(period.range.toDate).getTime(), period.asOf.getTime() - 1)).toISOString() };
    const currentTransactions = scoped.filter((transaction) => inRange(transaction.transactionDate, current, timeZone));

    const comparisonInput: SpendingVsNormalInput = {
      baselineComplete: baselineAvailable,
      baselineMonths,
      currency: user.currencyKey.code,
      currentTransactions,
      daysElapsed: period.daysElapsed,
      fromDate: period.range.fromDate,
      month: period.month,
      timeZone,
      toDate: period.asOf.toISOString(),
      year: period.year,
    };

    const topLevel = compareSpendingToNormal(comparisonInput, 'top').filter((comparison) => comparison.currentAmount.gt(0));
    const includedParents = new Set(topLevel.map((comparison) => comparison.categoryKey));
    const subcategories = compareSpendingToNormal(comparisonInput, 'leaf').filter(
      (comparison) =>
        comparison.parentKey !== null && includedParents.has(comparison.parentKey) && comparison.currentAmount.gt(0),
    );

    const childrenByParent = new Map<number, SpendingComparison[]>();
    for (const comparison of subcategories) {
      if (comparison.parentKey === null) continue;
      const children = childrenByParent.get(comparison.parentKey) ?? [];
      children.push(comparison);
      childrenByParent.set(comparison.parentKey, children);
    }

    const ordered = topLevel
      .sort(byTotalDescending)
      .flatMap((top) => [top, ...(childrenByParent.get(top.categoryKey) ?? []).sort(byTotalDescending)]);

    return {
      completeness: completeness(user.currencyKey.code, diagnostics.missingConvertedAmounts),
      data: { month: monthKey, rows: ordered.map((comparison) => toRow(comparison, baselineAvailable, user.currencyKey.code)) },
    };
  }
}

/** `monthKey` moved by `delta` months (negative moves back). */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number) as [number, number];
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 15));
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The report for one month, through the request's EntityManager. */
export async function getSpendingVsNormalReport(
  input: ReportServiceInput,
  monthKey: string,
): Promise<ReportResult<SpendingVsNormalData>> {
  return new SpendingVsNormalReportService().getReport(input, monthKey);
}

function byTotalDescending(left: SpendingComparison, right: SpendingComparison): number {
  return right.currentAmount.cmp(left.currentAmount) || left.categoryKey - right.categoryKey;
}

function completeness(currencyCode: string, unconvertedTransactions: number): ReportCompleteness {
  return { currencyCode, isComplete: unconvertedTransactions === 0, unconvertedCurrencies: [], unconvertedTransactions };
}

function hasRows(rows: readonly TransactionAggregationRow[], range: Range, timeZone: string): boolean {
  return rows.some((row) => row.transactionDate !== null && inRange(row.transactionDate, range, timeZone));
}

/** Whether a transaction is on one of the range's days on the viewer's calendar (`transaction-date-range.ts`). */
function inRange(date: Date, range: Range, timeZone: string): boolean {
  const days: TransactionDateRange = { from: new Date(range.fromDate), timeZone, to: new Date(range.toDate) };
  return isInTransactionDateRange(date, days);
}

/** The filter's keys, or undefined when it selects nothing in particular. */
function numberFilter(keys: readonly string[] | undefined): number[] | undefined {
  if (!keys || keys.length === 0) return undefined;
  return keys.map(Number);
}

function toRow(comparison: SpendingComparison, baselineAvailable: boolean, currency: string): SpendingVsNormalRow {
  const total = roundAmount(Number(comparison.currentAmount), currency);
  const normal =
    baselineAvailable && comparison.baselineAmount.gt(0) ? roundAmount(Number(comparison.baselineAmount), currency) : null;
  // A normal below the insight's materiality floor cannot carry a percentage: a handful of euros
  // swings it by hundreds of percent, so the row is neutral, exactly as #108 suppresses it.
  const ratio =
    normal !== null && normal >= INSIGHTS.SPENDING_VS_NORMAL.MIN_BASELINE_AMOUNT
      ? Number((total / normal).toFixed(4))
      : null;

  return {
    categoryKey: String(comparison.categoryKey),
    name: comparison.name,
    normal,
    parentKey: comparison.parentKey === null ? null : String(comparison.parentKey),
    ratio,
    total,
  };
}
