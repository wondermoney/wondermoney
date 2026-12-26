import { sql } from 'kysely';

import { DI } from '@app/app';
import { anyOf, sqlQuery } from '@app/database/sql';
import type { Appuser } from '@entity/Appuser';
import type { MemberFilter } from '@service/household/member-attribution';

import portfolioHoldingsService from './portfolio-holdings.service';
import { filterValidHoldings } from './portfolio-holdings.utils';
import { aggregatePortfolioKeys } from './portfolio-member-scope';
import {
  calculateMaxDrawdown,
  calculateMoneyWeightedAnnualYield,
  calculateTotalReturn,
  calculateVolatility,
  determineRiskLevel,
  type InvestmentCashFlow,
  MIN_METRICS_HISTORY_SNAPSHOTS,
  type PortfolioValueSnapshot,
} from './portfolio-metrics.utils';
import { combineValuedReturnSeriesFrom, isWholeSnapshot, loadCashFlowsInViewerCurrency, loadLastWholePoints, type PeriodCashFlow, periodFlowsSince, resolveViewerCurrency, snapshotSeriesInViewerCurrency } from './portfolio-period-performance';
import portfolioSnapshotService from './portfolio-snapshot.service';

type MetricsHistoryStatus = 'empty' | 'insufficient_history' | 'ready';

interface PortfolioMetrics {
  annualYield: null | number;
  assetAllocation: Record<string, number>;
  currentValue: number;
  maxDrawdown: null | number;
  readiness: PortfolioMetricsReadiness;
  riskLevel: 'High' | 'Low' | 'Medium' | null;
  sharpeRatio: null | number;
  totalReturn: number;
  /** The legacy numeric return covers only measurable positions; true when any position was omitted. */
  totalReturnIncomplete: boolean;
  volatility: null | number;
}

interface PortfolioMetricsReadiness {
  allocation: { status: 'ready' };
  holdings: { status: 'ready' };
  performance: { status: MetricsHistoryStatus };
  riskMetrics: { status: 'insufficient_history' | 'ready' };
}

/** The household's daily value and the trades in it, for the risk metrics. */
interface RiskHistory {
  /** The days with a snapshot of everything held. */
  days: number;
  /** Null when the history cannot be measured. */
  flows: InvestmentCashFlow[] | null;
  snapshots: PortfolioValueSnapshot[];
}

const NO_RISK_HISTORY: RiskHistory = { days: 0, flows: null, snapshots: [] };

/**
 * Service for calculating portfolio performance metrics
 */
class PortfolioMetricsService {
  /**
   * Calculate total portfolio value from holdings
   */
  private calculateTotalValue(holdings: { currentValue: null | number }[]): number {
    return holdings.reduce((sum, holding) => sum + (holding.currentValue || 0), 0);
  }

  /**
   * Calculate asset allocation breakdown by asset type
   */
  private calculateAssetAllocation(
    holdings: { currentValue: null | number; financialAssetType: string }[],
    totalValue: number,
  ): Record<string, number> {
    if (totalValue === 0) {
      return {};
    }

    return holdings.reduce<Record<string, number>>(
      (acc, holding) => {
        const type = holding.financialAssetType;
        acc[type] ||= 0;
        acc[type] += ((holding.currentValue || 0) / totalValue) * 100;
        return acc;
      },
      {},
    );
  }


  /**
   * Calculate Sharpe Ratio: (annualized return - risk-free rate) / volatility
   * Uses a fixed 4.5% reference rate for every currency, not a live market rate.
   * Both return and volatility always read the whole available history.
   * Every term is an annual percentage — the yield, the rate, and the volatility
   * annualised from calendar-day returns by sqrt(365) — so the ratio is per year.
   * It inherits both minimum-history gates and is null until a year of cash flows
   * and three months of volatility exist.
   */
  private calculateSharpeRatio(annualizedReturn: null | number, volatility: null | number): null | number {
    if (annualizedReturn === null || volatility === null || volatility === 0) return null;
    const riskFreeRate = 4.5; // Default risk-free rate
    return (annualizedReturn - riskFreeRate) / volatility;
  }

  /**
   * The household's daily portfolio value in the viewer's currency, for the risk metrics. Each
   * snapshot is read in the currency it was stored in and converted at the rate in force at the end
   * of its day. `days` counts the days with a snapshot, converted or not; a zero stored for want of a
   * price is none, and neither is a day on which only some holdings had one.
   *
   * `flows` are the buys and sales behind `snapshots`, or null when the series cannot be measured: a
   * snapshot or a trade has no rate. A portfolio with no value on a day is carried at its last one, or
   * left out with its trades when it never had one, also before `fromDate` (`combineValuedReturnSeries`): counted at nothing, it
   * would read as a loss. Risk is measured between consecutive days, so the last day only some holdings
   * had a value is carried too: what changed meanwhile counts on the whole day after it.
   *
   * `tradesOf` loads the recorded buys and sales of one portfolio.
   */
  private async getPortfolioSnapshots(
    appuser: Appuser,
    viewerCurrency: string,
    tradesOf: (portfolioKey: number) => Promise<InvestmentCashFlow[]>,
    fromDate?: Date,
    tenantKey?: number,
    portfolios?: readonly number[],
  ): Promise<RiskHistory> {
    const rows = (await sqlQuery(DI.em)
      .selectFrom('portfolio_snapshot as ps')
      .innerJoin('portfolio as p', 'ps.portfolio_key', 'p.portfolio_key')
      .leftJoin('currency as appuser_c', 'ps.appuser_currency_key', 'appuser_c.currency_key')
      .leftJoin('appuser as owner', 'p.portfolio_owner_appuser_key', 'owner.appuser_key')
      .leftJoin('currency as owner_c', 'owner.currency_key', 'owner_c.currency_key')
      .leftJoin('currency as snapshot_c', 'ps.currency_key', 'snapshot_c.currency_key')
      // The calendar date as text: a `date` column parses to local midnight, which would not line
      // up with the UTC days of the cash flows.
      .select([
        'ps.is_partly_priced',
        'ps.portfolio_key',
        sql<string>`to_char(ps.snapshot_date, 'YYYY-MM-DD')`.as('snapshot_day'),
        sql<null | string>`COALESCE(ps.appuser_currency_total_value, ps.total_value)`.as('total_value'),
        // As `storedSnapshotValue` reads it: a value stored before the owner-currency key was
        // recorded is in the owner's currency.
        sql<null | string>`CASE WHEN ps.appuser_currency_total_value IS NOT NULL THEN COALESCE(appuser_c.code, owner_c.code) ELSE snapshot_c.code END`.as('currency_code'),
      ])
      // Household scope when a tenant is supplied (raw SQL bypasses the filter);
      // else appuser scope (worker path).
      .where((eb) => (tenantKey == null ? eb('p.portfolio_owner_appuser_key', '=', appuser.appuserKey) : eb('p.tenant_key', '=', tenantKey)))
      .where('p.deleted_at', 'is', null)
      .where('ps.deleted_at', 'is', null)
      // A row with no value at all marks a day nothing held could be valued: a day without one.
      .where((eb) => eb.or([eb('ps.appuser_currency_total_value', 'is not', null), eb('ps.total_value', 'is not', null)]))
      .$if(Boolean(fromDate), (query) => query.where('ps.snapshot_date', '>=', fromDate))
      .$if(portfolios != null, (query) => query.where(anyOf('p.portfolio_key', portfolios ?? [])))
      .orderBy('ps.snapshot_date', 'asc')
      .execute()) as { currency_code: null | string; is_partly_priced: boolean | null; portfolio_key: number; snapshot_day: string; total_value: null | number | string }[];

    const recorded = await portfolioSnapshotService.withoutRecordedZeros(rows.map((row) => ({
      currencyCode: row.total_value == null ? null : row.currency_code,
      date: row.snapshot_day,
      isPartlyPriced: row.is_partly_priced,
      portfolioKey: row.portfolio_key,
      value: row.total_value == null ? 0 : Number(row.total_value),
    })));
    const stored = recorded.filter(isWholeSnapshot);
    const days = new Set(stored.map((snapshot) => snapshot.date));
    const whole = new Set(stored.map(({ date, portfolioKey }) => `${portfolioKey}:${date}`));
    const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const carriedDays = new Set(recorded.filter((snapshot) => !isWholeSnapshot(snapshot) && whole.has(`${snapshot.portfolioKey}:${dayAfter(snapshot.date)}`)).map(({ date }) => date));
    const first = stored[0];
    const last = stored.at(-1);
    if (!first || !last) return NO_RISK_HISTORY;
    const window = { from: new Date(`${first.date}T00:00:00Z`), to: new Date(`${last.date}T23:59:59.999Z`) };
    const since = new Date(`${first.date}T00:00:00Z`);
    const values = await snapshotSeriesInViewerCurrency(stored, viewerCurrency, window, { isRounded: false });
    // One with no whole value on the first day opens at what it is carried at from before the period.
    // Every portfolio counts, also one with no row in the period.
    const unopened = fromDate ? [...portfolios ?? await this.portfolioKeysInScope(appuser, tenantKey)].filter((portfolioKey) => !whole.has(`${portfolioKey}:${first.date}`)) : [];
    const lastWhole = await loadLastWholePoints(unopened, since, viewerCurrency, tenantKey, { isRounded: false });
    for (const [portfolioKey, point] of lastWhole) values.set(portfolioKey, [point, ...values.get(portfolioKey) ?? []]);
    // Too few days for any risk metric, or a value that is not known.
    if (days.size < MIN_METRICS_HISTORY_SNAPSHOTS || [...values.values()].some((points) => points.some((point) => point.value === null))) return { days: days.size, flows: null, snapshots: [] };
    const series = await Promise.all([...values].map(async ([portfolioKey, points]) => {
      const trades = await loadCashFlowsInViewerCurrency(await tradesOf(portfolioKey), viewerCurrency, periodFlowsSince(since, lastWhole.get(portfolioKey) ?? null));
      return { flows: trades, snapshots: points };
    }));
    const combined = combineValuedReturnSeriesFrom(series, first.date, carriedDays);
    return {
      days: days.size,
      flows: knownFlows(combined.flows),
      snapshots: combined.snapshots.flatMap(({ day, value }) => (value !== null && (days.has(day) || carriedDays.has(day)) ? [{ day, totalValue: value }] : [])),
    };
  }

  /** The household's portfolios, or without a tenant (the worker) the user's own: those `getPortfolioSnapshots` reads. */
  private async portfolioKeysInScope(appuser: Appuser, tenantKey?: number): Promise<number[]> {
    const rows = (await sqlQuery(DI.em)
      .selectFrom('portfolio as p')
      .select('p.portfolio_key')
      .where((eb) => (tenantKey == null ? eb('p.portfolio_owner_appuser_key', '=', appuser.appuserKey) : eb('p.tenant_key', '=', tenantKey)))
      .where('p.deleted_at', 'is', null)
      .execute()) as { portfolio_key: number }[];
    return rows.map((row) => row.portfolio_key);
  }

  /**
   * The metrics of every household portfolio together, or with `members` of the portfolios those
   * members own (a former member's as Shared): value, allocation, returns and risk alike. A
   * portfolio excluded from the aggregate dashboard is left out (`aggregatePortfolioKeys`).
   */
  async getPortfoliosMetrics(appuser: Appuser, fromDate?: Date, tenantKey?: number, members?: MemberFilter): Promise<{ metrics: PortfolioMetrics }> {
    // The household's portfolios, or those the member filter keeps, less the excluded ones.
    const selected = await aggregatePortfolioKeys(DI.em, tenantKey, members);
    // Get current holdings and their values
    const currentHoldings = await portfolioHoldingsService.getPortfoliosHoldings(appuser, tenantKey, selected);
    const validHoldings = filterValidHoldings(currentHoldings);

    // Calculate total portfolio value
    const totalValue = this.calculateTotalValue(validHoldings);

    // Calculate asset allocation breakdown
    const assetAllocation = this.calculateAssetAllocation(validHoldings, totalValue);

    // Total return on the holdings it can be measured on: a holding with no current value, or whose
    // cost misses an exchange rate, would set a cost against nothing, a made-up loss.
    const measured = validHoldings.filter((h) => h.currentValue != null && h.completeness?.isComplete !== false);
    const costBasis = measured.reduce(
      (sum, h) => sum + h.averageBuyPrice * h.quantity,
      0,
    );

    // Calculate performance metrics
    const totalReturn = calculateTotalReturn(this.calculateTotalValue(measured), costBasis);

    // Every flow in the viewer's currency, at the rate of its date: the live value is in it, and
    // household members record trades in their own currencies. A flow with no rate leaves the
    // metrics that read it unknown.
    const hasInvalidHoldings = currentHoldings.some((holding) => holding.isInvalid);
    const viewerCurrency = await resolveViewerCurrency(appuser);
    const recorded = hasInvalidHoldings ? [] : await portfolioHoldingsService.getInvestmentCashFlows(appuser, tenantKey, selected);
    const cashFlows = await loadCashFlowsInViewerCurrency(recorded, viewerCurrency, new Date(0));

    // Annual yield: money-weighted over every dated buy, sale and dividend, so later
    // contributions do not dilute it the way compounding the cost-basis return did. Unknown while a
    // holding has no current value: its buys would count against nothing, a made-up loss.
    const allFlows = knownFlows(cashFlows);
    const hasUnvaluedHolding = validHoldings.some((holding) => holding.currentValue == null);
    const annualYield = hasInvalidHoldings || hasUnvaluedHolding || !allFlows ? null : calculateMoneyWeightedAnnualYield(allFlows, totalValue, new Date());

    // Get portfolio snapshots for risk metrics. Both periods below read the same trades; a dividend
    // is paid out of the value, so it is none.
    const trades = new Map<number, Promise<InvestmentCashFlow[]>>();
    const tradesOf = (portfolioKey: number) => {
      const loaded = trades.get(portfolioKey)
        ?? portfolioHoldingsService.getInvestmentCashFlows(appuser, tenantKey, portfolioKey, { withHoldings: true }).then((flows) => flows.filter((flow) => flow.kind !== 'DIVIDEND'));
      trades.set(portfolioKey, loaded);
      return loaded;
    };
    const history = hasInvalidHoldings ? NO_RISK_HISTORY : await this.getPortfolioSnapshots(appuser, viewerCurrency, tradesOf, fromDate, tenantKey, selected);
    const { flows: riskFlows, snapshots } = history;

    // Calculate risk metrics. They take each day's trades out of its return, so they need every
    // snapshot, and every trade from the first snapshot on, in the viewer's currency.
    const volatility = riskFlows ? calculateVolatility(snapshots, riskFlows) : null;
    const riskLevel = determineRiskLevel(volatility);
    // Annual yield is all-time, so Sharpe must use all-time volatility too. Keep the selected
    // period for the displayed volatility, risk level and drawdown; reuse it for all-time calls.
    const sharpeHistory = fromDate && annualYield !== null
      ? await this.getPortfolioSnapshots(appuser, viewerCurrency, tradesOf, undefined, tenantKey, selected)
      : history;
    const sharpeVolatility = sharpeHistory === history ? volatility : sharpeHistory.flows ? calculateVolatility(sharpeHistory.snapshots, sharpeHistory.flows) : null;
    const sharpeRatio = this.calculateSharpeRatio(annualYield, sharpeVolatility);
    const maxDrawdown = riskFlows ? calculateMaxDrawdown(snapshots, riskFlows) : null;
    const performanceStatus: MetricsHistoryStatus = history.days === 0 ? 'empty' : history.days < MIN_METRICS_HISTORY_SNAPSHOTS ? 'insufficient_history' : 'ready';

    return {
      metrics: {
        annualYield,
        assetAllocation,
        currentValue: totalValue,
        maxDrawdown,
        readiness: {
          allocation: { status: 'ready' },
          holdings: { status: 'ready' },
          performance: { status: performanceStatus },
          riskMetrics: {
            status: performanceStatus === 'ready' ? 'ready' : 'insufficient_history',
          },
        },
        riskLevel,
        sharpeRatio,
        totalReturn,
        totalReturnIncomplete: measured.length !== currentHoldings.length,
        volatility,
      },
    };
  }
}

/** The flows as `InvestmentCashFlow`s, or null when one has no amount in the viewer's currency. */
function knownFlows(flows: PeriodCashFlow[]): InvestmentCashFlow[] | null {
  const known: InvestmentCashFlow[] = [];
  for (const flow of flows) {
    if (flow.amount == null) return null;
    known.push({ amount: flow.amount, date: flow.date, kind: flow.kind });
  }
  return known;
}

export default new PortfolioMetricsService();
