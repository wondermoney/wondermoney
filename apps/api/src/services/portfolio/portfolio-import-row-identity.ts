/**
 * Which id each row of a broker file is stored under (`FinancialTransaction.internalTransactionId`).
 *
 * `generatePortfolioImportInternalTransactionId` gives a row one id from its order id, or from its
 * fields when it has none. A file can hold several trades with the same such id: an order filled in
 * parts, or two identical trades without an order id. The first keeps the id as it is, so trades
 * stored before repeats were told apart are still found; each other gets an id of its own, from the
 * trade's own fields under its order id and from which repeat of them it is, never from its place
 * in the file. A row repeated whole, every cell the same, with the same order id is one trade.
 *
 * A file can come back longer or in another order, so "the first" is settled against what is
 * stored: the trade already stored under the id is matched to the row it came from (`distance`),
 * and only when nothing is stored does the file's order decide. The import runs this for the
 * preview and again when it writes, in case another import wrote in between.
 */
import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/core';

import { FinancialTransaction } from '@entity/FinancialTransaction';

import { generatePortfolioImportInternalTransactionId } from './portfolio-csv-column-mapping.utils';

export interface ImportedTradeRow {
  /** The row's fields as the import reads them, dates as ISO text and quantities positive. */
  normalized: Record<string, unknown>;
  /** The row's cells as the file has them. */
  raw: Record<string, unknown>;
  /** The id from `generatePortfolioImportInternalTransactionId`. */
  sharedId: string;
}

export interface ImportIdentityContext { brokerId?: number; portfolioId: number; tenantId: number }

export interface ImportRowIdentity {
  internalTransactionId: string;
  /** The row repeats an earlier row of the file whole, under the same order id. */
  repeatsEarlierRow: boolean;
  /** A trade is already stored under the id, deleted ones included. */
  stored: boolean;
}

/** Ids looked up in one query, well under the parameters Postgres takes. */
const LOOKUP_BATCH = 5000;

/** Rows with the same trade fields under one shared id. */
interface SameTrades { indexes: number[]; repeatIds: string[]; row: ImportedTradeRow }

/** The id a row's order id gives, or undefined when it has none. */
export function orderSharedId(normalized: Record<string, unknown> | undefined, context: ImportIdentityContext): string | undefined {
  const externalTransactionId = normalized?.['externalTransactionId'];
  if (typeof externalTransactionId !== 'string' || !externalTransactionId.trim()) return undefined;
  return generatePortfolioImportInternalTransactionId({ ...context, externalTransactionId });
}

/** The identity of each row, in the order given, which must be the file's. */
export async function identifyImportRows(em: EntityManager, rows: ImportedTradeRow[]): Promise<ImportRowIdentity[]> {
  const identities = new Array<ImportRowIdentity>(rows.length);
  const repeats: { index: number; of: number }[] = [];
  const bySharedId = new Map<string, Map<string, SameTrades>>();
  const firstWithCells = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (hasOrderId(row)) {
      const cells = JSON.stringify([row.sharedId, ...Object.entries(row.raw).sort(([a], [b]) => (a < b ? -1 : 1))]);
      const earlier = firstWithCells.get(cells);
      if (earlier !== undefined) {
        repeats.push({ index, of: earlier });
        continue;
      }
      firstWithCells.set(cells, index);
    }
    const trades = bySharedId.get(row.sharedId) ?? new Map<string, SameTrades>();
    bySharedId.set(row.sharedId, trades);
    const fields = tradeFields(row);
    const same = trades.get(fields) ?? { indexes: [], repeatIds: [], row };
    trades.set(fields, same);
    same.indexes.push(index);
    same.repeatIds.push(repeatId(row, fields, same.indexes.length));
  }

  const storedTrades = await findStoredTrades(em, [...bySharedId].flatMap(([sharedId, trades]) => [sharedId, ...[...trades.values()].flatMap((same) => same.repeatIds)]));
  for (const [sharedId, trades] of bySharedId) {
    const holder = sharedIdHolder([...trades.values()], storedTrades, sharedId);
    for (const same of trades.values()) {
      // The shared id stands for the first of its trades, so their repeats count from the second.
      const repeatIds = same === holder ? same.repeatIds.slice(1) : same.repeatIds;
      const isStored = (id: string) => storedTrades.has(id);
      const ids = [...(same === holder ? [sharedId] : []), ...same.repeatIds.filter(isStored), ...repeatIds.filter((id) => !isStored(id))];
      for (const [position, index] of same.indexes.entries()) {
        const internalTransactionId = ids[position] ?? sharedId;
        identities[index] = { internalTransactionId, repeatsEarlierRow: false, stored: isStored(internalTransactionId) };
      }
    }
  }
  for (const { index, of } of repeats) {
    const earlier = identities[of];
    if (earlier) identities[index] = { ...earlier, repeatsEarlierRow: true };
  }
  return identities;
}

/**
 * How far a stored trade is from a row: 0 when it is the row's trade, more for each field that
 * differs. The person may have corrected the stored trade since, so the nearest row is its own.
 */
function distance(stored: FinancialTransaction, row: ImportedTradeRow): number {
  const { assetName, assetSymbol, date, quantity, transactionType, unitPrice } = row.normalized;
  const symbol = stored.financialAssetKey?.symbol;
  const sameAsset = symbol !== undefined && (symbol === assetSymbol || symbol.split('.')[0] === assetSymbol || stored.financialAssetKey?.name === assetName);
  const sameTime = typeof date === 'string' && stored.transactionDate?.getTime() === new Date(date).getTime();
  return (sameAsset ? 0 : 1)
    + (sameTime ? 0 : 1)
    + (stored.financialTransactionTypeKey?.name === transactionType ? 0 : 1)
    + numberDistance(Math.abs(stored.quantity), Number(quantity))
    + numberDistance(stored.settlementUnitAmount, Number(unitPrice));
}

async function findStoredTrades(em: EntityManager, ids: string[]): Promise<Map<string, FinancialTransaction>> {
  const stored = new Map<string, FinancialTransaction>();
  for (let start = 0; start < ids.length; start += LOOKUP_BATCH) {
    // Deleted trades too: their ids stay taken, and a trade the person deleted is not brought back.
    const trades = await em.find(FinancialTransaction, { internalTransactionId: { $in: ids.slice(start, start + LOOKUP_BATCH) } }, { populate: ['financialAssetKey', 'financialTransactionTypeKey'] });
    for (const trade of trades) stored.set(trade.internalTransactionId, trade);
  }
  return stored;
}

function hasOrderId(row: ImportedTradeRow) { return Boolean(row.normalized['externalTransactionId']); }

/** 0 for equal numbers (to the 8 decimals a trade is stored with), else 1 plus their relative difference. */
function numberDistance(a: number, b: number): number {
  const difference = Math.abs(a - b);
  return difference <= 1e-8 ? 0 : 1 + difference / Math.max(Math.abs(a), Math.abs(b));
}

function repeatId(row: ImportedTradeRow, fields: string, repeat: number): string {
  const kind = hasOrderId(row) ? 'external' : 'row-hash';
  return `portfolio-import:${kind}:${createHash('sha256').update(JSON.stringify([row.sharedId, fields, repeat])).digest('hex').slice(0, 32)}`;
}

/** Whose first trade the shared id stands for: the one stored under it, else the file's first not stored under another id. */
function sharedIdHolder(trades: SameTrades[], storedTrades: Map<string, FinancialTransaction>, sharedId: string): SameTrades | undefined {
  const open = trades.filter((same) => same.repeatIds.some((id) => !storedTrades.has(id)));
  const stored = storedTrades.get(sharedId);
  if (!stored) return open[0];
  return open
    .map((same) => ({ away: distance(stored, same.row), same }))
    .reduce<undefined | { away: number; same: SameTrades }>((nearest, candidate) => (nearest && nearest.away <= candidate.away ? nearest : candidate), undefined)?.same;
}

/** What tells two trades of one order apart. Without an order id the shared id already covers every field. */
function tradeFields(row: ImportedTradeRow): string {
  if (!hasOrderId(row)) return '';
  const { assetSymbol, date, quantity, transactionType, unitPrice } = row.normalized;
  return JSON.stringify([assetSymbol, date, transactionType, quantity, unitPrice]);
}
