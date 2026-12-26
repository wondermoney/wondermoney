import { QueryOrder } from '@mikro-orm/core';
import { currencyDecimals } from '@wondermoney/shared';
import type { Big } from 'big.js';
import { format } from 'date-fns';
import { sql } from 'kysely';

import { DI } from '@app/database/di';
import { anyOf, sqlQuery, toDate } from '@app/database/sql';
import type { Appuser } from '@entity/Appuser';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { FEED_RATES_ONLY, loadRateTable, type RateTable } from '@service/currency/exchange-rate';
import { big, Money, roundDisplay, sumMoney, toNumber } from '@utils/money';

import { historyRatePairs, type PortfolioSnapshotValue, snapshotInViewerCurrency, storedSnapshotValue } from './portfolio-history-currency';
import { type InvestmentCashFlow, MIN_ANNUALIZED_RETURN_DAYS, solveXirr } from './portfolio-metrics.utils';
import portfolioSnapshotService from './portfolio-snapshot.service';

export interface MeasurePortfolioPeriodInput {
  /** The viewer's currency, whose decimals the amounts are rounded to; cents when not given. */
  currency?: string;
  end: PeriodEnd;
  /** In the viewer's currency ({@link loadCashFlowsInViewerCurrency}). */
  flows: PeriodCashFlow[];
  fromDate: Date;
  startSnapshot: null | SnapshotPoint;
}

/**
 * A buy, sale or dividend in the viewer's currency. `amount` is null when it cannot be: no rate
 * converts the currency it was recorded in, or that currency is unknown.
 */
export interface PeriodCashFlow {
  amount: null | number;
  date: Date;
  holdsAfter?: InvestmentCashFlow['holdsAfter'];
  kind: InvestmentCashFlow['kind'];
}

export type PeriodEnd =
  | (SnapshotPoint & { kind: 'snapshot' })
  | { kind: 'live'; value: number }
  | { kind: 'unknown'; toDate: Date };

/**
 * How a portfolio did over a period, net of the money put in or taken out. The portfolio
 * performance report and the dashboards' period return both read it, so they agree.
 *
 * - `startValue`: the start snapshot's value. 0 when there is no snapshot and nothing was traded
 *   before the period (the portfolio did not exist yet); null when it held something but there is
 *   no snapshot to say what it was worth, or the snapshot has no rate into the viewer's currency.
 * - `endValue`: the live value, or the end snapshot's value for a period that has ended. Null when
 *   a past period has no snapshot but the portfolio held something.
 * - `netContributions`: buys (with fees) minus sales (net of fees) between the two values. A
 *   portfolio's cash is an asset, so deposits and withdrawals are buys and sales of it. Null when
 *   one of those trades has no amount in the viewer's currency.
 * - `dividends`: paid between the two values; null when one has no amount in the viewer's currency.
 * - `change`: what the market did, `endValue - startValue - netContributions`.
 * - `changePercent`: `change` as a % of `startValue + netContributions`, when that is positive.
 */
export interface PortfolioPeriodMeasure {
  change: null | number;
  changePercent: null | number;
  dividends: null | number;
  endValue: null | number;
  netContributions: null | number;
  startValue: null | number;
  /** Whether anything was traded or paid out inside the period. */
  hadActivity: boolean;
}

/**
 * A snapshot's UTC calendar day (`YYYY-MM-DD`) and value in the viewer's currency: it holds every
 * trade up to the end of that day. A null value is a snapshot that could not be converted into the
 * viewer's currency; the period it bounds cannot be measured.
 */
export interface SnapshotPoint {
  day: string;
  value: null | number;
}

const isTrade = (flow: PeriodCashFlow) => flow.kind === 'BUY' || flow.kind === 'SELL';

export function utcDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Each flow in the viewer's currency, at the latest rate on or before its own date. A flow with no
 * rate, or no recorded currency, has no amount: it is never read at face value.
 */
export function cashFlowsInViewerCurrency(flows: InvestmentCashFlow[], viewerCurrency: string, rates: RateTable): PeriodCashFlow[] {
  return flows.map((flow) => {
    const { amount, currencyCode, ...rest } = flow;
    if (!currencyCode) return { ...rest, amount: null };
    if (currencyCode === viewerCurrency) return { ...rest, amount };
    const rate = rates.rateOn(currencyCode, viewerCurrency, rest.date);
    return { ...rest, amount: rate == null ? null : Money.toNumber(Money.convert(Money.of(amount, currencyCode), { rate, to: viewerCurrency })) };
  });
}

/**
 * The flows {@link measurePortfolioPeriod} needs, in the viewer's currency. Only flows on or after
 * `since` are converted (the period's start, or its start snapshot's day when that is earlier): an
 * earlier flow is already in the start value, its date is all the measure reads, and it is
 * returned with no amount.
 */
export async function loadCashFlowsInViewerCurrency(flows: InvestmentCashFlow[], viewerCurrency: string, since: Date): Promise<PeriodCashFlow[]> {
  const needed = flows.filter((flow) => flow.date.getTime() >= since.getTime());
  const foreign = needed.filter((flow) => flow.currencyCode && flow.currencyCode !== viewerCurrency);
  const times = foreign.map((flow) => flow.date.getTime());
  const window = times.length === 0 ? { from: since, to: since } : { from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) };
  const rates = await loadRateTable(DI.em, foreign.map((flow) => ({ from: flow.currencyCode ?? '', to: viewerCurrency })), window, FEED_RATES_ONLY);
  const converted = cashFlowsInViewerCurrency(needed, viewerCurrency, rates);
  const earlier = flows.filter((flow) => flow.date.getTime() < since.getTime()).map((flow) => ({ amount: null, date: flow.date, holdsAfter: flow.holdsAfter, kind: flow.kind }));
  return [...earlier, ...converted];
}

/** The viewer's currency code, loading the currency when the request's user carries only its key. */
export async function resolveViewerCurrency(appuser: Appuser): Promise<string> {
  if (!appuser.currencyKey.code) await DI.em.populate(appuser, ['currencyKey']);
  const code = appuser.currencyKey.code;
  if (!code) throw new Error('Appuser currency relation did not resolve to a currency code');
  return code;
}

/** The earliest moment a period's flows count from: its start, or the start snapshot's day if earlier. */
export function periodFlowsSince(fromDate: Date, startSnapshot: null | SnapshotPoint): Date {
  if (!startSnapshot) return fromDate;
  const snapshotDay = new Date(`${startSnapshot.day}T00:00:00.000Z`);
  return snapshotDay.getTime() < fromDate.getTime() ? snapshotDay : fromDate;
}

function changeOf(startValue: null | number, netContributions: null | number, endValue: null | number, decimals: number) {
  if (startValue == null || endValue == null || netContributions == null) return { change: null, changePercent: null };
  const invested = big(startValue).plus(netContributions);
  const change = toNumber(big(endValue).minus(invested), decimals);
  const changePercent = invested.gt(0) ? roundDisplay(big(change).div(invested).times(100)) : null;
  return { change, changePercent };
}

function startOfNextUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

/** The sum of `flows`' amounts, or null when any of them has none. */
function sumKnown(flows: PeriodCashFlow[]): null | number {
  if (flows.some((flow) => flow.amount == null)) return null;
  return sumMoney(flows.map((flow) => flow.amount ?? 0));
}

/**
 * Whether a snapshot values everything held that day, as far as its row says: one from before the mark
 * says nothing. A return leaves the others out, as days without a value: what was bought and has no
 * price yet would read as a loss, then as a gain when its price comes.
 */
export function isWholeSnapshot({ isPartlyPriced }: { isPartlyPriced?: boolean | null }): boolean {
  return isPartlyPriced !== true;
}

/**
 * The latest snapshot of a portfolio on or before `date`'s UTC day, as a point in the viewer's
 * currency. The snapshot is stored in its owner's currency, which a household member viewing it
 * may not share, so it is converted at the rate in force at the end of its day; with no rate its
 * value is null, never the owner-currency figure. It is null too for a zero stored for want of a
 * price (`withoutRecordedZeros`), and for a snapshot of only some of the holdings
 * ({@link isWholeSnapshot}): a period cannot open or close on a value that leaves something out.
 */
export async function findSnapshotPointOnOrBefore(portfolioKey: number, date: Date, viewerCurrency: string): Promise<null | SnapshotPoint> {
  const snapshot = await DI.em.findOne(
    PortfolioSnapshot,
    { deletedAt: undefined, portfolioKey: { portfolioKey }, snapshotDate: { $lt: startOfNextUtcDay(date) } },
    { orderBy: { snapshotDate: QueryOrder.DESC }, populate: ['appuserCurrencyKey', 'currencyKey', 'portfolioKey.portfolioOwnerAppuserKey.currencyKey'] },
  );
  if (!snapshot) return null;
  if (!isWholeSnapshot(snapshot)) return { day: utcDay(snapshot.snapshotDate), value: null };

  const stored = storedSnapshotValue(snapshot, snapshot.portfolioKey.portfolioOwnerAppuserKey.currencyKey.code);
  const day = new Date(`${stored.date}T00:00:00.000Z`);
  const rates = await loadRateTable(DI.em, historyRatePairs([stored], viewerCurrency), { from: day, to: startOfNextUtcDay(day) }, FEED_RATES_ONLY);
  const [known] = await portfolioSnapshotService.withoutRecordedZeros([{ ...stored, isPartlyPriced: snapshot.isPartlyPriced, portfolioKey }]);
  return { day: stored.date, value: known ? snapshotInViewerCurrency(known, viewerCurrency, rates) : null };
}

/** A period's amounts before rounding, to state one portfolio with or to add several up from. */
export type PeriodFigures = Pick<PortfolioPeriodMeasure, 'dividends' | 'endValue' | 'hadActivity' | 'netContributions' | 'startValue'>;

export function periodFigures({ end, flows, fromDate, startSnapshot }: Omit<MeasurePortfolioPeriodInput, 'currency'>): PeriodFigures {
  // The start value already holds every trade up to the end of its snapshot day.
  let startValue: null | number;
  let afterStart: (flow: PeriodCashFlow) => boolean;
  if (startSnapshot) {
    startValue = startSnapshot.value;
    afterStart = (flow) => utcDay(flow.date) > startSnapshot.day;
  } else {
    const heldSomething = flows.some((flow) => isTrade(flow) && flow.date.getTime() < fromDate.getTime());
    startValue = heldSomething ? null : 0;
    afterStart = (flow) => flow.date.getTime() >= fromDate.getTime();
  }

  // The end value holds every trade up to its moment: now when live, else its snapshot day.
  let endValue: null | number;
  let beforeEnd: (flow: PeriodCashFlow) => boolean;
  if (end.kind === 'live') {
    endValue = end.value;
    beforeEnd = () => true;
  } else if (end.kind === 'snapshot') {
    endValue = end.value;
    beforeEnd = (flow) => utcDay(flow.date) <= end.day;
  } else {
    const heldSomething = flows.some((flow) => isTrade(flow) && flow.date.getTime() <= end.toDate.getTime());
    endValue = heldSomething ? null : 0;
    beforeEnd = (flow) => flow.date.getTime() <= end.toDate.getTime();
  }

  const periodFlows = flows.filter((flow) => afterStart(flow) && beforeEnd(flow));
  // A buy is money in (negative from the investor's side), a sale money out.
  const trades = sumKnown(periodFlows.filter(isTrade));
  return {
    dividends: sumKnown(periodFlows.filter((flow) => flow.kind === 'DIVIDEND')),
    endValue,
    hadActivity: periodFlows.length > 0,
    netContributions: trades === null ? null : toNumber(big(trades).times(-1)),
    startValue,
  };
}

/** Each amount rounded once to the currency's decimals, and the change worked out from those, so the row adds up. */
export function measurePortfolioPeriod({ currency, ...input }: MeasurePortfolioPeriodInput): PortfolioPeriodMeasure {
  return statePeriod(periodFigures(input), currency);
}

export function statePeriod(figures: PeriodFigures, currency?: string): PortfolioPeriodMeasure {
  const decimals = currencyDecimals(currency ?? '');
  const stated = (value: null | number) => value === null ? null : toNumber(value, decimals);
  const endValue = stated(figures.endValue);
  const netContributions = stated(figures.netContributions);
  const startValue = stated(figures.startValue);
  return {
    ...changeOf(startValue, netContributions, endValue, decimals),
    dividends: stated(figures.dividends),
    endValue,
    hadActivity: figures.hadActivity,
    netContributions,
    startValue,
  };
}

/** Several portfolios as one: each amount is their sum, unknown if any part of it is. */
export function sumPeriodFigures(figures: PeriodFigures[]): PeriodFigures {
  const sum = (key: 'dividends' | 'endValue' | 'netContributions' | 'startValue') => {
    const values = figures.map((figure) => figure[key]);
    return values.includes(null) ? null : sumMoney(values);
  };
  return {
    dividends: sum('dividends'),
    endValue: sum('endValue'),
    hadActivity: figures.some((figure) => figure.hadActivity),
    netContributions: sum('netContributions'),
    startValue: sum('startValue'),
  };
}

/** The change of several portfolios as one, from {@link periodFigures}, so it is rounded once. */
export function combinePeriodMeasures(figures: PeriodFigures[], currency?: string): Pick<PortfolioPeriodMeasure, 'change' | 'changePercent'> {
  const { change, changePercent } = statePeriod(sumPeriodFigures(figures), currency);
  return { change, changePercent };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Spreadsheet XIRR's year: a flow's time is its days after the first date over 365. */
const XIRR_DAYS_PER_YEAR = 365;

export interface MoneyWeightedReturn {
  /** Whether `value` is a yearly rate: only for a span of a year or more. */
  annualized: boolean;
  /** The rate (%), yearly when `annualized`, otherwise over the span itself; null when unknown. */
  value: null | number;
}

/** The cumulative time-weighted return (%) at the close of `date`. */
export interface ReturnIndexPoint {
  date: string;
  value: number;
}

/** One portfolio's values and flows, for {@link combineReturnSeries} and {@link periodReturnsOf}. */
export interface ReturnSeries {
  /** In the viewer's currency, from the investor's side (see {@link InvestmentCashFlow}). */
  flows: PeriodCashFlow[];
  /**
   * In day order. The first opens the span: it already holds every trade of its day, so only later
   * flows count. A day with no snapshot is left out.
   */
  snapshots: SnapshotPoint[];
}

export interface TimeWeightedReturn {
  /** 0 at the first snapshot, then the cumulative return at each later one it could measure. */
  index: ReturnIndexPoint[];
  /**
   * Days between the first and the last snapshot with no value: no snapshot, or one with no rate
   * into the viewer's currency. Their value was carried over from the day before.
   */
  missingDates: string[];
  /** The return (%) over the whole span; null when the start, the end or a flow has no value. */
  value: null | number;
}

/**
 * Both returns over a period, rounded for display.
 *
 * - `timeWeighted`: how the investments did, whatever was put in or taken out and when.
 * - `moneyWeighted`: how the investor did, a contribution weighted by how long it was invested
 *   (XIRR), yearly when `moneyWeightedAnnualized`, otherwise over the period itself.
 * - `missingSnapshotDates`: days in the period without a value, carried over from the day before.
 */
export interface PeriodReturns {
  missingSnapshotDates: string[];
  moneyWeighted: null | number;
  moneyWeightedAnnualized: boolean;
  timeWeighted: null | number;
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS);
}

/**
 * Money put into the portfolio on each day in (`after`, `through`]: the negative of the investor's
 * flows, so a buy is money in and a sale money out. A dividend is paid to the investor rather than
 * kept in the portfolio's value, so it is money out too, and counts as return. Null for a day with
 * a flow that has no amount.
 */
function inflowsByDay(flows: PeriodCashFlow[], after: string, through: string): Map<string, Big | null> {
  const byDay = new Map<string, Big | null>();
  for (const flow of flows) {
    const day = utcDay(flow.date);
    if (day <= after || day > through) continue;
    const sum = byDay.get(day);
    byDay.set(day, sum === null || flow.amount === null ? null : (sum ?? big(0)).minus(flow.amount));
  }
  return byDay;
}

/**
 * The time-weighted return of a portfolio's daily values: each day's return is
 * `(V_t - inflow_t) / V_(t-1) - 1`, with the day's trades at its close, and the days are chained.
 * Money put in or taken out therefore moves the value without moving the return.
 *
 * A day with no snapshot is never read as zero: the last value is carried over it, its flows
 * count at the next snapshot (the two days are measured as one), and it is reported in
 * `missingDates`. Days next to a value of zero are not reported: a portfolio has no snapshot before
 * its first buy, and one whose history was not rebuilt lately may have none after its last sale. On a day that
 * starts from nothing, the day's return is its close over the money put in.
 */
export function calculateTimeWeightedReturn(snapshots: SnapshotPoint[], flows: PeriodCashFlow[]): TimeWeightedReturn {
  const [start, ...later] = snapshots;
  if (start?.value == null) return { index: [], missingDates: [], value: null };
  const inflows = inflowsByDay(flows, start.day, later.at(-1)?.day ?? start.day);

  const index: ReturnIndexPoint[] = [{ date: start.day, value: 0 }];
  const missingDates: string[] = [];
  let growth = big(1);
  let held = start.value;
  let day = start.day;
  let pending: Big | null = big(0);
  let unseen: string[] = [];
  for (const snapshot of later) {
    if (snapshot.day <= day) continue;
    while (day < snapshot.day) {
      day = addDays(day, 1);
      const inflow = inflows.get(day);
      pending = pending === null || inflow === null ? null : pending.plus(inflow ?? 0);
      if (day !== snapshot.day || snapshot.value == null) unseen.push(day);
    }
    if (snapshot.value == null) continue;
    if (pending == null) return { index, missingDates, value: null };

    let factor = big(1);
    if (held > 0) factor = big(snapshot.value).minus(pending).div(held);
    else if (pending.gt(0)) factor = big(snapshot.value).div(pending);
    // Keep guard digits beyond a JS number without growing the chain's precision each day.
    growth = growth.times(factor).prec(24);
    if (held > 0 && snapshot.value > 0) missingDates.push(...unseen);
    unseen = [];
    held = snapshot.value;
    pending = big(0);
    index.push({ date: snapshot.day, value: Number(growth.minus(1).times(100)) });
  }

  const ended = later.at(-1)?.value !== null;
  return ended ? { index, missingDates, value: Number(growth.minus(1).times(100)) } : { index, missingDates: [...missingDates, ...unseen], value: null };
}

/**
 * The money-weighted return (XIRR) over a span: the start value is put in at the start, each flow
 * after the start day and up to the end day moves money as it did (a dividend is money back), and
 * the end value comes back at the end. Annualised only for a span of a year or more (see
 * MIN_ANNUALIZED_RETURN_DAYS); a shorter one gives the rate over the span itself, since compounding
 * it up to a year would extrapolate it. Null when the start, the end or a flow has no value, or no
 * rate solves the flows.
 */
export function calculatePeriodMoneyWeightedReturn(start: SnapshotPoint, end: SnapshotPoint, flows: PeriodCashFlow[]): MoneyWeightedReturn {
  const days = daysBetween(start.day, end.day);
  const annualized = days >= MIN_ANNUALIZED_RETURN_DAYS;
  const unknown = { annualized, value: null };
  if (start.value == null || end.value == null || days <= 0) return unknown;

  // Solve in the units of the reported rate. For short spans a loss can make
  // the annual rate indistinguishable from -100% before it is converted back.
  const daysPerPeriod = annualized ? XIRR_DAYS_PER_YEAR : days;
  const cashFlows = [
    { amount: -start.value, periods: 0 },
    { amount: end.value, periods: days / daysPerPeriod },
  ];
  for (const flow of flows) {
    const day = utcDay(flow.date);
    if (day <= start.day || day > end.day) continue;
    if (flow.amount == null) return unknown;
    cashFlows.push({ amount: flow.amount, periods: daysBetween(start.day, day) / daysPerPeriod });
  }

  const rate = solveXirr(cashFlows);
  return { annualized, value: rate == null ? null : rate * 100 };
}

/**
 * One portfolio's value on each day, for {@link combineReturnSeries}, called in day order: its
 * snapshot's value, 0 before its first snapshot and while it holds nothing, or the start snapshot's
 * value carried up to the household's `startDay`. Other missing days have no value.
 */
function dailyValue(series: ReturnSeries, startDay: string): (day: string) => number | undefined {
  const { snapshots } = series;
  const [first] = snapshots;
  if (!first) return () => 0;

  // Latest first.
  const trades = series.flows.filter(isTrade)
    .map(({ date, holdsAfter, kind }) => ({ day: utcDay(date), holdsAfter, kind }))
    .toSorted((a, b) => b.day.localeCompare(a.day));
  let previous = first;
  let cursor = 1;
  return (day) => {
    if (day < first.day) return 0;
    let next = snapshots[cursor];
    while (next && next.day <= day) {
      previous = next;
      cursor++;
      next = snapshots[cursor];
    }
    // Keep unavailable snapshots in the timeline so they supersede older values.
    if (previous.value === null) return undefined;
    if (previous.day === day || day <= startDay || previous.value === 0) return previous.value;
    const latest = trades.find((trade) => trade.day <= day);
    if (!latest || latest.day <= previous.day) return undefined;
    // A confirmed exit lasts until the next purchase, even if its snapshot is the next one.
    if (latest.holdsAfter !== undefined) return latest.holdsAfter ? undefined : 0;
    // Without holdings data, infer an exit only at the end of the history or before a recorded zero.
    return latest.kind === 'SELL' && (!next || next.value === 0) ? 0 : undefined;
  };
}

/** `points` with one of no value on each day of a purchase that has no snapshot and comes after a value of 0. */
function withUnvaluedPurchases(points: SnapshotPoint[], flows: PeriodCashFlow[]): SnapshotPoint[] {
  const buyDays = flows.filter((flow) => flow.kind === 'BUY').map((flow) => utcDay(flow.date)).toSorted();
  return points.flatMap((point, index) => {
    const next = points[index + 1];
    const bought = point.value === 0 ? buyDays.find((day) => day > point.day && (!next || day < next.day)) : undefined;
    return bought === undefined ? [point] : [point, { day: bought, value: null }];
  });
}

/**
 * Several portfolios as one, for a household return measured the same way as a single
 * portfolio's. A day is the sum of every portfolio's value (see `dailyValue`), and is left out
 * when one of them has no snapshot that day, so the household carries it as missing.
 *
 * `startDay` opens the span. A portfolio whose first snapshot is older (its latest before the
 * period) is carried up to it, and its trades since that snapshot count on the next day; one whose
 * first snapshot is later was worth nothing before, so its trades from `startDay` on are flows.
 *
 * What was bought while a portfolio held nothing has no value until its next snapshot, rather than a
 * value of 0: its price is not known yet.
 */
export function combineReturnSeries(series: ReturnSeries[], startDay: string): ReturnSeries {
  const lastDay = lastDayOf(series, startDay);
  const firstStep = new Date(`${addDays(startDay, 1)}T00:00:00.000Z`);
  const flowsOf = series.map((entry) => entry.flows
    .filter((flow) => utcDay(flow.date) > countsAfter(entry, startDay))
    .map((flow) => (utcDay(flow.date) <= startDay ? { ...flow, date: firstStep } : flow)));
  const values = series.map((entry, index) => dailyValue({ flows: entry.flows, snapshots: withUnvaluedPurchases(entry.snapshots, flowsOf[index] ?? []) }, startDay));
  const snapshots: SnapshotPoint[] = [];
  for (let day = startDay; day <= lastDay; day = addDays(day, 1)) {
    const dayValues = values.map((valueOn) => valueOn(day));
    if (dayValues.every((value) => value !== undefined)) snapshots.push({ day, value: sumMoney(dayValues) });
  }
  return { flows: flowsOf.flat(), snapshots };
}

function lastDayOf(series: ReturnSeries[], startDay: string): string {
  return series.reduce((last, { snapshots }) => {
    const day = snapshots.at(-1)?.day;
    return day && day > last ? day : last;
  }, startDay);
}

/** The day after which a portfolio's flows count: `startDay`, or its first snapshot when that is older. */
function countsAfter({ snapshots }: ReturnSeries, startDay: string): string {
  const firstDay = snapshots[0]?.day ?? startDay;
  return firstDay < startDay ? firstDay : startDay;
}

/** One portfolio on a day of {@link combineValuedReturnSeries}. */
interface CarriedPortfolio {
  /** What it adds to the total: its value, or the value carried since; 0 while it is left out. */
  counted: number;
  inflows: Map<string, Big | null>;
  /** Its last value; null when it never had one. */
  known: null | number;
  /** The most it was carried at since its last value, or was bought for while left out. */
  peak: number;
  /** Money put in since its last value, less dividends; null when a flow has no amount. */
  pending: Big | null;
  /** As `pending`, of the trades alone and those with an amount. */
  traded: Big;
  trades: Map<string, Big | null>;
  valueOn: (day: string) => number | undefined;
}

/**
 * Several portfolios as one, like {@link combineReturnSeries}, for a line that goes on while one of
 * them has no value. That one is carried at its last value plus what was bought and less what was
 * sold since, never below 0: it adds neither gain nor loss and keeps its weight. Its change counts on
 * the day its value returns, with its dividends since, against the most it was carried at: after a
 * large sale what is left would make a small change look large.
 *
 * A portfolio that never had a value, or was at 0 before a purchase with no price, is left out with
 * its trades until it has one. It then joins with no return, or after a 0 with its change since the
 * price paid.
 *
 * A day needs the value of a portfolio that holds something; without one it is left out, and its
 * trades count on the next. Cumulative returns are therefore those of {@link combineReturnSeries}
 * unless there is a trade or a dividend on a day with a value missing: that one measures the whole gap
 * as one step, this one each day.
 *
 * One whose first snapshot is older than `startDay` is carried from there to it, trades and dividends
 * included, so a line that opens in the middle of a gap shows what one from before the gap shows.
 *
 * `startDay` and `carriedDays` are kept even without a value when something is carried on them.
 */
export function combineValuedReturnSeries(series: ReturnSeries[], startDay: string, carriedDays: ReadonlySet<string> = new Set()): ReturnSeries {
  const lastDay = lastDayOf(series, startDay);
  const portfolios = series.map((entry): CarriedPortfolio => {
    const openDay = countsAfter(entry, startDay);
    const flows = entry.flows.filter((flow) => utcDay(flow.date) > openDay);
    const snapshots = withUnvaluedPurchases(entry.snapshots, flows);
    const portfolio: CarriedPortfolio = {
      counted: 0,
      inflows: inflowsByDay(flows, openDay, lastDay),
      known: null,
      peak: 0,
      pending: big(0),
      traded: big(0),
      trades: inflowsByDay(flows.filter(isTrade), openDay, lastDay),
      valueOn: dailyValue({ flows: entry.flows, snapshots }, openDay),
    };
    for (let day = openDay; day < startDay; day = addDays(day, 1)) stepOf(portfolio, valueAfterFlowsOf(portfolio, day), 0);
    return portfolio;
  });
  const flows: PeriodCashFlow[] = [];
  const snapshots: SnapshotPoint[] = [];
  let previous: null | number = null;
  for (let day = startDay; day <= lastDay; day = addDays(day, 1)) {
    const today = portfolios.map((portfolio) => ({ portfolio, value: valueAfterFlowsOf(portfolio, day) }));
    const isMeasured = today.every(({ value }) => value !== undefined)
      || today.some(({ portfolio, value }) => value !== undefined && (value > 0 || portfolio.counted > 0 || !portfolio.pending?.eq(0)))
      || ((day === startDay || carriedDays.has(day)) && portfolios.some(({ counted }) => counted > 0));
    if (!isMeasured) {
      // Empty on a day that is left out: what it buys later still counts from the price paid.
      for (const { portfolio, value } of today) if (value !== undefined) portfolio.known ??= value;
      continue;
    }

    let inflow: Big | null = big(0);
    for (const { portfolio, value } of today) {
      const step = stepOf(portfolio, value, previous ?? 0);
      inflow = inflow === null || step === null ? null : inflow.plus(step);
    }
    const total = sumMoney(portfolios.map(({ counted }) => counted));
    if (previous !== null) {
      const amount = inflow === null ? null : -Number(inflow);
      if (amount !== 0) flows.push({ amount, date: new Date(`${day}T00:00:00.000Z`), kind: amount === null || amount < 0 ? 'BUY' : 'SELL' });
    }
    previous = total;
    snapshots.push({ day, value: total });
  }
  return { flows, snapshots };
}

/** Adds a day's flows to what a portfolio is carried with, and gives its value that day. */
function valueAfterFlowsOf(portfolio: CarriedPortfolio, day: string): number | undefined {
  const inflow = portfolio.inflows.get(day);
  portfolio.pending = portfolio.pending === null || inflow === null ? null : portfolio.pending.plus(inflow ?? 0);
  portfolio.traded = portfolio.traded.plus(portfolio.trades.get(day) ?? 0);
  return portfolio.valueOn(day);
}

/**
 * Moves a portfolio to a day's `value`, or carries it when there is none, and returns the inflow behind
 * the change that is no return. `total` is that of the day before, which the change is measured against.
 */
function stepOf(portfolio: CarriedPortfolio, value: number | undefined, total: number): Big | null {
  const { counted, known, peak, pending, traded } = portfolio;
  if (value === undefined) {
    if (known === null) return big(0);
    const carried = Number(big(known).plus(traded));
    portfolio.peak = Math.max(portfolio.peak, carried);
    if (known === 0) return big(0);
    portfolio.counted = Math.max(carried, 0);
    return big(portfolio.counted).minus(counted);
  }
  Object.assign(portfolio, { counted: value, known: value, peak: value, pending: big(0), traded: big(0) });
  if (known === null) return big(value);
  // Its flows since the last value, less those already counted in what was carried.
  const inflow = pending?.minus(big(counted).minus(known)) ?? null;
  if (inflow === null || total <= 0 || peak <= counted) return inflow;
  // Its own change against what it was carried at, not the little a sale left: the rest is no return.
  const change = big(value).minus(counted).minus(inflow);
  return big(value).minus(counted).minus(change.times(total).div(big(total).plus(peak).minus(counted)));
}

/**
 * {@link combineValuedReturnSeries} from the close of `firstDay`, each from its last value on or before
 * it. One that has none opens at 0, or with no value when it holds something.
 */
export function combineValuedReturnSeriesFrom(series: ReturnSeries[], firstDay: string, carriedDays?: ReadonlySet<string>): ReturnSeries {
  return combineValuedReturnSeries(series.map(({ flows, snapshots }) => {
    const index = snapshots.findLastIndex((point) => point.day <= firstDay);
    const last = snapshots[index];
    if (last && last.value !== null) return { flows, snapshots: snapshots.slice(index) };
    const trades = flows.filter((flow) => isTrade(flow) && utcDay(flow.date) > (last?.day ?? '') && utcDay(flow.date) <= firstDay);
    const isHeld = trades.length === 0 ? last !== undefined : trades.at(-1)?.holdsAfter !== false;
    return { flows, snapshots: [{ day: firstDay, value: isHeld ? null : 0 }, ...snapshots.slice(index + 1)] };
  }), firstDay, carriedDays);
}

function hasOpeningValuation({ snapshots }: ReturnSeries): boolean {
  return snapshots[0]?.value != null;
}

/**
 * The time- and money-weighted returns of one or more portfolios over a period. Each series opens
 * at the period's start (its latest snapshot before it, or 0 for a portfolio that held nothing)
 * and closes at its end; the household opens at the latest of those starts. Unknown when a
 * portfolio's start or end has no value.
 */
export function periodReturnsOf(series: ReturnSeries[]): PeriodReturns {
  const unknown: PeriodReturns = { missingSnapshotDates: [], moneyWeighted: null, moneyWeightedAnnualized: false, timeWeighted: null };
  if (series.length === 0 || !series.every(hasOpeningValuation)) return unknown;
  const startDays = series.map((entry) => entry.snapshots[0]?.day);
  const startDay = startDays.reduce<string>((latest, day = '') => (day > latest ? day : latest), '');
  const endDay = series.reduce((latest, entry) => {
    const day = entry.snapshots.at(-1)?.day ?? '';
    return day > latest ? day : latest;
  }, startDay);

  const combined = combineReturnSeries(series, startDay);
  const start = combined.snapshots[0];
  const end = combined.snapshots.at(-1);
  if (start?.day !== startDay || end?.day !== endDay) return unknown;

  const timeWeighted = calculateTimeWeightedReturn(combined.snapshots, combined.flows);
  const moneyWeighted = calculatePeriodMoneyWeightedReturn(start, end, combined.flows);
  return {
    missingSnapshotDates: timeWeighted.missingDates,
    moneyWeighted: moneyWeighted.value == null ? null : roundDisplay(moneyWeighted.value),
    moneyWeightedAnnualized: moneyWeighted.annualized,
    timeWeighted: timeWeighted.value == null ? null : roundDisplay(timeWeighted.value),
  };
}

/**
 * One portfolio's {@link ReturnSeries} over a period, bounded as {@link measurePortfolioPeriod}
 * bounds it: from the start snapshot (or 0 on the day before `fromDate` when nothing was held, or
 * no value when something was but no snapshot says what), through `snapshots` after it, to the end
 * (the live value today, the end snapshot, or nothing).
 */
export function periodReturnSeries({ end, flows, fromDate, now = new Date(), snapshots, startSnapshot }: MeasurePortfolioPeriodInput & { now?: Date; snapshots: SnapshotPoint[] }): ReturnSeries {
  const heldBefore = (date: Date) => flows.some((flow) => isTrade(flow) && flow.date.getTime() < date.getTime());
  const start: SnapshotPoint = startSnapshot ?? { day: addDays(utcDay(fromDate), -1), value: heldBefore(fromDate) ? null : 0 };

  let last: SnapshotPoint;
  if (end.kind === 'live') last = { day: utcDay(now), value: end.value };
  else if (end.kind === 'snapshot') last = { day: end.day, value: end.value };
  else last = { day: utcDay(end.toDate), value: heldBefore(new Date(end.toDate.getTime() + 1)) ? null : 0 };
  if (last.day <= start.day) return { flows, snapshots: [start] };
  // The live value holds every trade, also one whose UTC day is still tomorrow: a trade is dated by
  // the day of the person who made it, up to 14 hours ahead. It counts on the last day with it.
  const lastDay = new Date(`${last.day}T00:00:00.000Z`);
  const counted = end.kind === 'live' ? flows.map((flow) => (utcDay(flow.date) > last.day ? { ...flow, date: lastDay } : flow)) : flows;

  const between = snapshots.filter((snapshot) => snapshot.day > start.day && snapshot.day < last.day);
  return { flows: counted, snapshots: [start, ...between, last] };
}

/**
 * Each portfolio's last value of everything it held before the day of `before`, in the viewer's currency
 * and by portfolio key, to carry it from into a period ({@link combineValuedReturnSeries}). One that never had such
 * a value, or was last worth 0, is not in it. Raw SQL bypasses MikroORM's tenant filter, so `tenantKey`
 * scopes it explicitly.
 */
export async function loadLastWholePoints(portfolioKeys: number[], before: Date, viewerCurrency: string, tenantKey?: number, options: { isRounded?: boolean } = {}): Promise<Map<number, SnapshotPoint>> {
  if (portfolioKeys.length === 0) return new Map();
  const rows = await snapshotRows(portfolioKeys, tenantKey)
    .where('ps.snapshot_date', '<', before)
    .where(sql<boolean>`ps.is_partly_priced IS NOT TRUE AND COALESCE(ps.appuser_currency_total_value, ps.total_value) IS NOT NULL`)
    .distinctOn('ps.portfolio_key')
    .orderBy('ps.portfolio_key')
    .orderBy('ps.snapshot_date', 'desc')
    .execute();
  const values = (rows as StoredSnapshotRow[]).map(toSnapshotRow).filter(({ value }) => value !== 0);
  const from = values.map(({ date }) => date).toSorted()[0];
  if (from === undefined) return new Map();
  const series = await snapshotSeriesInViewerCurrency(values, viewerCurrency, { from: new Date(`${from}T00:00:00.000Z`), to: before }, options);
  return new Map([...series].flatMap(([portfolioKey, [point]]) => (point ? [[portfolioKey, point] as const] : [])));
}

/** One portfolio's stored value on one day, and whether it leaves out something held. */
export type PortfolioSnapshotRow = PortfolioSnapshotValue & { isPartlyPriced?: boolean | null; portfolioKey: number };

interface StoredSnapshotRow {
  currency_code: null | string;
  is_partly_priced: boolean | null;
  portfolio_key: number;
  snapshot_date: Date | string;
  value: null | number | string;
}

/**
 * Every snapshot of `portfolioKeys` on or after `from`, in the currency each was stored in, oldest
 * first, without the zeros stored for want of a price (`withoutRecordedZeros`). Raw SQL bypasses
 * MikroORM's tenant filter, so `tenantKey` scopes it explicitly.
 */
export async function loadPortfolioSnapshotValues(portfolioKeys: number[], from: Date, tenantKey?: number): Promise<PortfolioSnapshotRow[]> {
  if (portfolioKeys.length === 0) return [];
  const rows = await snapshotRows(portfolioKeys, tenantKey)
    .where('ps.snapshot_date', '>=', from)
    // A row with no value at all marks a day nothing held could be valued: a day without one.
    .where((eb) => eb.or([eb('ps.appuser_currency_total_value', 'is not', null), eb('ps.total_value', 'is not', null)]))
    .orderBy('ps.snapshot_date', 'asc')
    .execute();
  return portfolioSnapshotService.withoutRecordedZeros((rows as StoredSnapshotRow[]).map(toSnapshotRow));
}

/** The stored values of `portfolioKeys`, for the caller to narrow to its days. */
function snapshotRows(portfolioKeys: number[], tenantKey?: number) {
  return sqlQuery(DI.em)
    .selectFrom('portfolio_snapshot as ps')
    .innerJoin('portfolio as p', 'ps.portfolio_key', 'p.portfolio_key')
    .leftJoin('currency as appuser_c', 'ps.appuser_currency_key', 'appuser_c.currency_key')
    .leftJoin('appuser as owner', 'p.portfolio_owner_appuser_key', 'owner.appuser_key')
    .leftJoin('currency as owner_c', 'owner.currency_key', 'owner_c.currency_key')
    .leftJoin('currency as snapshot_c', 'ps.currency_key', 'snapshot_c.currency_key')
    .select([
      'ps.is_partly_priced',
      'ps.portfolio_key',
      'ps.snapshot_date',
      sql<null | string>`COALESCE(ps.appuser_currency_total_value, ps.total_value)`.as('value'),
      // A value stored before the owner-currency key was recorded is in the owner's currency.
      sql<null | string>`CASE WHEN ps.appuser_currency_total_value IS NOT NULL THEN COALESCE(appuser_c.code, owner_c.code) ELSE snapshot_c.code END`.as('currency_code'),
    ])
    .where(anyOf('ps.portfolio_key', portfolioKeys))
    .where('ps.deleted_at', 'is', null)
    .where('p.deleted_at', 'is', null)
    .$if(tenantKey != null, (query) => query.where('p.tenant_key', '=', tenantKey));
}

function toSnapshotRow(row: StoredSnapshotRow): PortfolioSnapshotRow {
  return {
    currencyCode: row.value == null ? null : row.currency_code,
    date: format(toDate(row.snapshot_date), 'yyyy-MM-dd'),
    isPartlyPriced: row.is_partly_priced,
    portfolioKey: row.portfolio_key,
    value: row.value == null ? 0 : Number(row.value),
  };
}

/**
 * Each portfolio's snapshots as {@link SnapshotPoint}s in the viewer's currency, to measure returns on,
 * at the rate in force at the end of each day; a snapshot with no rate has no value, never its stored
 * figure. A day on which only some holdings had a value is left out ({@link isWholeSnapshot}).
 */
export async function snapshotSeriesInViewerCurrency(rows: PortfolioSnapshotRow[], viewerCurrency: string, window: { from: Date; to: Date }, options: { isRounded?: boolean } = {}): Promise<Map<number, SnapshotPoint[]>> {
  const snapshots = rows.filter(isWholeSnapshot);
  const rates = await loadRateTable(DI.em, historyRatePairs(snapshots, viewerCurrency), window, FEED_RATES_ONLY);
  const byPortfolio = new Map<number, SnapshotPoint[]>();
  for (const snapshot of snapshots) {
    const points = byPortfolio.get(snapshot.portfolioKey) ?? [];
    byPortfolio.set(snapshot.portfolioKey, points);
    points.push({ day: snapshot.date, value: snapshotInViewerCurrency(snapshot, viewerCurrency, rates, options) });
  }
  return byPortfolio;
}
