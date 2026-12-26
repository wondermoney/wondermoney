import { subMonths } from 'date-fns';

import { DI } from '@app/database/di';
import { Portfolio } from '@entity/Portfolio';
import { parseMemberFilter, portfoliosOfMembers } from '@service/household/member-attribution';
import portfolioHoldingsService from '@service/portfolio/portfolio-holdings.service';
import {
  findSnapshotPointOnOrBefore,
  loadCashFlowsInViewerCurrency,
  loadPortfolioSnapshotValues,
  type PeriodEnd,
  type PeriodFigures,
  periodFigures,
  periodFlowsSince,
  periodReturnSeries,
  periodReturnsOf,
  resolveViewerCurrency,
  snapshotSeriesInViewerCurrency,
  statePeriod,
  sumPeriodFigures,
  utcDay,
} from '@service/portfolio/portfolio-period-performance';

import { formatAmount, toCsv } from './csv';
import type { ReportServiceInput } from './report-filters';

/**
 * One household portfolio's performance over the report period, in the requesting user's currency.
 *
 * - `startValue`: the portfolio's value when the period opens (its latest snapshot on or before
 *   `fromDate`). 0 when it held nothing yet (no snapshot and no trade before `fromDate`); null when
 *   it held something but there is no snapshot to say what it was worth.
 * - `endValue`: the snapshot at `toDate` for a period that has ended, otherwise the live value
 *   (the same figure the portfolio list and dashboards show). Null when a past period has no snapshot.
 * - `netContributions`: money put in minus money taken out: buys (with their fees) minus sales
 *   (net of fees). A portfolio's cash is an asset, so deposits and withdrawals are buys and sales of it.
 *   Each trade is converted at the rate of its date; null when one has no rate into the user's currency.
 * - `dividends`: dividends paid in the period, reported beside the change, not inside it; null when
 *   one has no rate into the user's currency.
 * - `change`: what the market did, `endValue - startValue - netContributions`; null when any of them is.
 * - `changePercent`: `change` as a % of `startValue + netContributions`, when that is positive.
 * - `timeWeightedReturn`: how the investments did (%), each day's return chained, so money put in
 *   or taken out does not move it; dividends count as return. Null when a value or flow is unknown.
 * - `moneyWeightedReturn`: how the investor did (%), the XIRR of the start value, the flows and the
 *   end value; yearly when `moneyWeightedReturnAnnualized` (a period of a year or more), otherwise
 *   over the period itself.
 * - `missingSnapshotDates`: days in the period with no snapshot, whose value was carried over.
 * - `isComplete`: false when the live end value leaves out a holding with no current price (or no
 *   exchange rate). `endValue` is then what the priced holdings are worth, and the change and both
 *   returns are null: measured against it, the missing holding would read as a loss.
 */
export interface PortfolioPerformanceRow {
  change: null | number;
  changePercent: null | number;
  currency: string;
  dividends: null | number;
  endValue: null | number;
  isComplete: boolean;
  missingSnapshotDates: string[];
  moneyWeightedReturn: null | number;
  moneyWeightedReturnAnnualized: boolean;
  name: string;
  netContributions: null | number;
  portfolioKey: string;
  startValue: null | number;
  timeWeightedReturn: null | number;
}

const CSV_HEADER = [
  'portfolioKey',
  'name',
  'currency',
  'startValue',
  'netContributions',
  'change',
  'changePercent',
  'dividends',
  'endValue',
  'timeWeightedReturn',
  'moneyWeightedReturn',
  'moneyWeightedReturnAnnualized',
  'missingSnapshotDays',
  'isComplete',
];

/** Mirrors `buildTransactionWhere`'s default window, so an unbounded request stays bounded. */
const REPORT_DEFAULT_WINDOW_MONTHS = 24;

const optionalAmount = (value: null | number, currency: string) => (value == null ? '' : formatAmount(value, currency));
const optionalPercentage = (value: null | number) => (value == null ? '' : value.toFixed(2));

export function buildPortfolioPerformanceCsv(rows: PortfolioPerformanceRow[]): string {
  const body = rows.map((row) => [
    row.portfolioKey,
    row.name,
    row.currency,
    optionalAmount(row.startValue, row.currency),
    optionalAmount(row.netContributions, row.currency),
    optionalAmount(row.change, row.currency),
    optionalPercentage(row.changePercent),
    optionalAmount(row.dividends, row.currency),
    optionalAmount(row.endValue, row.currency),
    optionalPercentage(row.timeWeightedReturn),
    optionalPercentage(row.moneyWeightedReturn),
    String(row.moneyWeightedReturnAnnualized),
    String(row.missingSnapshotDates.length),
    String(row.isComplete),
  ]);
  return toCsv(CSV_HEADER, body);
}

/** The report's rows with the currency every amount in them is in: the viewer's. */
export interface PortfolioPerformanceReport {
  currencyCode: string;
  data: PortfolioPerformanceRow[];
  totals: PortfolioPerformanceTotals;
}

/**
 * The household's row: every portfolio as one. Each amount is summed before it is rounded, so the
 * rows can add up to slightly more or less; the change is worked out from the totals, as each row's
 * is. An amount one portfolio does not know is null, and so are `endValue` and the change when
 * `isComplete` is false: a partial sum would mislead.
 */
export type PortfolioPerformanceTotals = Pick<PortfolioPerformanceRow, 'change' | 'changePercent' | 'dividends' | 'endValue' | 'isComplete' | 'netContributions' | 'startValue'>;

export async function getPortfolioPerformanceReport(input: ReportServiceInput, now: Date = new Date()): Promise<PortfolioPerformanceReport> {
  const { tenant, user } = input;
  const { fromDate, toDate } = resolvePeriod(input, now);
  const endIsLive = toDate.getTime() >= now.getTime();
  // The request's appuser holds its currency as an unloaded reference: read before it was loaded,
  // the code was undefined and a dollar viewer's portfolios were valued in euros.
  const currency = await resolveViewerCurrency(user);

  // Portfolios belong to the household: every one of the tenant's, never another tenant's. A member
  // filter keeps the portfolios those members own; one whose owner left is Shared (`member-attribution.ts`).
  const portfolios = await portfoliosOfMembers(DI.em, tenant.tenantKey, await DI.em.find(
    Portfolio,
    { deletedAt: undefined, tenantKey: { tenantKey: tenant.tenantKey } },
    { orderBy: { name: 'ASC' } },
  ), parseMemberFilter(input.filters.memberKeys));
  if (portfolios.length === 0) return { currencyCode: currency, data: [], totals: totalsOf([], true, currency) };

  const portfolioKeys = portfolios.map((portfolio) => portfolio.portfolioKey);
  const liveValues = endIsLive ? await portfolioHoldingsService.getPortfolioValues(user, portfolioKeys, tenant.tenantKey) : null;
  // A start snapshot is the latest on or before the start, so every later one is from its day on.
  const seriesFrom = new Date(`${utcDay(fromDate)}T00:00:00.000Z`);
  const snapshots = await snapshotSeriesInViewerCurrency(
    await loadPortfolioSnapshotValues(portfolioKeys, seriesFrom, tenant.tenantKey),
    currency,
    { from: seriesFrom, to: endIsLive ? now : toDate },
  );

  const rows: PortfolioPerformanceRow[] = [];
  const figures: PeriodFigures[] = [];
  for (const portfolio of portfolios) {
    const recorded = await portfolioHoldingsService.getInvestmentCashFlows(user, tenant.tenantKey, portfolio.portfolioKey, { withHoldings: true });
    const startSnapshot = await findSnapshotPointOnOrBefore(portfolio.portfolioKey, fromDate, currency);
    const flows = await loadCashFlowsInViewerCurrency(recorded, currency, periodFlowsSince(fromDate, startSnapshot));
    const endSnapshot = liveValues ? null : await findSnapshotPointOnOrBefore(portfolio.portfolioKey, toDate, currency);
    const live = liveValues?.get(portfolio.portfolioKey);
    const end: PeriodEnd = liveValues
      ? { kind: 'live', value: live?.value ?? 0 }
      : endSnapshot ? { kind: 'snapshot', ...endSnapshot } : { kind: 'unknown', toDate };
    // A live value missing a holding is no end to measure a change or a return against.
    const isComplete = live?.isComplete ?? true;

    const exact = periodFigures({ end, flows, fromDate, startSnapshot });
    const measure = statePeriod(exact, currency);
    const returns = periodReturnsOf([periodReturnSeries({ end, flows, fromDate, now, snapshots: snapshots.get(portfolio.portfolioKey) ?? [], startSnapshot })]);

    // Nothing held, nothing traded: a portfolio that did not exist yet in this period.
    if (measure.startValue === 0 && measure.endValue === 0 && !measure.hadActivity) continue;

    figures.push(exact);
    rows.push({
      change: isComplete ? measure.change : null,
      changePercent: isComplete ? measure.changePercent : null,
      currency,
      dividends: measure.dividends,
      endValue: measure.endValue,
      isComplete,
      missingSnapshotDates: returns.missingSnapshotDates,
      moneyWeightedReturn: isComplete ? returns.moneyWeighted : null,
      moneyWeightedReturnAnnualized: returns.moneyWeightedAnnualized,
      name: portfolio.name,
      netContributions: measure.netContributions,
      portfolioKey: String(portfolio.portfolioKey),
      startValue: measure.startValue,
      timeWeightedReturn: isComplete ? returns.timeWeighted : null,
    });
  }
  return { currencyCode: currency, data: rows, totals: totalsOf(figures, rows.every((row) => row.isComplete), currency) };
}

function resolvePeriod(input: ReportServiceInput, now: Date): { fromDate: Date; toDate: Date } {
  const toDate = input.filters.toDate ? new Date(input.filters.toDate) : now;
  if (input.filters.fromDate) return { fromDate: new Date(input.filters.fromDate), toDate };
  return { fromDate: subMonths(toDate, REPORT_DEFAULT_WINDOW_MONTHS), toDate };
}

function totalsOf(figures: PeriodFigures[], isComplete: boolean, currency: string): PortfolioPerformanceTotals {
  const sum = sumPeriodFigures(figures);
  const { change, changePercent, dividends, endValue, netContributions, startValue } = statePeriod({ ...sum, endValue: isComplete ? sum.endValue : null }, currency);
  return { change, changePercent, dividends, endValue, isComplete, netContributions, startValue };
}
