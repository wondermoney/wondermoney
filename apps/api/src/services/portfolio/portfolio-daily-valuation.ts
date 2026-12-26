import type { EntityManager } from '@mikro-orm/postgresql';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import type { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { anyOf, sqlQuery, toDate } from '@app/database/sql';
import { FEED_RATES_ONLY, loadRateTable, type RateTable } from '@service/currency/exchange-rate';
import { CertificatePositionHistory, type CertificateTerms, loadCertificateTerms, SAVINGS_CERTIFICATE_TYPE_NAME } from '@service/portfolio/certificado-aforro-holdings.service';
import { isCashAssetType, resolveHoldingCurrentMetrics } from '@service/portfolio/portfolio-currency.utils';
import {
  aggregateBatchesIntoAssets,
  createHoldingReplay,
  type HoldingReplay,
  type HoldingTimelineItem,
  type HoldingTransactionTimelineItem,
  type PortfolioAsset,
  sortHoldingTimeline,
} from '@service/portfolio/portfolio-holdings.utils';
import { big, roundDisplay } from '@utils/money';

const DAY_MS = 86_400_000;

/** Units left below this are the residue of split and average arithmetic, not a holding. */
const OPEN_QUANTITY = 1e-9;

export interface PortfolioValuationInput extends ValuedPortfolio {
  /** The currency `timeline` is in, and the worth is given in. */
  currencyCode: string;
  from: Date;
  tenantKey: number;
  to: Date;
}

export interface ValuedPortfolio {
  method: PortfolioCostBasisMethod;
  timeline: HoldingTimelineItem[];
}

/** What a portfolio is worth in one currency at the close of a day. */
export interface PortfolioWorth {
  /** What the open positions cost, those with no value included. */
  costBasis: number;
  /** The currencies of priced positions that no rate converts by that day. */
  missingRates: string[];
  totalValue: number;
  /** Open positions left out of the value: no price, or no exchange rate, by that day. */
  unvalued: number;
  valued: number;
}

interface DatedPrice {
  price: number;
  time: number;
}

/** One asset's position, moved forward day by day. */
interface Position {
  certificate: CertificatePositionHistory | null;
  currencyCode: string | undefined;
  held: null | PortfolioAsset;
  /** Trades and splits still to come, from `nextItem` on. */
  items: { item: HoldingTimelineItem; time: number }[];
  /** The last value worked out, with the price and rate it was worked out at. */
  last: null | { price: null | number; rate: null | number; value: null | number };
  nextItem: number;
  nextPrice: number;
  price: null | number;
  prices: DatedPrice[];
  replay: HoldingReplay;
}

/**
 * A portfolio's worth on each day of a range. Every daily snapshot comes from here, the nightly
 * one and the rebuilt ones, so a day has the same figures whichever wrote it. They are the live
 * holdings' own: the same lots, prices, accrual and rounding (each holding to the cent, then
 * summed), and an oversold position counts for nothing.
 */
export class PortfolioValuation {
  private constructor(private readonly currencyCode: string, private readonly positions: Position[], private readonly rates: RateTable) {}

  static async load(em: EntityManager, { method, timeline, ...input }: PortfolioValuationInput): Promise<PortfolioValuation> {
    const [valuation] = await PortfolioValuation.loadEach(em, { ...input, portfolios: [{ method, timeline }] });
    if (!valuation) throw new Error('No valuation loaded for the portfolio');
    return valuation;
  }

  /** One valuation for each of a household's `portfolios`, in their order, from one read of the prices and rates. */
  static async loadEach(em: EntityManager, { currencyCode, from, portfolios, tenantKey, to }: Omit<PortfolioValuationInput, keyof ValuedPortfolio> & { portfolios: readonly ValuedPortfolio[] }): Promise<PortfolioValuation[]> {
    const assetsOf = portfolios.map(({ timeline }) => Map.groupBy(sortHoldingTimeline(timeline), (item) => item.financial_asset_key));
    const trades = portfolios.flatMap(({ timeline }) => timeline.filter(isTrade));
    const certificateLots = trades.filter((trade) => trade.financial_asset_type_name === SAVINGS_CERTIFICATE_TYPE_NAME && Number(trade.financial_transaction_type_key) === FINANCIAL_TRANSACTION_TYPES.BUY);
    const terms = certificateLots.length > 0 ? await loadCertificateTerms(certificateLots, em) : null;
    const prices = await loadPrices(em, [...new Set(assetsOf.flatMap((byAsset) => [...byAsset.keys()]))], { from, to }, tenantKey);

    const positionsOf = portfolios.map(({ method }, index) => [...assetsOf[index] ?? []].flatMap(([assetKey, items]) => {
      const trade = items.find(isTrade);
      return trade ? [newPosition(trade, items, { method, prices: prices.get(assetKey) ?? [], terms, to })] : [];
    }));
    const pairs = positionsOf.flat().flatMap(({ currencyCode: code }) => (code ? [{ from: code, to: currencyCode }] : []));
    const rates = await loadRateTable(em, pairs, { from: endOf(from), to: endOf(to) }, FEED_RATES_ONLY);
    return positionsOf.map((positions) => new PortfolioValuation(currencyCode, positions, rates));
  }

  /** The worth at the close of `day`; called in day order. */
  worthOn(day: Date): PortfolioWorth {
    let costBasis = big(0);
    const missingRates: string[] = [];
    let totalValue = big(0);
    let unvalued = 0;
    let valued = 0;
    for (const position of this.positions) {
      const worth = this.positionWorthOn(position, day);
      if (!worth) continue;
      costBasis = costBasis.plus(worth.cost);
      if (worth.value === null) {
        unvalued++;
        if (worth.hasPrice && position.currencyCode) missingRates.push(position.currencyCode);
        continue;
      }
      totalValue = totalValue.plus(worth.value);
      valued++;
    }
    return { costBasis: roundDisplay(costBasis), missingRates, totalValue: roundDisplay(totalValue), unvalued, valued };
  }

  /** Null when nothing is held. */
  private positionWorthOn(position: Position, day: Date) {
    advance(position, day.getTime());
    const rate = position.currencyCode ? this.rates.rateOn(position.currencyCode, this.currencyCode, endOf(day)) : 1;
    if (position.certificate) {
      const worth = position.certificate.valueOn(day);
      if (worth === 'closed') return null;
      // Its cost is its principal, in euros, so without a rate that is unknown too.
      if (worth === 'unknown' || rate === null) return { cost: big(0), hasPrice: worth !== 'unknown', value: null };
      return { cost: big(roundDisplay(big(worth.principal).times(big(rate)))), hasPrice: true, value: big(roundDisplay(big(worth.value).times(big(rate)))) };
    }

    const { held, price } = position;
    if (!held) return null;
    if (position.last?.price !== price || position.last.rate !== rate) {
      const { currentValue } = resolveHoldingCurrentMetrics({ assetType: held.financialAssetType, averageBuyPrice: held.averageBuyPrice, conversionRate: rate, quantity: held.quantity, rawCurrentPrice: price });
      position.last = { price, rate, value: currentValue };
    }
    return { cost: big(held.averageBuyPrice).times(big(held.quantity)), hasPrice: price !== null || isCashAssetType(held.financialAssetType), value: position.last.value === null ? null : big(position.last.value) };
  }
}

/** Whether the timeline has positions valued without a market price: savings certificates or cash. */
export function holdsUnpricedTypes(timeline: HoldingTimelineItem[]): boolean {
  return timeline.some((item) => isTrade(item) && (item.financial_asset_type_name === SAVINGS_CERTIFICATE_TYPE_NAME || isCashAssetType(item.financial_asset_type_name)));
}

/** The UTC day of the first trade, or null when there is none. */
export function firstTradeDay(timeline: HoldingTimelineItem[]): Date | null {
  const first = timeline.filter(isTrade).reduce((earliest, item) => Math.min(earliest, itemTime(item)), Infinity);
  return first === Infinity ? null : new Date(first);
}

/** Applies the trades, splits and prices up to the day starting at `time`. */
function advance(position: Position, time: number): void {
  let changed = false;
  for (let next = position.items[position.nextItem]; next && next.time <= time; next = position.items[position.nextItem]) {
    position.replay.apply(next.item);
    position.nextItem++;
    changed = true;
  }
  if (changed) {
    const { openBatches, oversoldByPortfolioAsset } = position.replay.result();
    const lots = oversoldByPortfolioAsset.size > 0 ? [] : openBatches;
    position.last = null;
    if (position.certificate) position.certificate.setLots(lots);
    else position.held = aggregateBatchesIntoAssets(lots).find((asset) => asset.quantity > OPEN_QUANTITY) ?? null;
  }
  for (let next = position.prices[position.nextPrice]; next && next.time <= time; next = position.prices[position.nextPrice]) {
    position.price = next.price;
    position.nextPrice++;
  }
}

function endOf(day: Date): Date {
  return new Date(day.getTime() + DAY_MS - 1);
}

function isTrade(item: HoldingTimelineItem): item is HoldingTransactionTimelineItem {
  return item.itemType === 'TRANSACTION';
}

/** The UTC day a trade or split counts from, as a time. */
function itemTime(item: HoldingTimelineItem): number {
  return startOfDay(isTrade(item) ? item.transaction_date : item.date);
}

/**
 * Each asset's prices in the range, oldest first, after the last one before it. On one day the
 * household's override replaces the market price.
 */
async function loadPrices(em: EntityManager, assetKeys: number[], { from, to }: { from: Date; to: Date }, tenantKey: number): Promise<Map<number, DatedPrice[]>> {
  const byAsset = new Map<number, DatedPrice[]>();
  if (assetKeys.length === 0) return byAsset;
  const db = sqlQuery(em);
  const columns = ['financial_asset_key', 'date', 'price'] as const;
  const market = db.selectFrom('financial_asset_price').select(columns).where(anyOf('financial_asset_key', assetKeys));
  // Raw SQL bypasses the tenant filter, so the tenant and soft-delete predicates are explicit.
  const overrides = db.selectFrom('financial_asset_price_override').select(columns).where(anyOf('financial_asset_key', assetKeys)).where('tenant_key', '=', tenantKey).where('deleted_at', 'is', null);
  const rows = [
    await market.where('date', '<', from).distinctOn('financial_asset_key').orderBy('financial_asset_key').orderBy('date', 'desc').execute(),
    await market.where('date', '>=', from).where('date', '<=', endOf(to)).orderBy('date').execute(),
    await overrides.where('date', '<', from).distinctOn('financial_asset_key').orderBy('financial_asset_key').orderBy('date', 'desc').execute(),
    await overrides.where('date', '>=', from).where('date', '<=', endOf(to)).orderBy('date').execute(),
  ].flat() as { date: Date | string; financial_asset_key: number; price: number }[];

  const byDay = new Map<number, Map<number, number>>();
  for (const row of rows) {
    const days = byDay.get(row.financial_asset_key) ?? new Map<number, number>();
    days.set(startOfDay(toDate(row.date)), row.price);
    byDay.set(row.financial_asset_key, days);
  }
  for (const [assetKey, days] of byDay) {
    byAsset.set(assetKey, [...days].map(([time, price]) => ({ price, time })).sort((a, b) => a.time - b.time));
  }
  return byAsset;
}

function newPosition(trade: HoldingTransactionTimelineItem, items: HoldingTimelineItem[], { method, prices, terms, to }: { method: PortfolioCostBasisMethod; prices: DatedPrice[]; terms: CertificateTerms | null; to: Date }): Position {
  const isCertificate = trade.financial_asset_type_name === SAVINGS_CERTIFICATE_TYPE_NAME;
  return {
    certificate: isCertificate ? new CertificatePositionHistory(terms ?? { premiumSchedulesByAsset: new Map(), ratePeriodsByAsset: new Map(), taxExemptByTransactionKey: new Map() }, to) : null,
    // A certificate accrues in euros whatever its asset row says, as in the holdings.
    currencyCode: isCertificate ? 'EUR' : trade.financial_asset_currency_code,
    held: null,
    items: items.map((item) => ({ item, time: itemTime(item) })),
    last: null,
    nextItem: 0,
    nextPrice: 0,
    price: null,
    prices,
    replay: createHoldingReplay(method),
  };
}

function startOfDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
