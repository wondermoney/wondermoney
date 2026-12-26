import { isTradeCalendarDay } from '@wondermoney/shared';
import type { Big as BigType } from 'big.js';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import type { ReportCompleteness } from '@service/reports/report-currency';
import { big } from '@utils/money';

export interface CertificadoAforroHoldingDetail {
  currentRateBps: number;
  lots: CertificadoAforroLotDetail[];
  nextCapitalizationDate: string;
  premiumTierBps: number;
}

export interface CertificadoAforroLotDetail {
  accruedValue: number;
  principal: number;
  subscriptionDate: string;
  taxExempt: boolean;
  transactionKey: number;
  yearsHeld: number;
}

/**
 * A portfolio's cost basis method, or a lookup for a replay that spans portfolios (the
 * aggregate holdings read). A single method is used for every portfolio in the first case.
 */
export type CostBasisMethodResolver =
  | ((portfolioKey: number) => PortfolioCostBasisMethod)
  | PortfolioCostBasisMethod;

export interface HoldingBatch {
  fee_amount?: number;
  /** The lot's fee could not be converted to the accounting currency and counts as zero. */
  fee_conversion_incomplete?: boolean;
  financial_asset_currency_code?: string;
  financial_asset_esg_score?: number | string;
  financial_asset_key: number;
  financial_asset_logo_url?: string;
  financial_asset_name: string;
  financial_asset_symbol: string;
  financial_asset_type_name: string;
  financial_transaction_type_key: number;
  portfolio_key: number;
  quantity: number;
  remaining_batch: null | number;
  remaining_fee_amount?: number;
  transaction_date: Date;
  transaction_key: number;
  unit_appuser_amount?: null | number;
  unit_settlement_amount: number;
}

/**
 * One sale, as the replay relieved it. Amounts are in the accounting currency of the rows: the
 * recording member's currency when the trade stores converted amounts, else its settlement
 * currency (the same basis as the portfolio's realized total).
 */
export interface HoldingDisposal {
  /** Requested purchases whose costs contributed to this sale, captured before later trades. */
  costSourceTransactionKeys: number[];
  /** The cost the sale relieved under the portfolio's method, the lots' fee share included. */
  costBasis: number;
  /** The sale's fee, or the fee of a lot (or AVERAGE pool) it relieved, was counted as zero. */
  feeConversionIncomplete: boolean;
  financialAssetKey: number;
  /** The purchase date of the oldest lot the sale consumed; null when it consumed none. */
  holdingPeriodStart: Date | null;
  portfolioKey: number;
  /** The sale's proceeds less its fee. */
  proceeds: number;
  /** The quantity sold, as recorded (split-adjusted as of the sale). */
  quantity: number;
  realizedGain: number;
  transactionDate: Date;
  transactionKey: number;
}

export interface HoldingOversell {
  /** The sale's UTC day, `YYYY-MM-DD`. */
  day: string;
  financialAssetKey: number;
  /** In today's units: adjusted for the splits after the sale. */
  quantity: BigType;
}

export interface HoldingReplayResult {
  allBatches: HoldingBatch[];
  /** One per sale, in the order of sortHoldingTimeline. */
  disposals: HoldingDisposal[];
  openBatches: HoldingBatch[];
  /** Requested purchases whose costs remain in each open position, including AVERAGE pool history. */
  openCostSourceTransactionKeys: Map<string, Set<number>>;
  oversoldByPortfolioAsset: Map<string, number>;
  /** What each sale sold beyond the open lots, in replay order. */
  oversells: HoldingOversell[];
  realizedCostBasisByPortfolioAsset: Map<string, number>;
}

export type HoldingTimelineItem = HoldingTransactionTimelineItem | StockSplitTimelineItem;

export interface HoldingTransactionTimelineItem
  extends Omit<
    HoldingBatch,
    'fee_amount' | 'financial_transaction_type_key' | 'quantity' | 'remaining_batch' | 'unit_appuser_amount' | 'unit_settlement_amount'
  > {
  fee_amount?: null | NumericInput;
  financial_transaction_type_key: NumericInput;
  itemType: 'TRANSACTION';
  /**
   * A sale's gross proceeds in the accounting currency, as recorded. When absent, quantity times
   * the unit amount.
   */
  proceeds_amount?: null | NumericInput;
  quantity: NumericInput;
  /** Original time in milliseconds when transaction_date is a report's calendar day. */
  transaction_instant?: number;
  unit_appuser_amount?: null | NumericInput;
  unit_settlement_amount: NumericInput;
}

export interface PortfolioAsset {
  averageBuyPrice: number;
  financialAssetCurrencyCode?: string;
  financialAssetEsgScore?: number | string;
  financialAssetKey: number;
  financialAssetLogoUrl?: string;
  financialAssetName: string;
  financialAssetSymbol: string;
  financialAssetType: string;
  portfolioKey?: number;
  portfolioName?: string;
  quantity: number;
}

export interface PortfolioHolding extends PortfolioAsset {
  /** Safe all-in cost per open unit in `currency`; null when incomplete. Prefer over legacy averageBuyPrice. */
  allocation: null | number;
  averageUnitCost?: null | number;
  /** Distinct unconverted trades across both open cost and realized gains. */
  gainsCompleteness?: ReportCompleteness;
  /**
   * The buys no rate converts into `currency` (the viewer's) that the open position's cost holds.
   * When not whole, `unrealizedGains` is null and `averageBuyPrice` (still a number for older
   * clients, mixing currencies) reads as unknown. Set by the holdings reads.
   */
  completeness?: ReportCompleteness;
  /** The same for the trades the asset's sales' gains read: when not whole, `realizedGains` is null. */
  realizedCompleteness?: ReportCompleteness;
  /** Populated only for Savings Certificate holdings — per-lot accrual detail for the web accrual panel. */
  certificadoAforroDetail?: CertificadoAforroHoldingDetail;
  currency: string;
  /** In `currency`, converted at the latest rate. */
  currentPrice: null | number;
  /**
   * The same price in the asset's own currency (`financialAssetCurrencyCode`), before
   * conversion. Set by the market-price path; absent elsewhere.
   */
  currentPriceInAssetCurrency?: null | number;
  currentValue: null | number;
  /** Set only when a fee of this asset had no usable exchange rate and was counted as zero. */
  feeConversionIncomplete?: boolean;
  invalidReason?: 'NEGATIVE_UNITS';
  isInvalid?: boolean;
  /**
   * Set (true) only when the market price is the last one stored because no market-data provider
   * knows the asset's symbol any more (`FinancialAsset.symbolNotFoundAt`).
   */
  priceStale?: boolean;
  /**
   * Set (true) only when no market-data provider knows the asset's symbol any more
   * (`FinancialAsset.symbolNotFoundAt`) and there is no price to show at all, market or the
   * household's own: the price is not pending, it will not come until the symbol is known again.
   */
  symbolUnrecognised?: boolean;
  /**
   * Lifetime realized gain of this asset in scope (its sales' proceeds less the cost they
   * relieved), in the same amounts as `unrealizedGains`. Null for an oversold holding. Set by
   * the holdings reads.
   */
  realizedGains?: null | number;
  /**
   * The trades of an invalid holding. Never set on another: installed mobile apps refuse the whole
   * list over it.
   */
  relatedTransactionKeys?: number[];
  unrealizedGains: null | number;
  unrealizedGainsPercentage: null | number;
}

export interface StockSplitTimelineItem {
  date: Date;
  denominator: NumericInput;
  financial_asset_key: number;
  itemType: 'SPLIT';
  numerator: NumericInput;
  split_ratio?: NumericInput;
}

interface AveragePool {
  assetKey: number;
  costSourceTransactionKeys: Set<number>;
  /** All-in remaining cost, fees included. */
  cost: BigType;
  /** The fee share still attached to the open position. */
  fees: BigType;
  /** A fee in the pool was counted as zero; cleared when the position closes. */
  feeConversionIncomplete: boolean;
  quantity: BigType;
}

type NumericInput = number | string;

export function filterValidHoldings(holdings: PortfolioHolding[]): PortfolioHolding[] {
  return holdings.filter((holding) => !holding.isInvalid);
}

export function getPortfolioAssetInvalidKey(portfolioKey: number, financialAssetKey: number): string {
  return `${portfolioKey}:${financialAssetKey}`;
}

/**
 * Recomputes `allocation` across a combined set of holdings (e.g. price-enriched assets plus
 * separately-valued Savings Certificate holdings — see `certificado-aforro-holdings.service.ts`).
 * Must run on the full combined array: computing allocation on a subset understates the total
 * and overstates every other holding's share.
 */
export function recomputeAllocation(holdings: PortfolioHolding[]): PortfolioHolding[] {
  const total = holdings.reduce((acc, holding) => acc + (holding.currentValue ?? 0), 0);
  return holdings.map((holding) => ({
    ...holding,
    allocation: holding.currentValue && total > 0 ? (holding.currentValue / total) * 100 : null,
  }));
}

function toHoldingBatch(transaction: HoldingTransactionTimelineItem, quantity: number): HoldingBatch {
  return {
    fee_amount: transaction.fee_amount == null ? 0 : Math.abs(Number(transaction.fee_amount)),
    ...(transaction.fee_conversion_incomplete ? { fee_conversion_incomplete: true } : {}),
    financial_asset_currency_code: transaction.financial_asset_currency_code,
    financial_asset_esg_score: transaction.financial_asset_esg_score,
    financial_asset_key: transaction.financial_asset_key,
    financial_asset_logo_url: transaction.financial_asset_logo_url,
    financial_asset_name: transaction.financial_asset_name,
    financial_asset_symbol: transaction.financial_asset_symbol,
    financial_asset_type_name: transaction.financial_asset_type_name,
    financial_transaction_type_key: Number(transaction.financial_transaction_type_key),
    portfolio_key: transaction.portfolio_key,
    quantity,
    remaining_batch: quantity,
    remaining_fee_amount: transaction.fee_amount == null ? 0 : Math.abs(Number(transaction.fee_amount)),
    transaction_date: transaction.transaction_date,
    transaction_key: transaction.transaction_key,
    unit_appuser_amount: transaction.unit_appuser_amount == null ? transaction.unit_appuser_amount : Number(transaction.unit_appuser_amount),
    unit_settlement_amount: Number(transaction.unit_settlement_amount),
  };
}

/**
 * Aggregate transaction batches into portfolio assets.
 * Combines remaining quantities from multiple lots into a single holding per asset.
 * Calculates the weighted average buy price of the remaining lots (under AVERAGE those lots
 * already carry the pooled unit cost).
 */
export function aggregateBatchesIntoAssets(batches: HoldingBatch[]): PortfolioAsset[] {
  const totalBasisByAsset = new Map<number, BigType>();
  return batches
    .filter((t) => t.remaining_batch != null && t.remaining_batch > 0) // Only lots with remaining quantity
    .reduce<PortfolioAsset[]>((acc, cur) => {
      const existingAssetKey = acc.find((x) => x.financialAssetKey === cur.financial_asset_key);
      const unitAmount = cur.unit_appuser_amount ?? cur.unit_settlement_amount;
      const remainingBatch = cur.remaining_batch ?? 0;
      const totalBasis = big(unitAmount).times(big(remainingBatch)).plus(big(cur.remaining_fee_amount ?? 0));
      if (existingAssetKey) {
        const newQuantity = existingAssetKey.quantity + remainingBatch;
        const combinedBasis = (totalBasisByAsset.get(cur.financial_asset_key) ?? big(0)).plus(totalBasis);
        totalBasisByAsset.set(cur.financial_asset_key, combinedBasis);
        existingAssetKey.averageBuyPrice = Number(combinedBasis.div(big(newQuantity)).toString());
        existingAssetKey.quantity = newQuantity;
      } else {
        totalBasisByAsset.set(cur.financial_asset_key, totalBasis);
        acc.push({
          averageBuyPrice: Number(totalBasis.div(big(remainingBatch || 1)).toString()),
          financialAssetCurrencyCode: cur.financial_asset_currency_code,
          financialAssetEsgScore: cur.financial_asset_esg_score,
          financialAssetKey: cur.financial_asset_key,
          financialAssetLogoUrl: cur.financial_asset_logo_url,
          financialAssetName: cur.financial_asset_name,
          financialAssetSymbol: cur.financial_asset_symbol,
          financialAssetType: cur.financial_asset_type_name,
          quantity: cur.remaining_batch || 0,
        });
      }
      return acc;
    }, []);
}

export function buildSplitAdjustedHoldingBatches(
  items: HoldingTimelineItem[],
  method: CostBasisMethodResolver = PortfolioCostBasisMethod.FIFO,
): HoldingBatch[] {
  return replayHoldingTimeline(items, method).openBatches;
}

/**
 * Replays buys, sells and splits per portfolio and asset into open lots and realized cost basis.
 *
 * `FIFO` consumes the oldest lots first: a sale relieves each lot's own unit cost plus its share
 * of that lot's fee. `AVERAGE` relieves cost at the running average of the open position, and the
 * sale leaves that average unchanged; fees paid on a buy join the pool and are relieved with it.
 * Splits scale quantity and unit cost inversely in both methods, so the cost basis is unchanged.
 *
 * Under `AVERAGE` the returned open lots still carry one row per purchase (their quantities are
 * consumed oldest-first, as in FIFO) but their unit costs are rewritten to the pooled average, so
 * `aggregateBatchesIntoAssets` reports the pooled `averageBuyPrice`. Closed lots keep the cost
 * they were bought at.
 */
export function replayHoldingTimeline(
  items: HoldingTimelineItem[],
  method: CostBasisMethodResolver = PortfolioCostBasisMethod.FIFO,
  /** Opt-in provenance for the purchases whose missing rates the caller needs to explain. */
  costSourceKeys?: ReadonlySet<number>,
): HoldingReplayResult {
  const replay = createHoldingReplay(method, costSourceKeys);
  for (const item of sortHoldingTimeline(items)) replay.apply(item);
  return replay.result();
}

/**
 * Splits precede trades on their day. A sale without a time can use the day's last buy.
 * Keep a broker's key order at identical timestamps when the sale is already covered:
 * selling then buying again matters to average cost.
 */
export function sortHoldingTimeline(items: readonly HoldingTimelineItem[]): HoldingTimelineItem[] {
  const entries = items.map((item) => {
    if (item.itemType === 'SPLIT') return { day: toDateKey(item.date), item, time: item.date.getTime() };
    // A report date labels a trade. Using it to order trades could move a
    // purchase past a sale that the oversell check and history already covered.
    const time = item.transaction_instant ?? item.transaction_date.getTime();
    const day = toDateKey(new Date(time));
    const positionDay = `${item.portfolio_key}:${item.financial_asset_key}:${day}`;
    const type = Number(item.financial_transaction_type_key);
    return { day, item, positionDay, time, type };
  }).sort((a, b) => {
    if (a.day !== b.day) return a.day.localeCompare(b.day);
    if (a.item.itemType !== b.item.itemType) return a.item.itemType === 'SPLIT' ? -1 : 1;
    if (a.time !== b.time) return a.time - b.time;
    return a.item.itemType === 'TRANSACTION' && b.item.itemType === 'TRANSACTION' ? a.item.transaction_key - b.item.transaction_key : 0;
  });

  // Moving a sale separately keeps the chronological order of timed trades. A
  // pairwise exception in the comparator could form a cycle with a third trade.
  const lastBuy = new Map<string, number>();
  entries.forEach(({ positionDay, type }, index) => {
    if (positionDay && type === FINANCIAL_TRANSACTION_TYPES.BUY) lastBuy.set(positionDay, index);
  });
  const ordered: HoldingTimelineItem[] = [];
  const deferred = new Map<number, HoldingTransactionTimelineItem[]>();
  // Only replay the prefix when an untimed sale actually precedes a buy at the
  // same timestamp. Reuse the normal lot and split arithmetic across such ties.
  let prior: HoldingReplay | undefined;
  let inspected = 0;
  const covered = (sale: HoldingTransactionTimelineItem) => {
    prior ??= createHoldingReplay();
    while (inspected < ordered.length) {
      const earlier = ordered[inspected++];
      if (earlier) prior.apply(earlier);
    }
    let left = big(Math.abs(Number(sale.quantity)));
    for (const batch of prior.result().openBatches) {
      if (batch.portfolio_key === sale.portfolio_key && batch.financial_asset_key === sale.financial_asset_key) left = left.minus(big(batch.remaining_batch ?? 0));
    }
    return left.lte(OPEN_QUANTITY);
  };

  entries.forEach(({ item, positionDay, time, type }, index) => {
    if (positionDay && type === FINANCIAL_TRANSACTION_TYPES.SELL && isTradeCalendarDay(new Date(time))) {
      const after = lastBuy.get(positionDay);
      if (after !== undefined && after > index && (entries[after]?.time !== time || !covered(item))) {
        const sales = deferred.get(after) ?? [];
        sales.push(item);
        deferred.set(after, sales);
        return;
      }
    }
    ordered.push(item);
    for (const sale of deferred.get(index) ?? []) ordered.push(sale);
  });
  return withReportSplits(ordered);
}

/** Keep the trade order, but use the viewer’s calendar for date-only stock splits. */
function withReportSplits(ordered: HoldingTimelineItem[]): HoldingTimelineItem[] {
  if (!ordered.some((item) => item.itemType === 'TRANSACTION' && item.transaction_instant != null)) return ordered;
  const splits = ordered.filter((item) => item.itemType === 'SPLIT');
  if (splits.length === 0) return ordered;
  const pending = Map.groupBy(splits.reverse(), (split) => split.financial_asset_key);
  const result: HoldingTimelineItem[] = [];
  for (const trade of ordered) {
    if (trade.itemType === 'SPLIT') continue;
    const asset = pending.get(trade.financial_asset_key);
    if (asset) {
      let next = asset.at(-1);
      while (next && next.date <= trade.transaction_date) {
        result.push(next);
        asset.pop();
        next = asset.at(-1);
      }
    }
    result.push(trade);
  }
  for (const remaining of pending.values()) {
    for (const split of remaining.reverse()) result.push(split);
  }
  return result;
}

/** Units left below this are the residue of split and average arithmetic, not a holding. */
export const OPEN_QUANTITY = 1e-9;

/** The share of what was bought that a sale of all of it can leave, its units rounded by a broker or a split. */
const ROUNDING_SHARE = 1e-6;

/**
 * Whether each portfolio still held anything at the end of each UTC day (`YYYY-MM-DD`) it traded on,
 * by portfolio key. An oversold position counts for nothing, as in the daily valuation.
 */
export function holdingsAfterTrades(items: readonly HoldingTimelineItem[]): Map<number, Map<string, boolean>> {
  const trades = items.filter((item) => item.itemType === 'TRANSACTION');
  return new Map([...Map.groupBy(trades, (trade) => trade.portfolio_key)].map(([portfolioKey, own]) => {
    const assets = new Set(own.map((trade) => trade.financial_asset_key));
    const splits = items.filter((item) => item.itemType === 'SPLIT' && assets.has(item.financial_asset_key));
    // The units left are the same under every cost basis method.
    const replays = new Map([...assets].map((assetKey) => [assetKey, createHoldingReplay()]));
    const held = new Set<number>();
    // Units bought since nothing was held, in units after the splits so far.
    const bought = new Map<number, number>();
    const heldAfter = new Map<string, boolean>();
    for (const item of sortHoldingTimeline([...splits, ...own])) {
      const replay = replays.get(item.financial_asset_key);
      replay?.apply(item);
      const boughtBefore = bought.get(item.financial_asset_key) ?? 0;
      if (item.itemType === 'SPLIT') {
        const { denominator, numerator } = normalizeSplitRatio(item);
        if (isFinitePositiveRatio(numerator, denominator)) bought.set(item.financial_asset_key, boughtBefore * Number(numerator) / Number(denominator));
        continue;
      }
      const total = boughtBefore + (Number(item.financial_transaction_type_key) === FINANCIAL_TRANSACTION_TYPES.BUY ? Math.abs(Number(item.quantity)) : 0);
      const { openBatches, oversoldByPortfolioAsset } = replay?.result() ?? { openBatches: [], oversoldByPortfolioAsset: new Map() };
      const left = openBatches.reduce((sum, batch) => sum + (batch.remaining_batch ?? 0), 0);
      const isHeld = oversoldByPortfolioAsset.size === 0 && left > Math.max(OPEN_QUANTITY, total * ROUNDING_SHARE);
      bought.set(item.financial_asset_key, isHeld ? total : 0);
      if (isHeld) held.add(item.financial_asset_key);
      else held.delete(item.financial_asset_key);
      heldAfter.set(toDateKey(item.transaction_date), held.size > 0);
    }
    return [portfolioKey, heldAfter];
  }));
}

/** A {@link replayHoldingTimeline} taken item by item, in {@link sortHoldingTimeline} order. */
export interface HoldingReplay {
  apply(item: HoldingTimelineItem): void;
  /** The position after the items applied so far; more can be applied after it. Its lots are the live ones. */
  result(): HoldingReplayResult;
}

export function createHoldingReplay(method: CostBasisMethodResolver = PortfolioCostBasisMethod.FIFO, costSourceKeys?: ReadonlySet<number>): HoldingReplay {
  const methodFor = typeof method === 'function' ? method : () => method;
  const allBatches: HoldingBatch[] = [];
  const disposals: HoldingDisposal[] = [];
  const oversoldByPortfolioAsset = new Map<string, number>();
  const oversells: HoldingOversell[] = [];
  const realizedCostBasisBigByPortfolioAsset = new Map<string, BigType>();
  // Running pooled position per `portfolio:asset`, only for AVERAGE portfolios.
  const averagePools = new Map<string, AveragePool>();

  const apply = (item: HoldingTimelineItem): void => {
    if (item.itemType === 'SPLIT') {
      const { denominator, numerator } = normalizeSplitRatio(item);
      if (!isFinitePositiveRatio(numerator, denominator)) return;
      const ratio = Number(numerator) / Number(denominator);
      for (const batch of allBatches) {
        if (batch.financial_asset_key !== item.financial_asset_key || batch.remaining_batch == null || batch.remaining_batch <= 0) continue;
        batch.quantity = Number(big(batch.quantity).times(big(ratio)).toString());
        batch.remaining_batch = Number(big(batch.remaining_batch).times(big(ratio)).toString());
        batch.unit_settlement_amount /= ratio;
        if (batch.unit_appuser_amount != null) batch.unit_appuser_amount /= ratio;
      }
      // A split scales the pooled position's quantity, never its cost: the average per unit
      // falls by the same ratio.
      for (const pool of averagePools.values()) {
        if (pool.assetKey === item.financial_asset_key) pool.quantity = pool.quantity.times(big(ratio));
      }
      for (const oversell of oversells) {
        if (oversell.financialAssetKey === item.financial_asset_key) oversell.quantity = oversell.quantity.times(big(ratio));
      }
      return;
    }

    const transaction = item;
    const normalizedQuantity = Number(transaction.quantity);
    const normalizedTransactionTypeKey = Number(transaction.financial_transaction_type_key);

    if (!Number.isFinite(normalizedQuantity)) return;
    // A zero-quantity sale still has proceeds the realized total counts, so it is a disposal.
    if (normalizedQuantity === 0 && normalizedTransactionTypeKey !== FINANCIAL_TRANSACTION_TYPES.SELL) return;
    const absoluteQuantity = Math.abs(normalizedQuantity);
    const assetKey = `${transaction.portfolio_key}:${transaction.financial_asset_key}`;
    const isAverage = methodFor(transaction.portfolio_key) === PortfolioCostBasisMethod.AVERAGE;

    if (normalizedTransactionTypeKey === FINANCIAL_TRANSACTION_TYPES.BUY) {
      const normalizedUnitSettlementAmount = Number(transaction.unit_settlement_amount);
      const normalizedUnitAppuserAmount = transaction.unit_appuser_amount == null ? transaction.unit_appuser_amount : Number(transaction.unit_appuser_amount);
      if (!Number.isFinite(normalizedUnitSettlementAmount)) return;
      if (normalizedUnitAppuserAmount != null && !Number.isFinite(normalizedUnitAppuserAmount)) return;
      const batch = {
        ...toHoldingBatch(transaction, absoluteQuantity),
        financial_transaction_type_key: normalizedTransactionTypeKey,
        unit_appuser_amount: normalizedUnitAppuserAmount,
        unit_settlement_amount: normalizedUnitSettlementAmount,
      };
      allBatches.push(batch);
      if (isAverage) {
        const unitAmount = normalizedUnitAppuserAmount ?? normalizedUnitSettlementAmount;
        const fee = big(batch.fee_amount ?? 0);
        const pool = averagePools.get(assetKey) ?? { assetKey: transaction.financial_asset_key, cost: big(0), costSourceTransactionKeys: new Set<number>(), feeConversionIncomplete: false, fees: big(0), quantity: big(0) };
        if (costSourceKeys?.has(transaction.transaction_key)) pool.costSourceTransactionKeys.add(transaction.transaction_key);
        pool.quantity = pool.quantity.plus(big(absoluteQuantity));
        if (transaction.fee_conversion_incomplete) pool.feeConversionIncomplete = true;
        pool.cost = pool.cost.plus(big(absoluteQuantity).times(big(unitAmount))).plus(fee);
        pool.fees = pool.fees.plus(fee);
        averagePools.set(assetKey, pool);
      }
      return;
    }

    if (normalizedTransactionTypeKey !== FINANCIAL_TRANSACTION_TYPES.SELL) return;

    const costSourceTransactionKeys = new Set<number>();
    let sellRemaining = absoluteQuantity;
    let saleCostBasis = big(0);
    let holdingPeriodStart: Date | null = null;
    let feeConversionIncomplete = transaction.fee_conversion_incomplete === true;
    for (const batch of allBatches) {
      if (sellRemaining <= 0) break;
      if (batch.portfolio_key !== transaction.portfolio_key || batch.financial_asset_key !== transaction.financial_asset_key) continue;
      const available = batch.remaining_batch ?? 0;
      if (available <= 0) continue;
      const consumed = Math.min(available, sellRemaining);
      holdingPeriodStart ??= batch.transaction_date;
      if (!isAverage && costSourceKeys?.has(batch.transaction_key)) costSourceTransactionKeys.add(batch.transaction_key);
      if (!isAverage && batch.fee_conversion_incomplete) feeConversionIncomplete = true;
      const batchUnitAmount = batch.unit_appuser_amount ?? batch.unit_settlement_amount;
      batch.remaining_batch = Number(big(available).minus(big(consumed)).toString());
      const feeRemaining = batch.remaining_fee_amount ?? 0;
      const feeAllocated = consumed === available
        ? big(feeRemaining)
        : big(feeRemaining).times(big(consumed)).div(big(available));
      batch.remaining_fee_amount = Number(big(feeRemaining).minus(feeAllocated).toString());
      if (!isAverage) {
        const relieved = big(consumed).times(big(batchUnitAmount)).plus(feeAllocated);
        saleCostBasis = saleCostBasis.plus(relieved);
        const realizedCostBasis = (realizedCostBasisBigByPortfolioAsset.get(assetKey) ?? big(0)).plus(relieved);
        realizedCostBasisBigByPortfolioAsset.set(assetKey, realizedCostBasis);
      }
      sellRemaining = Number(big(sellRemaining).minus(big(consumed)).toString());
    }
    if (sellRemaining > 1e-9) {
      oversoldByPortfolioAsset.set(assetKey, (oversoldByPortfolioAsset.get(assetKey) ?? 0) + sellRemaining);
      oversells.push({ day: toDateKey(transaction.transaction_date), financialAssetKey: transaction.financial_asset_key, quantity: big(sellRemaining) });
    }
    if (isAverage) {
      const pool = averagePools.get(assetKey);
      if (pool?.quantity.gt(0)) {
        // The quantity actually relieved from the lots above; an oversell relieves no cost.
        const soldQuantity = big(absoluteQuantity).minus(big(sellRemaining));
        const relievedQuantity = soldQuantity.gt(pool.quantity) ? pool.quantity : soldQuantity;
        if (relievedQuantity.gt(0)) {
          for (const key of pool.costSourceTransactionKeys) costSourceTransactionKeys.add(key);
        }
        const averageCost = pool.cost.div(pool.quantity);
        const feeShare = pool.fees.times(relievedQuantity).div(pool.quantity);
        saleCostBasis = relievedQuantity.times(averageCost);
        if (pool.feeConversionIncomplete) feeConversionIncomplete = true;
        const realizedCostBasis = (realizedCostBasisBigByPortfolioAsset.get(assetKey) ?? big(0))
          .plus(saleCostBasis);
        realizedCostBasisBigByPortfolioAsset.set(assetKey, realizedCostBasis);
        pool.cost = pool.cost.minus(saleCostBasis);
        pool.fees = pool.fees.minus(feeShare);
        pool.quantity = pool.quantity.minus(relievedQuantity);
        if (!pool.quantity.gt(0)) {
          pool.feeConversionIncomplete = false;
          pool.costSourceTransactionKeys.clear();
        }
      }
    }

    const proceeds = saleProceedsNetOfFee(transaction, absoluteQuantity);
    disposals.push({
      costBasis: Number(saleCostBasis.toString()),
      costSourceTransactionKeys: [...costSourceTransactionKeys],
      feeConversionIncomplete,
      financialAssetKey: transaction.financial_asset_key,
      holdingPeriodStart,
      portfolioKey: transaction.portfolio_key,
      proceeds: Number(proceeds.toString()),
      quantity: absoluteQuantity,
      realizedGain: Number(proceeds.minus(saleCostBasis).toString()),
      transactionDate: transaction.transaction_date,
      transactionKey: transaction.transaction_key,
    });
  };

  const result = (): HoldingReplayResult => {
    if (averagePools.size > 0) applyAveragePoolToOpenBatches(allBatches, averagePools);

    const openBatches = allBatches.filter((batch) => batch.remaining_batch != null && batch.remaining_batch > 0);
    const openCostSourceTransactionKeys = new Map<string, Set<number>>();
    for (const batch of openBatches) {
      const key = getPortfolioAssetInvalidKey(batch.portfolio_key, batch.financial_asset_key);
      const pool = averagePools.get(key);
      if (pool) {
        if (!openCostSourceTransactionKeys.has(key)) openCostSourceTransactionKeys.set(key, pool.costSourceTransactionKeys);
      } else if (costSourceKeys?.has(batch.transaction_key)) {
        const sources = openCostSourceTransactionKeys.get(key) ?? new Set<number>();
        sources.add(batch.transaction_key);
        openCostSourceTransactionKeys.set(key, sources);
      }
    }
    return {
      allBatches,
      disposals,
      openBatches,
      openCostSourceTransactionKeys,
      oversells,
      oversoldByPortfolioAsset,
      realizedCostBasisByPortfolioAsset: new Map(
        [...realizedCostBasisBigByPortfolioAsset].map(([key, value]) => [key, Number(value.toString())]),
      ),
    };
  };

  return { apply, result };
}

/**
 * Whether `after` leaves a position more oversold than `before` at the end of any day: the whole
 * dated series is compared, so a change that only moves an oversell to an earlier day counts. Both
 * timelines are one asset's in one portfolio, with the same splits.
 */
export function isMoreOversold(before: HoldingTimelineItem[], after: HoldingTimelineItem[]): boolean {
  const oversellsAfter = replayHoldingTimeline(after).oversells;
  if (oversellsAfter.length === 0) return false;
  const oversellsBefore = replayHoldingTimeline(before).oversells;
  const oversoldBy = (oversells: HoldingOversell[], day: string) =>
    oversells.reduce((sum, oversell) => (oversell.day <= day ? sum.plus(oversell.quantity) : sum), big(0));
  // It only grows on the days of `after`'s own oversells, so no other day needs a look.
  return [...new Set(oversellsAfter.map((oversell) => oversell.day))].some((day) => {
    const was = oversoldBy(oversellsBefore, day);
    // The replay keeps quantities as numbers, so a large one carries a rounding error of its size.
    const tolerance = Math.max(1e-9, Number(was.toString()) * 1e-12);
    return oversoldBy(oversellsAfter, day).minus(was).gt(big(tolerance));
  });
}

/**
 * Rewrites the open lots of an AVERAGE portfolio so their aggregate is the pooled position:
 * every open lot carries the pooled ex-fee unit cost, and the pool's remaining fee is spread
 * across them by remaining quantity. `aggregateBatchesIntoAssets` then reports the pooled
 * `averageBuyPrice` and the same total cost basis the pool holds.
 */
function applyAveragePoolToOpenBatches(allBatches: HoldingBatch[], averagePools: Map<string, AveragePool>): void {
  for (const [key, pool] of averagePools) {
    if (!pool.quantity.gt(0)) continue;
    const openBatches = allBatches.filter(
      (batch) => `${batch.portfolio_key}:${batch.financial_asset_key}` === key && batch.remaining_batch != null && batch.remaining_batch > 0,
    );
    const totalRemaining = openBatches.reduce((sum, batch) => sum.plus(big(batch.remaining_batch ?? 0)), big(0));
    if (!totalRemaining.gt(0)) continue;
    const unitCost = pool.cost.minus(pool.fees).div(pool.quantity);
    for (const batch of openBatches) {
      const share = big(batch.remaining_batch ?? 0).div(totalRemaining);
      if (batch.unit_appuser_amount != null) batch.unit_appuser_amount = Number(unitCost.toString());
      else batch.unit_settlement_amount = Number(unitCost.toString());
      batch.remaining_fee_amount = Number(pool.fees.times(share).toString());
    }
  }
}

/**
 * A sale's proceeds less its fee, as the realized total counts them: the recorded proceeds when
 * the timeline carries them, else quantity times the unit amount.
 */
function isFinitePositiveRatio(numerator: NumericInput, denominator: NumericInput): boolean {
  const normalizedNumerator = Number(numerator);
  const normalizedDenominator = Number(denominator);
  const ratio = normalizedNumerator / normalizedDenominator;
  return (
    Number.isFinite(normalizedNumerator) &&
    Number.isFinite(normalizedDenominator) &&
    normalizedNumerator > 0 &&
    normalizedDenominator > 0 &&
    Number.isFinite(ratio) &&
    ratio > 0
  );
}

function normalizeSplitRatio(item: StockSplitTimelineItem): { denominator: NumericInput; numerator: NumericInput } {
  if (Number.isFinite(Number(item.numerator)) && Number.isFinite(Number(item.denominator))) {
    return { denominator: item.denominator, numerator: item.numerator };
  }
  const splitRatio = Number(item.split_ratio);
  if (Number.isFinite(splitRatio) && splitRatio > 0) {
    return { denominator: 1, numerator: splitRatio };
  }
  return item;
}

function saleProceedsNetOfFee(transaction: HoldingTransactionTimelineItem, absoluteQuantity: number): BigType {
  const fee = transaction.fee_amount == null ? 0 : Math.abs(Number(transaction.fee_amount));
  const gross = transaction.proceeds_amount == null
    ? big(absoluteQuantity).times(big(Number(transaction.unit_appuser_amount ?? transaction.unit_settlement_amount)))
    : big(Math.abs(Number(transaction.proceeds_amount)));
  return gross.minus(big(fee));
}

function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}
