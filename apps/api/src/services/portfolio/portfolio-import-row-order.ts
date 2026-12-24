/**
 * The order a portfolio import writes its rows in. It decides what a sale may sell and, under
 * AVERAGE cost, what the shares it sells cost, so it follows the file: by date, then by time when
 * every row of that date has one, then as the file lists the day, read backwards in a file that
 * lists the newest first. Only a sale that order would refuse takes buys of its own day ahead of it.
 */
import type { EntityManager } from '@mikro-orm/core';
import { normalizePortfolioTransactionQuantity } from '@wondermoney/shared';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import type { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { type PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import type { PortfolioImportSession } from '@entity/PortfolioImportSession';

import { type HoldingTimelineItem, replayHoldingTimeline } from './portfolio-holdings.utils';

interface DateChanges { earlier: number; later: number }

/**
 * The buys of a refused sale's own day, still to be imported, that have to come before it: the
 * fewest, in order, that leave nothing oversold. None when it fits without them, so was refused for
 * another reason, or does not fit even with them all, which is a real oversell.
 */
export async function buysNeededBySale(em: EntityManager, session: PortfolioImportSession, sale: PortfolioImportRow, pending: PortfolioImportRow[]): Promise<PortfolioImportRow[]> {
  const asset = sale.financialAssetKey;
  if (!asset || sideOf(sale) !== 'SELL') return [];
  const buys = pending.filter((row) => row.status === PortfolioImportRowStatus.READY
    && sideOf(row) === 'BUY'
    && row.financialAssetKey?.financialAssetKey === asset.financialAssetKey
    && dateOf(row) === dateOf(sale)
    // Another time that day is the broker's word on which came first.
    && (secondsOf(row) ?? secondsOf(sale)) === (secondsOf(sale) ?? secondsOf(row)));
  if (buys.length === 0) return [];

  const portfolioKey = session.portfolioKey.portfolioKey;
  const stored = await em.find(FinancialTransaction, { deletedAt: undefined, financialAssetKey: asset, portfolioKey: { portfolioKey } }, { populate: ['financialTransactionTypeKey'] });
  const splits = await em.find(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', deletedAt: undefined, financialAssetKey: asset });
  const timeline: HoldingTimelineItem[] = [
    ...stored.map((trade) => timelineTrade(portfolioKey, asset, trade.financialTransactionTypeKey?.financialTransactionTypeKey ?? 0, trade.quantity, trade.transactionDate ?? new Date(0), trade.transactionKey)),
    ...splits.map((split) => ({ date: split.date, denominator: split.denominator ?? Number.NaN, financial_asset_key: asset.financialAssetKey, itemType: 'SPLIT' as const, numerator: split.numerator ?? Number.NaN, split_ratio: split.splitRatio })),
  ];
  const fitsAfter = (count: number) => {
    // Keys past every stored one, in the order the rows would be written.
    const written = [...buys.slice(0, count), sale].map((row, position) => {
      const side = row === sale ? 'SELL' : 'BUY';
      const quantity = normalizePortfolioTransactionQuantity(side, Number(row.normalizedJson?.['quantity']));
      return timelineTrade(portfolioKey, asset, FINANCIAL_TRANSACTION_TYPES[side], quantity, toDate(row.normalizedJson?.['date']) ?? new Date(0), Number.MAX_SAFE_INTEGER - buys.length + position);
    });
    return !replayHoldingTimeline([...timeline, ...written]).oversoldByPortfolioAsset.has(`${portfolioKey}:${asset.financialAssetKey}`);
  };
  if (fitsAfter(0) || !fitsAfter(buys.length)) return [];
  let tooFew = 0;
  let enough = buys.length;
  while (enough - tooFew > 1) {
    const middle = Math.floor((tooFew + enough) / 2);
    if (fitsAfter(middle)) enough = middle; else tooFew = middle;
  }
  return buys.slice(0, enough);
}

/** The rows, in the order the file says they were traded. `rows` come in the file's own order. */
export function inTradeOrder(rows: PortfolioImportRow[]): PortfolioImportRow[] {
  // Rows with an id are the file's trades; the others were left out or could not be read.
  const trades = rows.filter((row) => row.internalTransactionId);
  const untimedDates = new Set(trades.filter((row) => secondsOf(row) === undefined).map(dateOf));
  const orderedAt = (row: PortfolioImportRow) => (dateOf(row) ?? 0) + (untimedDates.has(dateOf(row)) ? 0 : (secondsOf(row) ?? 0) * 1000);

  const assetOf = (row: PortfolioImportRow) => row.financialAssetKey?.financialAssetKey;
  const fileChanges = dateChanges(trades.map(orderedAt));
  // A file grouped by asset starts over with each one, so its direction shows within them.
  const byAsset = new Map([...Map.groupBy(trades, assetOf)].map(([asset, group]) => [asset, dateChanges(group.map(orderedAt))]));
  const withinAssets = [...byAsset.values()].reduce((sum, { earlier, later }) => ({ earlier: sum.earlier + earlier, later: sum.later + later }), { earlier: 0, later: 0 });
  const mostlyNewestFirst = withinAssets.earlier > withinAssets.later;
  const isNewestFirst = (changes: DateChanges | undefined) => {
    // One way only is a direction; none, or both, is not.
    if (changes && (changes.earlier > 0) !== (changes.later > 0)) return changes.earlier > 0;
    return undefined;
  };
  const newestFirst = (row: PortfolioImportRow) => isNewestFirst(fileChanges) ?? isNewestFirst(byAsset.get(assetOf(row))) ?? mostlyNewestFirst;
  const listed = (row: PortfolioImportRow) => (newestFirst(row) ? -row.rowNumber : row.rowNumber);
  return [...rows].sort((a, b) => orderedAt(a) - orderedAt(b) || listed(a) - listed(b));
}

export function toDate(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value !== 'string') return undefined;
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (isoDate) {
    const [_, year, month, day] = isoDate;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    return date.toISOString().slice(0, 10) === value ? date : undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return undefined;
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const ymd = parsed.toISOString().slice(0, 10);
    const inputYmd = value.slice(0, 10);
    if (ymd !== inputYmd) return undefined;
  }
  return parsed;
}

function dateOf(row: PortfolioImportRow) { return toDate(row.normalizedJson?.['date'])?.getTime(); }

/** How often a list of times goes back, and forward, from one to the next. */
function dateChanges(times: number[]): DateChanges {
  const changes = { earlier: 0, later: 0 };
  for (const [index, time] of times.entries()) {
    const previous = times[index - 1] ?? time;
    if (time > previous) changes.later++;
    if (time < previous) changes.earlier++;
  }
  return changes;
}

/** The time some brokers write beside the date (`20240102;101112`), in seconds of the day. */
function secondsOf(row: PortfolioImportRow): number | undefined {
  const time = row.normalizedJson?.['tradeTime'];
  if (typeof time !== 'string') return undefined;
  return Number(time.slice(0, 2)) * 3600 + Number(time.slice(2, 4)) * 60 + Number(time.slice(4, 6));
}

function sideOf(row: PortfolioImportRow): string | undefined {
  const { transactionType, transactionTypeId } = row.normalizedJson ?? {};
  if (typeof transactionTypeId === 'number') return Object.entries(FINANCIAL_TRANSACTION_TYPES).find(([, key]) => key === transactionTypeId)?.[0];
  return typeof transactionType === 'string' ? transactionType : undefined;
}

/** A trade as the replay reads it, for its quantities only. */
function timelineTrade(portfolioKey: number, asset: FinancialAsset, typeKey: number, quantity: number, date: Date, transactionKey: number): HoldingTimelineItem {
  return {
    financial_asset_key: asset.financialAssetKey,
    financial_asset_name: asset.name ?? asset.symbol,
    financial_asset_symbol: asset.symbol,
    financial_asset_type_name: '',
    financial_transaction_type_key: typeKey,
    itemType: 'TRANSACTION',
    portfolio_key: portfolioKey,
    quantity,
    transaction_date: date,
    transaction_key: transactionKey,
    unit_settlement_amount: 0,
  };
}
