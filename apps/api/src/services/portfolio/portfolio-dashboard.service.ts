import { format } from 'date-fns';
import { sql } from 'kysely';

import { DI } from '@app/app';
import { anyOf, sqlQuery } from '@app/database/sql';
import type { Appuser } from '@entity/Appuser';
import { Portfolio } from '@entity/Portfolio';
import { FEED_RATES_ONLY, loadRateTable } from '@service/currency/exchange-rate';
import type { MemberFilter } from '@service/household/member-attribution';
import type { ReportCompleteness } from '@service/reports/report-currency';
import { NotFoundError } from '@utils/errors';
import { roundDisplay, sumMoney } from '@utils/money';

import assetPriceService from './asset-price.service';
import { type AssetClassDrift, computeAllocationDrift, generateGuidanceText } from './portfolio-allocation-drift';
import { calculateCostBasis, getPeriodStartDate } from './portfolio-dashboard.utils';
import { historyInViewerCurrency, historyRatePairs } from './portfolio-history-currency';
import portfolioHoldingsService, { type RealizedGains } from './portfolio-holdings.service';
import { filterValidHoldings, type PortfolioHolding } from './portfolio-holdings.utils';
import { aggregatePortfolioKeys, aggregatePortfolioScope } from './portfolio-member-scope';
import {
  calculateTimeWeightedReturn,
  combinePeriodMeasures,
  combineValuedReturnSeries,
  combineValuedReturnSeriesFrom,
  findSnapshotPointOnOrBefore,
  loadCashFlowsInViewerCurrency,
  loadLastWholePoints,
  loadPortfolioSnapshotValues,
  measurePortfolioPeriod,
  type MeasurePortfolioPeriodInput,
  type PeriodCashFlow,
  periodFigures,
  periodFlowsSince,
  type PeriodReturns,
  periodReturnSeries,
  periodReturnsOf,
  resolveViewerCurrency,
  type ReturnSeries,
  type SnapshotPoint,
  snapshotSeriesInViewerCurrency,
  utcDay,
} from './portfolio-period-performance';
import { valuePortfolioHoldings } from './portfolio-value';

export type Period = '1M' | '1Y' | '3M' | '6M' | 'ALL' | 'YTD';
interface AggregateDashboardResponse {
  portfolios: PortfolioBreakdownItem[];
  summary: DashboardSummary;
}
interface AllocationItem {
  percentage: number;
  type: string;
  value: number;
}

interface AllocationResponse {
  byAsset?: AllocationItem[];
  byAssetClass: AllocationItem[];
  bySector?: AllocationItem[];
  byType: AllocationItem[];
  driftRows?: AssetClassDrift[];
  guidanceText?: null | string;
  unclassifiedHoldings: UnclassifiedHolding[];
}

/**
 * Opt-in response additions. Released mobile builds parse the dashboard summary with a strict
 * schema that rejects unknown keys, so a new summary field is only sent to clients that ask.
 */
export interface DashboardOptions {
  /** `include=completeness`: whether the figures are whole (`summary.isComplete`, `summary.completeness`). */
  includeCompleteness?: boolean;
  includeFeeConversion?: boolean;
  /** `include=periodReturns`: the period's time- and money-weighted returns (`summary.periodReturns`). */
  includePeriodReturns?: boolean;
  /** Calendar for trade dates in holdings and realized gains. */
  timeZone?: string;
}

type BenchmarkStatus = 'missing_benchmark_data' | 'ready' | 'waiting_for_portfolio_history';

interface DashboardSummary {
  assetCount: number;
  /**
   * Only when the client asked for it (`include=completeness`): the trades no rate converts into
   * `currency` that a gain reads. When it is not whole, the total gain leaves them out;
   * `realizedCompleteness` and `unrealizedCompleteness` say which of the two parts does.
   */
  completeness?: ReportCompleteness;
  currency: string;
  /** Only when the client asked for it (`include=feeConversion`) and at least one fee was left out. */
  feeConversionIncompleteAssetKeys?: number[];
  /**
   * Only when the client asked for it (`include=completeness`). False when a holding has no current
   * value (no price, or no rate into `currency`): the value leaves it out, the period return is
   * unknown (null) and the gains count only the holdings that have one, so read them as unknown.
   */
  isComplete?: boolean;
  lastUpdated: string;
  periodLabel: string;
  /** Null when there is too little history to measure, or a holding has no current value. */
  periodReturn: null | number;
  /** With `completeness`: the sales whose gain reads such a trade, left out of `realizedGains`. */
  realizedCompleteness?: ReportCompleteness;
  /** Only when the client asked for it (`include=periodReturns`). */
  periodReturns?: PeriodReturns;
  portfolioCount: number;
  realizedGains: number;
  totalGainLoss: number;
  totalGainLossPercent: number;
  totalValue: number;
  /** With `completeness`: the buys held in open positions that no rate converts, whose holdings `unrealizedGains` leaves out. */
  unrealizedCompleteness?: ReportCompleteness;
  unrealizedGains: number;
}

interface IndividualDashboardResponse {
  quickStats: QuickStats;
  summary: Omit<DashboardSummary, 'portfolioCount'>;
}

interface PerformanceDataPoint {
  date: string;
  value: number;
}

/**
 * A day of the value history. `netContribution` is set only on a day with a buy or a sale: the
 * money put in (negative when taken out), so a chart can mark a deposit or a withdrawal; null when
 * a trade that day has no amount in the viewer's currency.
 */
interface ValueDataPoint extends PerformanceDataPoint {
  netContribution?: null | number;
}

/**
 * Whether every snapshot could be valued in the viewer's currency. A day that left one out
 * (no exchange rate) is listed; its point counts only what could be converted.
 */
interface PerformanceCompleteness {
  currencyCode: string;
  incompleteDates: string[];
  isComplete: boolean;
}

interface PerformanceResponse {
  benchmarkDataPoints?: PerformanceDataPoint[];
  benchmarkStatus: BenchmarkStatus;
  benchmarkSymbol?: string;
  /** Absent only when the history is empty because a holding is invalid. */
  completeness?: PerformanceCompleteness;
  dataPoints: ValueDataPoint[];
  minDataPointsForComparison: number;
  /** The benchmark's price as a % change since the first portfolio day: a return with no flows. */
  normalizedBenchmarkDataPoints?: PerformanceDataPoint[];
  /**
   * The cumulative time-weighted return (%) since the first day, so money put in or taken out
   * does not move it. A day it could not measure (a missing snapshot) has no point.
   */
  normalizedDataPoints?: PerformanceDataPoint[];
  period: string;
  portfolioHistoryStatus: PortfolioHistoryStatus;
  readiness: {
    benchmark: ReadinessStatusMeta<BenchmarkStatus>;
    performance: ReadinessStatusMeta<PortfolioHistoryStatus>;
  };
}

interface PortfolioBreakdownItem {
  currency: string;
  /**
   * Switched to "Exclude from aggregate dashboard": listed so its page can be opened, but outside
   * every combined figure, so its weight is 0.
   */
  excluded: boolean;
  /** Gain on cost of the holdings that have a current value and a cost in `currency`. */
  gainPercent: number;
  /** False when a holding has no current value or its cost misses a rate: read `gainPercent` as unknown. */
  isComplete: boolean;
  name: string;
  portfolioKey: number;
  value: number;
  weight: number;
}

type PortfolioHistoryStatus = 'empty' | 'insufficient_history' | 'ready';

interface QuickStats {
  bestPerformer: null | { change: number; ticker: string };
  biggestPosition: null | { ticker: string; weight: number };
  holdingsCount: number;
  worstPerformer: null | { change: number; ticker: string };
}

interface ReadinessStatusMeta<TStatus extends string> {
  status: TStatus;
}

interface TopMover {
  change: number;
  contribution: number;
  logoUrl?: string;
  name: string;
  ticker: string;
}

interface TopMoversResponse {
  gainers: TopMover[];
  losers: TopMover[];
  period: string;
}

interface UnclassifiedHolding {
  name: string;
  value: number;
}

const MIN_TOP_MOVERS_HOLDINGS = 2;

function completenessSummary(figures: HoldingFigures, realized: Pick<RealizedGains, 'completeness' | 'gainsCompleteness' | 'openCompleteness'>, options: DashboardOptions): Pick<DashboardSummary, 'completeness' | 'isComplete' | 'realizedCompleteness' | 'unrealizedCompleteness'> {
  if (!options.includeCompleteness) return {};
  return {
    completeness: realized.gainsCompleteness,
    isComplete: figures.isPriced,
    realizedCompleteness: realized.completeness,
    unrealizedCompleteness: realized.openCompleteness,
  };
}

function feeConversionSummary(assetKeys: number[] | undefined, options: DashboardOptions): Pick<DashboardSummary, 'feeConversionIncompleteAssetKeys'> {
  return options.includeFeeConversion && assetKeys?.length ? { feeConversionIncompleteAssetKeys: assetKeys } : {};
}

/** What the gains of a set of holdings can be measured on. */
interface HoldingFigures {
  /** Cost of the valid holdings that have a current value and a whole cost in the viewer's currency. */
  costBasis: number;
  /** Every valid holding has a current value and a whole cost. */
  isComplete: boolean;
  /** Every valid holding has a current value. */
  isPriced: boolean;
  /** The current value of the same holdings as `costBasis`. */
  measuredValue: number;
}

/**
 * The holdings a gain can be measured on: valid, with a current value, and a cost no missing rate
 * left out. A gain on cost over the rest would count a cost against no value, a made-up loss.
 */
function holdingFigures(holdings: PortfolioHolding[]): HoldingFigures {
  const valid = filterValidHoldings(holdings);
  const measured = valid.filter((holding) => holding.currentValue != null && holding.completeness?.isComplete !== false);
  return {
    costBasis: calculateCostBasis(measured),
    isComplete: measured.length === valid.length,
    isPriced: valid.every((holding) => holding.currentValue != null),
    measuredValue: sumMoney(measured.map((holding) => holding.currentValue ?? 0)),
  };
}

const UNKNOWN_PERIOD_RETURNS: PeriodReturns = { missingSnapshotDates: [], moneyWeighted: null, moneyWeightedAnnualized: false, timeWeighted: null };

/** What one portfolio's period figures are measured from. */
interface PeriodInputs {
  /** The viewer's currency, which every amount is in. */
  currency: string;
  flows: PeriodCashFlow[];
  liveValue: number;
  portfolioKey: number;
  startSnapshot: null | SnapshotPoint;
}
/** A portfolio's period, from its start snapshot to its live value. */
const periodOf = ({ currency, flows, liveValue, startSnapshot }: PeriodInputs, fromDate: Date): MeasurePortfolioPeriodInput =>
  ({ currency, end: { kind: 'live', value: liveValue }, flows, fromDate, startSnapshot });

const MIN_PERFORMANCE_DATA_POINTS = 2;
const DEFAULT_BENCHMARK_SYMBOL = 'SPY';

function filterBenchmarkToPortfolioRange(
  benchmarkPrices: PerformanceDataPoint[],
  dataPoints: PerformanceDataPoint[],
): PerformanceDataPoint[] {
  const firstPortfolioDataPointDate = dataPoints[0]?.date;
  const lastPortfolioDataPointDate = dataPoints.at(-1)?.date;

  return benchmarkPrices.filter(
    (point) =>
      (!firstPortfolioDataPointDate || point.date >= firstPortfolioDataPointDate) &&
      (!lastPortfolioDataPointDate || point.date <= lastPortfolioDataPointDate),
  );
}

function getBenchmarkStatus(
  portfolioStatus: PortfolioHistoryStatus,
  benchmarkDataPoints: PerformanceDataPoint[],
): BenchmarkStatus {
  if (portfolioStatus !== 'ready') return 'waiting_for_portfolio_history';
  return benchmarkDataPoints.length >= MIN_PERFORMANCE_DATA_POINTS ? 'ready' : 'missing_benchmark_data';
}

function getPortfolioHistoryStatus(dataPoints: PerformanceDataPoint[]): PortfolioHistoryStatus {
  if (dataPoints.length === 0) return 'empty';
  if (dataPoints.length < MIN_PERFORMANCE_DATA_POINTS) return 'insufficient_history';
  return 'ready';
}

/**
 * The money put in on each day with a buy or a sale: buys (with fees) less sales (net of fees).
 * Null for a day with a trade that has no amount in the viewer's currency.
 */
function netContributionsByDay(flows: PeriodCashFlow[]): Map<string, null | number> {
  const byDay = new Map<string, null | number>();
  for (const flow of flows) {
    const day = utcDay(flow.date);
    if (flow.kind === 'DIVIDEND') continue;
    const sum = byDay.has(day) ? byDay.get(day) : 0;
    byDay.set(day, sum == null || flow.amount == null ? null : roundDisplay(sum - flow.amount));
  }
  return byDay;
}

/**
 * The charted portfolios as one return series, opened where `periodReturnsOf` opens the period's
 * figure, so as of its last snapshot the chart shows the same return: at each one's snapshot
 * before the period, or at 0 before its first buy. When the return up to `firstDay` is unknown
 * (something held that no snapshot values, or a trade with no amount in the viewer's currency),
 * the chart opens at the close of `firstDay` instead, or on the first day after it with a value.
 *
 * One `isOpenedInGap` has only part of its value at the start. Its `startSnapshot` is then the last of
 * all of it, from before the period, and it is carried from there: the line opens on the period's own
 * start day, so what changed before it is not shown.
 *
 * A portfolio with no value on a day is carried (`combineValuedReturnSeries`), so one that is never
 * priced does not end the line. The chart then ends on the period's figure whenever that is known,
 * unless there was a trade or a dividend on a day with a value missing.
 */
function openReturnSeries(portfolios: (ReturnSeries & { isOpenedInGap: boolean; startSnapshot: null | SnapshotPoint })[], fromDate: Date, firstDay: string): ReturnSeries {
  if (portfolios.length === 0) return { flows: [], snapshots: [] };
  const opened = portfolios.map(({ flows, snapshots, startSnapshot }) => {
    const last = snapshots.at(-1) ?? startSnapshot;
    return last ? periodReturnSeries({ end: { kind: 'snapshot', ...last }, flows, fromDate, snapshots, startSnapshot }) : { flows, snapshots };
  });
  const fromFirstDay = () => combineValuedReturnSeriesFrom(opened.map(({ snapshots }, index) => ({ flows: portfolios[index]?.flows ?? [], snapshots })), firstDay);
  if (opened.some(({ snapshots }) => snapshots[0]?.value == null)) return fromFirstDay();
  const startDay = opened.reduce((latest, { snapshots }) => ((snapshots[0]?.day ?? '') > latest ? snapshots[0]?.day ?? '' : latest), portfolios.some(({ isOpenedInGap }) => isOpenedInGap) ? utcDay(fromDate) : '');
  const unknownFirstStep = startDay < firstDay && opened.some(({ flows, snapshots }) =>
    flows.some((flow) => flow.amount == null && utcDay(flow.date) > (snapshots[0]?.day ?? '') && utcDay(flow.date) <= firstDay));
  return unknownFirstStep ? fromFirstDay() : combineValuedReturnSeries(opened, startDay);
}

/** Prices as a % change since the first: the benchmark has no flows, so this is its return. */
function normalizeToPercentReturns(dataPoints: PerformanceDataPoint[]): PerformanceDataPoint[] {
  if (!dataPoints.length) return [];
  const firstValue = dataPoints[0]!.value;
  if (firstValue === 0) return dataPoints.map((p) => ({ date: p.date, value: 0 }));
  return dataPoints.map((p) => ({
    date: p.date,
    value: ((p.value - firstValue) / firstValue) * 100,
  }));
}

/**
 * Service for providing portfolio dashboard data
 */
/**
 * Portfolios belong to the household, so a request (which carries the tenant) sees the
 * partner's portfolios too. Without a tenant (worker paths) this falls back to the owner.
 */
export class PortfolioDashboardService {
  /**
   * One portfolio from the period's start snapshot to its live value; see `measurePortfolioPeriod`.
   * The live value is in the viewer's currency, so the start snapshot and the trades in the period
   * are read in it too.
   */
  private async loadPeriodInputs(appuser: Appuser, portfolioKey: number, periodStartDate: Date, liveValue: number, tenantKey?: number): Promise<PeriodInputs> {
    const viewerCurrency = await resolveViewerCurrency(appuser);
    const [recorded, startSnapshot] = await Promise.all([
      portfolioHoldingsService.getInvestmentCashFlows(appuser, tenantKey, portfolioKey, { withHoldings: true }),
      findSnapshotPointOnOrBefore(portfolioKey, periodStartDate, viewerCurrency),
    ]);
    const flows = await loadCashFlowsInViewerCurrency(recorded, viewerCurrency, periodFlowsSince(periodStartDate, startSnapshot));
    return { currency: viewerCurrency, flows, liveValue, portfolioKey, startSnapshot };
  }

  /**
   * The period's time- and money-weighted returns of one or more portfolios, from each one's start
   * snapshot through its daily snapshots to its live value; several are measured as one household
   * (see `periodReturnsOf`).
   */
  private async loadPeriodReturns(appuser: Appuser, inputs: PeriodInputs[], periodStartDate: Date, tenantKey?: number): Promise<PeriodReturns> {
    if (inputs.length === 0) return UNKNOWN_PERIOD_RETURNS;
    const viewerCurrency = await resolveViewerCurrency(appuser);
    const since = new Date(Math.min(...inputs.map((input) => periodFlowsSince(periodStartDate, input.startSnapshot).getTime())));
    const from = new Date(`${utcDay(since)}T00:00:00.000Z`);
    const snapshots = await loadPortfolioSnapshotValues(inputs.map((input) => input.portfolioKey), from, tenantKey);
    const byPortfolio = await snapshotSeriesInViewerCurrency(snapshots, viewerCurrency, { from, to: new Date() });
    return periodReturnsOf(inputs.map((input) => periodReturnSeries({
      end: { kind: 'live', value: input.liveValue },
      flows: input.flows,
      fromDate: periodStartDate,
      snapshots: byPortfolio.get(input.portfolioKey) ?? [],
      startSnapshot: input.startSnapshot,
    })));
  }

  /** `summary.periodReturns` when the client asked for it; unknown (`inputs` null) with an invalid holding or one with no current value. */
  private async periodReturnsSummary(appuser: Appuser, inputs: null | PeriodInputs[], periodStartDate: Date, options: DashboardOptions, tenantKey?: number): Promise<Pick<DashboardSummary, 'periodReturns'>> {
    if (!options.includePeriodReturns) return {};
    return { periodReturns: inputs ? await this.loadPeriodReturns(appuser, inputs, periodStartDate, tenantKey) : UNKNOWN_PERIOD_RETURNS };
  }

  /**
   * The summary and breakdown of every household portfolio together. `members` keeps the
   * portfolios those members own, a former member's as Shared (`aggregatePortfolioScope`), so every
   * figure (value, gains, return, counts) is theirs alone. A portfolio excluded from the aggregate
   * dashboard counts in none of them; it is listed last in the breakdown, marked, with no weight.
   */
  async getAggregateDashboard(appuser: Appuser, period: Period = 'YTD', tenantKey?: number, options: DashboardOptions = {}, members?: MemberFilter): Promise<AggregateDashboardResponse> {
    if (!appuser.currencyKey.code) await DI.em.populate(appuser, ['currencyKey']);
    const { excluded, included: selected } = await aggregatePortfolioScope(DI.em, tenantKey, members);
    const portfolios = await DI.em.find(
      Portfolio,
      { deletedAt: undefined, ...portfolioScope(appuser, tenantKey), ...(selected ? { portfolioKey: { $in: selected } } : {}) },
      { populate: ['currencyKey'] },
    );

    // Get all holdings across those portfolios
    const holdings = await portfolioHoldingsService.getPortfoliosHoldings(appuser, tenantKey, selected, options.timeZone);
    const hasInvalidHoldings = holdings.some((holding) => holding.isInvalid);

    // Calculate totals, the gains over the holdings that can be measured (see holdingFigures)
    const validHoldings = filterValidHoldings(holdings);
    const figures = holdingFigures(holdings);
    const realized = await portfolioHoldingsService.getRealizedGains(appuser, selected, tenantKey, options.timeZone);
    const { feeConversionIncompleteAssetKeys, totalCostBasisOfSold, totalRealizedGains } = realized;
    const unrealizedGains = validHoldings.reduce((sum, h) => sum + (h.unrealizedGains || 0), 0);
    const totalGainLoss = unrealizedGains + totalRealizedGains;
    const totalCostBasis = figures.costBasis + totalCostBasisOfSold;
    const totalGainLossPercent = totalCostBasis > 0 ? (totalGainLoss / totalCostBasis) * 100 : 0;

    // Build portfolio breakdown. Each portfolio is valued as the portfolio list and net worth
    // value it, and the total is their sum, so every surface shows the same figures.
    const portfolioBreakdown: Omit<PortfolioBreakdownItem, 'weight'>[] = [];
    const periodStartDate = getPeriodStartDate(period);
    const periodInputs: PeriodInputs[] = [];
    // The period return is unknown when a holding has no current value: today's value would leave it out.
    const measurable = !hasInvalidHoldings && figures.isPriced;

    for (const portfolio of portfolios) {
      const { gainPercent: portfolioGain, isComplete: portfolioComplete, value: portfolioValue } = this.breakdownFigures(await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolio.portfolioKey, tenantKey, { timeZone: options.timeZone }));

      if (measurable) periodInputs.push(await this.loadPeriodInputs(appuser, portfolio.portfolioKey, periodStartDate, portfolioValue, tenantKey));

      portfolioBreakdown.push({
        currency: appuser.currencyKey.code || 'EUR',
        excluded: false,
        gainPercent: portfolioGain,
        isComplete: portfolioComplete,
        name: portfolio.name,
        portfolioKey: portfolio.portfolioKey,
        value: portfolioValue,
      });
    }
    const totalValue = sumMoney(portfolioBreakdown.map((item) => item.value));

    // Net of the money put in during the period, so new contributions are not counted as return.
    const periodReturn = measurable ? combinePeriodMeasures(periodInputs.map((inputs) => periodFigures(periodOf(inputs, periodStartDate))), appuser.currencyKey.code).changePercent : null;
    const periodReturns = await this.periodReturnsSummary(appuser, measurable ? periodInputs : null, periodStartDate, options, tenantKey);

    // Get unique asset count
    const uniqueAssets = new Set(validHoldings.map((h) => h.financialAssetKey));

    const excludedRows: PortfolioBreakdownItem[] = [];
    for (const portfolio of excluded) {
      excludedRows.push({ ...this.breakdownFigures(await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolio.portfolioKey, tenantKey, { timeZone: options.timeZone })), currency: appuser.currencyKey.code || 'EUR', excluded: true, name: portfolio.name, portfolioKey: portfolio.portfolioKey, weight: 0 });
    }

    return {
      portfolios: [
        ...portfolioBreakdown
          .map((item) => ({ ...item, weight: totalValue > 0 ? (item.value / totalValue) * 100 : 0 }))
          .toSorted((a, b) => b.value - a.value),
        ...excludedRows.toSorted((a, b) => b.value - a.value),
      ],
      summary: {
        assetCount: uniqueAssets.size,
        ...completenessSummary(figures, realized, options),
        currency: appuser.currencyKey.code || 'EUR',
        ...feeConversionSummary(feeConversionIncompleteAssetKeys, options),
        lastUpdated: new Date().toISOString(),
        periodLabel: period,
        periodReturn,
        ...periodReturns,
        portfolioCount: portfolios.length,
        realizedGains: totalRealizedGains,
        totalGainLoss,
        totalGainLossPercent,
        totalValue,
        unrealizedGains,
      },
    };
  }

  /**
   * One breakdown row's value (as the portfolio list and net worth value it) and gain on cost, over
   * the holdings that can be measured (see holdingFigures); `isComplete` says whether that is all.
   */
  private breakdownFigures(holdings: PortfolioHolding[]): Pick<PortfolioBreakdownItem, 'gainPercent' | 'isComplete' | 'value'> {
    const value = valuePortfolioHoldings(holdings).value;
    const { costBasis, isComplete, measuredValue } = holdingFigures(holdings);
    return { gainPercent: costBasis > 0 ? ((measuredValue - costBasis) / costBasis) * 100 : 0, isComplete, value };
  }

  /**
   * Get individual portfolio dashboard data
   */
  async getPortfolioDashboard(
    appuser: Appuser,
    portfolioId: number,
    period: Period = 'YTD',
    tenantKey?: number,
    options: DashboardOptions = {},
  ): Promise<IndividualDashboardResponse> {
    if (!appuser.currencyKey.code) await DI.em.populate(appuser, ['currencyKey']);
    // Get portfolio
    const portfolio = await DI.em.findOne(
      Portfolio,
      { deletedAt: undefined, portfolioKey: portfolioId, ...portfolioScope(appuser, tenantKey) },
      { populate: ['currencyKey'] },
    );

    if (!portfolio) {
      throw new NotFoundError('Portfolio not found');
    }

    // Get holdings
    const holdings = await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolioId, tenantKey, { timeZone: options.timeZone });
    const hasInvalidHoldings = holdings.some((holding) => holding.isInvalid);

    // Calculate totals, the gains over the holdings that can be measured (see holdingFigures)
    const validHoldings = filterValidHoldings(holdings);
    const figures = holdingFigures(holdings);
    const realized = await portfolioHoldingsService.getRealizedGains(appuser, portfolioId, tenantKey, options.timeZone);
    const { feeConversionIncompleteAssetKeys, totalCostBasisOfSold, totalRealizedGains } = realized;
    const totalValue = valuePortfolioHoldings(holdings).value;
    const unrealizedGains = validHoldings.reduce((sum, h) => sum + (h.unrealizedGains || 0), 0);
    const totalGainLoss = unrealizedGains + totalRealizedGains;
    const totalCostBasis = figures.costBasis + totalCostBasisOfSold;
    const totalGainLossPercent = totalCostBasis > 0 ? (totalGainLoss / totalCostBasis) * 100 : 0;

    // Period return, net of the money put in during the period; unknown when a holding has no
    // current value, as today's value would leave it out.
    const periodStartDate = getPeriodStartDate(period);
    const periodInputs = hasInvalidHoldings || !figures.isPriced ? null : await this.loadPeriodInputs(appuser, portfolioId, periodStartDate, totalValue, tenantKey);
    const periodReturn = periodInputs ? measurePortfolioPeriod(periodOf(periodInputs, periodStartDate)).changePercent : null;
    const periodReturns = await this.periodReturnsSummary(appuser, periodInputs ? [periodInputs] : null, periodStartDate, options, tenantKey);

    // Calculate quick stats
    const sortedByWeight = validHoldings
      .filter((h): h is typeof h & { allocation: number } => h.allocation != null)
      .toSorted((a, b) => b.allocation - a.allocation);
    const sortedByGain = validHoldings
      .filter((h): h is typeof h & { unrealizedGainsPercentage: number } => h.unrealizedGainsPercentage != null)
      .toSorted((a, b) => b.unrealizedGainsPercentage - a.unrealizedGainsPercentage);

    const quickStats: QuickStats = {
      bestPerformer:
        sortedByGain[0]
          ? {
              change: sortedByGain[0].unrealizedGainsPercentage,
              ticker: sortedByGain[0].financialAssetSymbol,
            }
          : null,
      biggestPosition:
        sortedByWeight[0]
          ? { ticker: sortedByWeight[0].financialAssetSymbol, weight: sortedByWeight[0].allocation }
          : null,
      holdingsCount: validHoldings.length,
      worstPerformer: (() => {
        const worst = sortedByGain.at(-1);
        return worst
          ? {
              change: worst.unrealizedGainsPercentage,
              ticker: worst.financialAssetSymbol,
            }
          : null;
      })(),
    };

    return {
      quickStats,
      summary: {
        assetCount: validHoldings.length,
        ...completenessSummary(figures, realized, options),
        currency: appuser.currencyKey.code || 'EUR',
        ...feeConversionSummary(feeConversionIncompleteAssetKeys, options),
        lastUpdated: new Date().toISOString(),
        periodLabel: period,
        periodReturn,
        ...periodReturns,
        realizedGains: totalRealizedGains,
        totalGainLoss,
        totalGainLossPercent,
        totalValue,
        unrealizedGains,
      },
    };
  }



  /**
   * Start-of-period price for MANY assets in one query per source (`DISTINCT ON`, served by
   * `financial_asset_price_asset_date_desc_idx`), rather than one query per holding against a
   * small connection pool. With `tenantKey`, the household's price overrides count as well.
   */
  private async getHoldingStartPrices(financialAssetKeys: number[], periodStartDate: Date, tenantKey?: number): Promise<Map<number, number>> {
    const prices = await assetPriceService.getPricesAsOf(financialAssetKeys, periodStartDate, tenantKey);
    return new Map([...prices].filter(([, price]) => Number.isFinite(price.price)).map(([assetKey, price]) => [assetKey, price.price]));
  }



  /**
   * The value and return chart: one portfolio's, or with `portfolioId` null every household
   * portfolio's together, less those excluded from the aggregate dashboard. `members` (the
   * aggregate only) keeps the portfolios those members own, a former member's as Shared
   * (`portfoliosOfMembers`), as the portfolio performance report does.
   */
  async getPerformanceData(
    appuser: Appuser,
    portfolioId: null | number,
    period: Period = 'YTD',
    tenantKey?: number,
    members?: MemberFilter,
  ): Promise<PerformanceResponse> {
    const periodStartDate = getPeriodStartDate(period);
    const fromStr = format(periodStartDate, 'yyyy-MM-dd');
    const toStr = format(new Date(), 'yyyy-MM-dd');

    // Determine benchmark symbol
    let benchmarkSymbol = DEFAULT_BENCHMARK_SYMBOL;
    if (portfolioId) {
      const portfolio = await DI.em.findOne(
        Portfolio,
        { deletedAt: undefined, portfolioKey: portfolioId, ...portfolioScope(appuser, tenantKey) },
        { populate: ['currencyKey'] },
      );

      if (!portfolio) {
        throw new Error('Portfolio not found');
      }

      if (portfolio.benchmarkSymbol) {
        benchmarkSymbol = portfolio.benchmarkSymbol;
      }
    }

    // Fetch benchmark data in parallel with portfolio data
    const benchmarkPromise = assetPriceService.getBenchmarkHistoricalPrices(benchmarkSymbol, fromStr, toStr);
    // A single portfolio was found (and scoped) above; the aggregate is every household portfolio,
    // or the ones the member filter keeps, less the excluded ones.
    const portfolioIds = portfolioId
      ? [portfolioId]
      : await this.aggregatePortfolioKeys(appuser, tenantKey, members);
    const charted = new Set(portfolioIds);
    // Only the charted portfolios' holdings decide whether the chart can be drawn: another
    // member's oversold position does not blank a member's own chart.
    const holdings = portfolioId
      ? await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolioId, tenantKey)
      : (await portfolioHoldingsService.getPortfoliosHoldings(appuser, tenantKey)).filter((holding) => holding.portfolioKey == null || charted.has(holding.portfolioKey));

    if (holdings.some((holding) => holding.isInvalid)) {
      const benchmarkPrices = await benchmarkPromise;
      const benchmarkStatus = getBenchmarkStatus('empty', benchmarkPrices);
      return {
        benchmarkDataPoints: benchmarkPrices,
        benchmarkStatus,
        benchmarkSymbol,
        dataPoints: [],
        minDataPointsForComparison: MIN_PERFORMANCE_DATA_POINTS,
        normalizedBenchmarkDataPoints: normalizeToPercentReturns(benchmarkPrices),
        normalizedDataPoints: [],
        period,
        portfolioHistoryStatus: 'empty',
        readiness: {
          benchmark: { status: benchmarkStatus },
          performance: { status: 'empty' },
        },
      };
    }

    const [history, benchmarkPrices] = await Promise.all([
      this.loadHistoryInViewerCurrency(appuser, portfolioIds, periodStartDate, tenantKey),
      benchmarkPromise,
    ]);
    const { completeness, dataPoints, normalizedDataPoints } = history;
    const portfolioHistoryStatus = getPortfolioHistoryStatus(dataPoints);
    const filteredBenchmarkPrices = filterBenchmarkToPortfolioRange(benchmarkPrices, dataPoints);
    const benchmarkStatus = getBenchmarkStatus(portfolioHistoryStatus, filteredBenchmarkPrices);

    return {
      benchmarkDataPoints: filteredBenchmarkPrices,
      benchmarkStatus,
      benchmarkSymbol,
      completeness,
      dataPoints,
      minDataPointsForComparison: MIN_PERFORMANCE_DATA_POINTS,
      normalizedBenchmarkDataPoints: normalizeToPercentReturns(filteredBenchmarkPrices),
      normalizedDataPoints,
      period,
      portfolioHistoryStatus,
      readiness: {
        benchmark: { status: benchmarkStatus },
        performance: { status: portfolioHistoryStatus },
      },
    };
  }

  /** The aggregate chart's portfolios: the household's (the user's without a tenant), narrowed by the member filter, less the excluded ones. */
  private async aggregatePortfolioKeys(appuser: Appuser, tenantKey: number | undefined, members: MemberFilter | undefined): Promise<number[]> {
    return (await aggregatePortfolioKeys(DI.em, tenantKey, members))
      ?? (await DI.em.find(Portfolio, { deletedAt: undefined, ...portfolioScope(appuser, tenantKey) })).map((portfolio) => portfolio.portfolioKey);
  }

  /**
   * The portfolios' daily history in the viewer's currency, and its time-weighted return. Each
   * snapshot is read in the currency it was stored in (its owner's, or the portfolio's when no
   * owner-currency value was stored) and converted at its day's rate; see `historyInViewerCurrency`.
   * The return is measured as the period returns are, with each portfolio's own buys and sales as
   * flows, and opens where they do (`openReturnSeries`): a first buy counts from the price paid,
   * so the first day need not be 0. Each day with a trade is marked.
   */
  private async loadHistoryInViewerCurrency(appuser: Appuser, portfolioIds: number[], periodStartDate: Date, tenantKey?: number): Promise<{ completeness: PerformanceCompleteness; dataPoints: ValueDataPoint[]; normalizedDataPoints: PerformanceDataPoint[] }> {
    const viewerCurrency = await resolveViewerCurrency(appuser);
    if (portfolioIds.length === 0) return { completeness: { currencyCode: viewerCurrency, incompleteDates: [], isComplete: true }, dataPoints: [], normalizedDataPoints: [] };

    const window = { from: periodStartDate, to: new Date() };
    const [snapshots, startSnapshots, recordedFlows] = await Promise.all([
      loadPortfolioSnapshotValues(portfolioIds, periodStartDate, tenantKey),
      Promise.all(portfolioIds.map((portfolioKey) => findSnapshotPointOnOrBefore(portfolioKey, periodStartDate, viewerCurrency))),
      Promise.all(portfolioIds.map((portfolioKey) => portfolioHoldingsService.getInvestmentCashFlows(appuser, tenantKey, portfolioKey, { withHoldings: true }))),
    ]);
    const rates = await loadRateTable(DI.em, historyRatePairs(snapshots, viewerCurrency), window, FEED_RATES_ONLY);
    const { dataPoints, incompleteDates } = historyInViewerCurrency(snapshots, viewerCurrency, rates);
    const completeness = { currencyCode: viewerCurrency, incompleteDates, isComplete: incompleteDates.length === 0 };
    const firstDay = dataPoints[0]?.date;
    if (!firstDay) return { completeness, dataPoints, normalizedDataPoints: [] };

    const periodStartDay = new Date(`${utcDay(periodStartDate)}T00:00:00.000Z`);
    // Beside others, one that opens on a day without a whole value is carried from its last one: left
    // out, it would let a small portfolio stand for all of them. Alone, its line waits for a whole day.
    const unopened = portfolioIds.length > 1 ? portfolioIds.filter((_, index) => startSnapshots[index]?.value === null) : [];
    const lastWhole = await loadLastWholePoints(unopened, periodStartDay, viewerCurrency, tenantKey);
    const flowsByPortfolio = new Map(await Promise.all(portfolioIds.map(async (portfolioKey, index) =>
      [portfolioKey, await loadCashFlowsInViewerCurrency(recordedFlows[index] ?? [], viewerCurrency, periodFlowsSince(periodStartDay, lastWhole.get(portfolioKey) ?? startSnapshots[index] ?? null))] as const)));
    const valuesByPortfolio = await snapshotSeriesInViewerCurrency(snapshots, viewerCurrency, window);
    // One with a value before the period but none in it keeps its weight, unless it was sold since.
    const combined = openReturnSeries(portfolioIds.map((portfolioKey, index) => ({
      flows: flowsByPortfolio.get(portfolioKey) ?? [],
      isOpenedInGap: lastWhole.has(portfolioKey),
      snapshots: valuesByPortfolio.get(portfolioKey) ?? [],
      startSnapshot: lastWhole.get(portfolioKey) ?? startSnapshots[index] ?? null,
    })).filter(({ snapshots: values, startSnapshot }) => values.length > 0 || startSnapshot?.value != null), periodStartDay, firstDay);
    const days = new Set(dataPoints.map((point) => point.date));
    const normalizedDataPoints = calculateTimeWeightedReturn(combined.snapshots, combined.flows).index.filter((point) => days.has(point.date));

    const contributions = netContributionsByDay([...flowsByPortfolio.values()].flat());
    const marked = dataPoints.map((point) => (contributions.has(point.date) ? { ...point, netContribution: contributions.get(point.date) ?? null } : point));
    return { completeness, dataPoints: marked, normalizedDataPoints };
  }

  /**
   * The allocation of one portfolio, or with `portfolioId` null of every household portfolio
   * together, less those excluded from the aggregate dashboard; `members` (the aggregate only)
   * keeps the portfolios those members own.
   */
  async getAllocation(appuser: Appuser, portfolioId: null | number, tenantKey?: number, members?: MemberFilter): Promise<AllocationResponse> {
    const holdings = portfolioId
      ? await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolioId, tenantKey)
      : await portfolioHoldingsService.getPortfoliosHoldings(appuser, tenantKey, await aggregatePortfolioKeys(DI.em, tenantKey, members));
    const validHoldings = filterValidHoldings(holdings);
    const pricedHoldings = validHoldings.filter((h): h is typeof h & { currentValue: number } => h.currentValue != null);

    const totalValue = pricedHoldings.reduce((sum, h) => sum + h.currentValue, 0);

    // Group by asset type
    const byTypeMap = new Map<string, number>();
    for (const holding of pricedHoldings) {
      const type = holding.financialAssetType || 'Other';
      const currentValue = byTypeMap.get(type) || 0;
      byTypeMap.set(type, currentValue + holding.currentValue);
    }

    const byType: AllocationItem[] = Array.from(byTypeMap.entries())
      .map(([type, value]) => ({
        percentage: totalValue > 0 ? (value / totalValue) * 100 : 0,
        type,
        value,
      }))
      .toSorted((a, b) => b.value - a.value);

    // Group by individual asset
    const byAsset: AllocationItem[] = pricedHoldings
      .map((h) => ({
        percentage: totalValue > 0 ? (h.currentValue / totalValue) * 100 : 0,
        type: h.financialAssetSymbol,
        value: h.currentValue,
      }))
      .toSorted((a, b) => b.value - a.value);

    // Group by real sector via financial_asset → company → sector join
    const assetKeys = pricedHoldings.map((h) => h.financialAssetKey).filter(Boolean);
    let bySector: AllocationItem[] = [];

    if (assetKeys.length > 0) {
      const sectorRows = await sqlQuery(DI.em)
        .selectFrom('financial_asset as fa')
        .leftJoin('financial_asset_company as fac', 'fa.financial_asset_company_key', 'fac.financial_asset_company_key')
        .leftJoin('financial_asset_sector as fas', 'fac.financial_asset_sector_key', 'fas.financial_asset_sector_key')
        .select(['fa.financial_asset_key', sql<string>`COALESCE(fas.name, 'Other')`.as('sector_name')])
        .where(anyOf('fa.financial_asset_key', assetKeys))
        .execute() as { financial_asset_key: number; sector_name: string }[];

      const sectorMap = new Map<number, string>();
      for (const row of sectorRows) {
        sectorMap.set(row.financial_asset_key, row.sector_name);
      }

      const bySectorMap = new Map<string, number>();
      for (const holding of pricedHoldings) {
        const sectorName = sectorMap.get(holding.financialAssetKey) || 'Other';
        const currentValue = bySectorMap.get(sectorName) || 0;
        bySectorMap.set(sectorName, currentValue + holding.currentValue);
      }

      bySector = Array.from(bySectorMap.entries())
        .map(([type, value]) => ({
          percentage: totalValue > 0 ? (value / totalValue) * 100 : 0,
          type,
          value,
        }))
        .toSorted((a, b) => b.value - a.value);
    }

    // Group by asset class via financial_asset → financial_asset_type → asset_class join
    let byAssetClass: AllocationItem[] = [];
    const unclassifiedHoldings: UnclassifiedHolding[] = [];

    if (assetKeys.length > 0) {
      const assetClassRows = (await sqlQuery(DI.em)
        .selectFrom('financial_asset as fa')
        .leftJoin('financial_asset_type as fat', 'fa.financial_asset_type_key', 'fat.financial_asset_type_key')
        .leftJoin('asset_class as ac', 'fat.asset_class_key', 'ac.asset_class_key')
        .select([
          'fa.financial_asset_key',
          'fa.name as asset_name',
          sql<string>`COALESCE(ac.name, 'Unclassified')`.as('asset_class_name'),
        ])
        .where(anyOf('fa.financial_asset_key', assetKeys))
        .execute()) as { asset_class_name: string; asset_name: string; financial_asset_key: number }[];

      const assetClassMap = new Map<number, string>();
      for (const row of assetClassRows) {
        assetClassMap.set(row.financial_asset_key, row.asset_class_name);
      }

      const byAssetClassMap = new Map<string, number>();
      for (const holding of pricedHoldings) {
        const assetClassName = assetClassMap.get(holding.financialAssetKey) || 'Unclassified';
        const currentValue = byAssetClassMap.get(assetClassName) || 0;
        byAssetClassMap.set(assetClassName, currentValue + holding.currentValue);

        if (assetClassName === 'Unclassified') {
          unclassifiedHoldings.push({ name: holding.financialAssetName, value: holding.currentValue });
        }
      }

      byAssetClass = Array.from(byAssetClassMap.entries())
        .map(([type, value]) => ({
          percentage: totalValue > 0 ? (value / totalValue) * 100 : 0,
          type,
          value,
        }))
        .toSorted((a, b) => b.value - a.value);
    }

    // Drift + guidance are portfolio-specific (target allocation is stored per-Portfolio)
    let driftRows: AssetClassDrift[] | undefined;
    let guidanceText: null | string | undefined;

    if (portfolioId) {
      const portfolio = await DI.em.findOne(Portfolio, { deletedAt: undefined, portfolioKey: portfolioId });
      if (portfolio?.targetAllocation) {
        const currentByAssetClass = Object.fromEntries(byAssetClass.map((item) => [item.type, item.percentage]));
        driftRows = computeAllocationDrift(currentByAssetClass, portfolio.targetAllocation);
        guidanceText = generateGuidanceText(driftRows);
      }
    }

    return { byAsset, byAssetClass, bySector, byType, driftRows, guidanceText, unclassifiedHoldings };
  }

  /**
   * The period's top gainers and losers of one portfolio, or with `portfolioId` null of every
   * household portfolio together, less those excluded from the aggregate dashboard; `members`
   * (the aggregate only) keeps the portfolios those members own.
   */
  async getTopMovers(
    appuser: Appuser,
    portfolioId: null | number,
    period: Period = 'YTD',
    limit = 5,
    tenantKey?: number,
    members?: MemberFilter,
  ): Promise<TopMoversResponse> {
    const holdings = portfolioId
      ? await portfolioHoldingsService.getPortfolioHoldings(appuser, portfolioId, tenantKey)
      : await portfolioHoldingsService.getPortfoliosHoldings(appuser, tenantKey, await aggregatePortfolioKeys(DI.em, tenantKey, members));

    const eligibleHoldings = filterValidHoldings(holdings).filter((h) => h.currentValue != null);
    if (eligibleHoldings.length < MIN_TOP_MOVERS_HOLDINGS) {
      return { gainers: [], losers: [], period };
    }

    const periodStartDate = getPeriodStartDate(period);
    const startPrices = await this.getHoldingStartPrices(
      eligibleHoldings.map((holding) => holding.financialAssetKey),
      periodStartDate,
      tenantKey,
    );
    // The change is the security's own move: both prices in the asset's currency, since stored
    // prices are. The contribution is then today's value (viewer's currency) times that move.
    const movers = eligibleHoldings.map((holding) => {
        const currentValue = holding.currentValue ?? 0;
        const sameCurrency = holding.financialAssetCurrencyCode == null || holding.financialAssetCurrencyCode === holding.currency;
        const currentPrice = holding.currentPriceInAssetCurrency ?? (sameCurrency ? holding.currentPrice : null) ?? null;
        const startPrice = startPrices.get(holding.financialAssetKey) ?? null;

        if (currentPrice == null || startPrice == null || !Number.isFinite(currentPrice) || !Number.isFinite(startPrice) || startPrice <= 0) {
          return {
            change: holding.unrealizedGainsPercentage ?? 0,
            contribution: holding.unrealizedGains ?? 0,
            holding,
          };
        }

        const change = ((currentPrice - startPrice) / startPrice) * 100;
        const contributionFromChange = 100 + change !== 0 ? currentValue * (change / (100 + change)) : null;
        // Quantity times a start price is in the viewer's currency only when the asset's is the same.
        const directContribution = sameCurrency ? currentValue - holding.quantity * startPrice : Number.NaN;

        return {
          change,
          contribution:
            contributionFromChange != null && Number.isFinite(contributionFromChange)
              ? contributionFromChange
              : Number.isFinite(directContribution)
                ? directContribution
                : holding.unrealizedGains ?? 0,
          holding,
        };
    });

    const sortedHoldings = movers.toSorted((a, b) => b.change - a.change);

    const gainers: TopMover[] = sortedHoldings
      .filter((m) => m.change > 0)
      .slice(0, limit)
      .map((m) => ({
        change: m.change,
        contribution: m.contribution,
        logoUrl: m.holding.financialAssetLogoUrl,
        name: m.holding.financialAssetName,
        ticker: m.holding.financialAssetSymbol,
      }));

    const losers: TopMover[] = sortedHoldings
      .filter((m) => m.change < 0)
      .slice(-limit)
      .reverse()
      .map((m) => ({
        change: m.change,
        contribution: m.contribution,
        logoUrl: m.holding.financialAssetLogoUrl,
        name: m.holding.financialAssetName,
        ticker: m.holding.financialAssetSymbol,
      }));

    return { gainers, losers, period };
  }
}

function portfolioScope(appuser: Appuser, tenantKey?: number): { portfolioOwnerAppuserKey: Appuser } | { tenantKey: { tenantKey: number } } {
  return tenantKey == null ? { portfolioOwnerAppuserKey: appuser } : { tenantKey: { tenantKey } };
}

export default new PortfolioDashboardService();
