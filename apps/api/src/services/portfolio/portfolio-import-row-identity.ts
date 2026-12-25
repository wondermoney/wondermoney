/**
 * Which id each row of a broker file is stored under (`FinancialTransaction.internalTransactionId`),
 * and whether its trade is stored already.
 *
 * `generatePortfolioImportInternalTransactionId` gives a row one id from its order id, or from its
 * fields when it has none. A file can hold several trades with the same such id: an order filled in
 * parts, or two identical trades without an order id. The first keeps the id as it is, so trades
 * stored before repeats were told apart are still found; each other gets an id of its own, from the
 * trade's day, side, quantity and price and from which repeat of them it is, never from its place
 * in the file. A row repeated whole, every cell the same, with the same order id is one trade.
 *
 * A file can come back longer, shorter, in another order or with an asset renamed, so the rows of an
 * order are first matched to the trades stored for it, each to the row it came from
 * (`matchStoredTrades`); only a row left over is a new trade.
 *
 * Order ids that are all small plain numbers (`isSmallNumber`) may only count this file's rows and
 * start again in the next, so it is weak evidence. A row it does not match is also looked up by what
 * the row says: under the id a row without an order id gets, and, when the file's numbers started
 * again (`restartEvidence`), among the trades stored under any
 * such number. A row without an order id is looked up among those too. The import runs this for the preview
 * and again when it writes, in case another import wrote in between.
 */
import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/core';

import { SAVINGS_CERTIFICATE_TYPE_NAME } from '@app/constants/savings-certificate';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { restartEvidence } from '@utils/restarted-numbers';
import { isSmallNumber } from '@utils/small-number';

import { certificateImportAmounts } from './certificate-import-amounts';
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

/** Items per query, well under the parameters Postgres takes. */
const LOOKUP_BATCH = 5000;

/** What a trade was: from a row, from the row a stored trade came from, or from the stored trade. */
interface TradeFacts { date: string; price: number; quantity: number; side: string; /** The time of day, when the file gives one. */ time?: string }

/** A row of an order, with the id it takes if its trade is not stored and the first row's id is taken. */
interface OrderRow { facts: TradeFacts; index: number; normalized: Record<string, unknown>; repeatId: string }

interface StoredTrade {
  /** Whether the facts are the trade's as it was imported, rather than as it is now. */
  asImported: boolean;
  facts: TradeFacts;
  /** The row it came from, until import rows are purged. */
  source?: Record<string, unknown>;
  trade: FinancialTransaction;
}

/** The identity of each row, in the order given, which must be the file's. */
export async function identifyImportRows(em: EntityManager, rows: ImportedTradeRow[], context: ImportIdentityContext): Promise<ImportRowIdentity[]> {
  const identities = new Array<ImportRowIdentity>(rows.length);
  const wholeRepeats: { index: number; of: number }[] = [];
  const firstWithCells = new Map<string, number>();
  const orders = new Map<string, OrderRow[]>();
  const repeatCounts = new Map<string, number>();
  const plainIds: { id: string; index: number }[] = [];
  const nextRepeat = (key: string) => {
    const repeat = (repeatCounts.get(key) ?? 0) + 1;
    repeatCounts.set(key, repeat);
    return repeat;
  };
  for (const [index, { normalized, raw, sharedId }] of rows.entries()) {
    if (!orderIdOf(normalized)) {
      // The id covers every field, so its trades are alike and only their number counts.
      const repeat = nextRepeat(sharedId);
      plainIds.push({ id: repeat === 1 ? sharedId : repeatId('row-hash', [sharedId, repeat]), index });
      continue;
    }
    const cells = JSON.stringify([sharedId, ...Object.entries(raw).sort(([a], [b]) => (a < b ? -1 : 1))]);
    const earlier = firstWithCells.get(cells);
    if (earlier !== undefined) {
      wholeRepeats.push({ index, of: earlier });
      continue;
    }
    firstWithCells.set(cells, index);
    const facts = factsOfRow(normalized);
    const { date, price, quantity, side, time = '' } = facts;
    const fields = [sharedId, date, time, side, quantity, price];
    const order = orders.get(sharedId) ?? [];
    orders.set(sharedId, order);
    order.push({ facts, index, normalized, repeatId: repeatId('external', [...fields, nextRepeat(JSON.stringify(fields))]) });
  }

  const storedPlainIds = new Set((await findInBatches(plainIds.map(({ id }) => id), (ids) => em.find(FinancialTransaction, { internalTransactionId: { $in: ids } }))).map((trade) => trade.internalTransactionId));
  for (const { id, index } of plainIds) identities[index] = { internalTransactionId: id, repeatsEarlierRow: false, stored: storedPlainIds.has(id) };

  const storedByOrder = await findStoredOrderTrades(em, orders, context);
  const isCount = [...orders.values()].every(([row]) => row !== undefined && isSmallNumber(orderIdOf(row.normalized)));
  const numberedOrders = isCount ? [...orders] : [];
  const underNumbers = plainIds.length > 0 || numberedOrders.length > 0 ? await findTradesUnderNumbers(em, context) : [];
  // A trade is stored or not, never possibly, so thin evidence counts too: a new trade is not left out.
  const isRestarted = restartEvidence(
    numberedOrders.flatMap(([, order]) => order.map((row) => ({ ...numberedFacts(row.facts, orderIdOf(row.normalized)), row }))),
    underNumbers.map((stored) => ({ ...numberedFacts(stored.facts, stored.trade.externalTransactionId ?? ''), stored })),
    ({ row }, { stored }) => row.facts.side === stored.facts.side && sameAsset(stored, row),
  ) !== 'none';
  const matchesByOrder = new Map([...orders].map(([sharedId, order]) => [sharedId, matchStoredTrades(order, storedByOrder.get(sharedId) ?? [], { sameAssetOnly: isRestarted })]));
  await matchByContent(em, context, {
    identities,
    isRestarted,
    numbered: numberedOrders.flatMap(([sharedId, order]) => order.map((row) => ({ matches: matchesByOrder.get(sharedId)!, row }))),
    plain: plainIds.flatMap(({ id, index }): OrderRow[] => (storedPlainIds.has(id) ? [] : [{ facts: factsOfRow(rows[index]!.normalized), index, normalized: rows[index]!.normalized, repeatId: id }])),
    underNumbers,
  });
  for (const [sharedId, order] of orders) {
    const storedTrades = storedByOrder.get(sharedId) ?? [];
    const matches = matchesByOrder.get(sharedId)!;
    const taken = new Set(storedTrades.map(({ trade }) => trade.internalTransactionId));
    // Rows alike share their repeat ids, so one whose own is stored takes another's that is not.
    const freeIds = new Map<string, string[]>();
    for (const row of order) {
      if (taken.has(row.repeatId)) continue;
      const key = factsKey(row.facts, timeKey(row.facts));
      const free = freeIds.get(key) ?? [];
      freeIds.set(key, free);
      free.push(row.repeatId);
    }
    for (const row of order) {
      const match = matches.get(row);
      if (match) {
        identities[row.index] = { internalTransactionId: match.internalTransactionId, repeatsEarlierRow: false, stored: true };
        continue;
      }
      const internalTransactionId = taken.has(sharedId) ? freeIds.get(factsKey(row.facts, timeKey(row.facts)))?.shift() ?? row.repeatId : sharedId;
      taken.add(internalTransactionId);
      identities[row.index] = { internalTransactionId, repeatsEarlierRow: false, stored: false };
    }
  }
  for (const { index, of } of wholeRepeats) {
    const earlier = identities[of];
    if (earlier) identities[index] = { ...earlier, repeatsEarlierRow: true };
  }
  return identities;
}

/** The id a row's order id gives, or undefined when it has none. */
export function orderSharedId(normalized: Record<string, unknown> | undefined, context: ImportIdentityContext): string | undefined {
  const externalTransactionId = normalized && orderIdOf(normalized);
  return externalTransactionId ? generatePortfolioImportInternalTransactionId({ ...context, externalTransactionId }) : undefined;
}

function dayOf(date: string) { return date.slice(0, 10); }

/** Two trades with the same key are alike; `when` is the date to compare, to the day or in full. */
function factsKey({ price, quantity, side }: TradeFacts, when: string) {
  // A trade is stored to 8 decimals.
  return `${when}|${side}|${quantity.toFixed(8)}|${price.toFixed(8)}`;
}

function factsOfRow(normalized: Record<string, unknown>): TradeFacts {
  const { quantity, tradeTime, transactionType, unitPrice } = normalized;
  const date = String(normalized['date']);
  // A date alone is stored as its midnight.
  const time = typeof tradeTime === 'string' ? tradeTime : date.endsWith('T00:00:00.000Z') ? undefined : date.slice(11);
  return { date, price: Number(unitPrice), quantity: Number(quantity), side: String(transactionType), time };
}

async function findInBatches<Item, Found>(items: Item[], find: (batch: Item[]) => Promise<Found[]>): Promise<Found[]> {
  const found: Found[] = [];
  for (let start = 0; start < items.length; start += LOOKUP_BATCH) found.push(...await find(items.slice(start, start + LOOKUP_BATCH)));
  return found;
}

/** Every trade stored for the orders, by the order's shared id, with what each was when imported. */
async function findStoredOrderTrades(em: EntityManager, orders: Map<string, OrderRow[]>, context: ImportIdentityContext): Promise<Map<string, StoredTrade[]>> {
  const sharedIdByOwnId = new Map<string, string>();
  const sharedIdByOrderId = new Map<string, string>();
  const rowByRepeatId = new Map<string, OrderRow>();
  for (const [sharedId, order] of orders) {
    sharedIdByOwnId.set(sharedId, sharedId);
    for (const row of order) {
      sharedIdByOwnId.set(row.repeatId, sharedId);
      sharedIdByOrderId.set(orderIdOf(row.normalized), sharedId);
      rowByRepeatId.set(row.repeatId, row);
    }
  }
  const populate = ['financialAssetKey.financialAssetTypeKey', 'financialTransactionTypeKey'] as const;
  // Deleted trades too: their ids stay taken, and a trade the person deleted is not brought back.
  const byOwnId = await findInBatches([...sharedIdByOwnId.keys()], (ids) => em.find(FinancialTransaction, { internalTransactionId: { $in: ids } }, { populate }));
  const byOrderId = await findInBatches([...sharedIdByOrderId.keys()], (ids) => em.find(FinancialTransaction, {
    externalTransactionId: { $in: ids },
    financialBrokerKey: context.brokerId === undefined ? null : { financialBrokerKey: context.brokerId },
    portfolioKey: { portfolioKey: context.portfolioId },
  }, { populate }));
  const trades = new Map([...byOwnId, ...byOrderId].map((trade) => [trade.transactionKey, trade]));

  const sources = await findSourceRows(em, [...trades.keys()]);
  const storedByOrder = new Map<string, StoredTrade[]>();
  for (const trade of [...trades.values()].sort((a, b) => a.transactionKey - b.transactionKey)) {
    const id = trade.internalTransactionId;
    const sharedId = sharedIdByOwnId.get(id) ?? sharedIdByOrderId.get(trade.externalTransactionId ?? '');
    if (!sharedId) continue;
    const source = sources.get(trade.transactionKey);
    const importedAs = source ? factsOfRow(source) : rowByRepeatId.get(id)?.facts;
    const stored: StoredTrade = {
      // An id other than the order's own is made of the trade's fields, so one no row has is another trade's.
      asImported: importedAs !== undefined || id !== sharedId,
      facts: importedAs ?? factsOfTrade(trade),
      source,
      trade,
    };
    const order = storedByOrder.get(sharedId) ?? [];
    storedByOrder.set(sharedId, order);
    order.push(stored);
  }
  return storedByOrder;
}

/**
 * Matches by what they say the rows no order id settles: `numbered` ones not matched under their
 * number, into their order's matches, and `plain` ones without an order id, into their identities.
 */
async function matchByContent(em: EntityManager, context: ImportIdentityContext, { identities, isRestarted, numbered, plain, underNumbers }: {
  identities: ImportRowIdentity[];
  isRestarted: boolean;
  numbered: { matches: Map<OrderRow, FinancialTransaction>; row: OrderRow }[];
  plain: OrderRow[];
  underNumbers: StoredTrade[];
}): Promise<void> {
  const claimed = new Set(numbered.flatMap(({ matches, row }) => matches.get(row)?.transactionKey ?? []));
  const matchesOf = new Map(numbered.map(({ matches, row }) => [row, matches]));
  const left = numbered.filter(({ matches, row }) => !matches.has(row)).map(({ row }) => row);
  if (left.length > 0) {
    const byContentId = new Map<string, OrderRow[]>();
    for (const row of left) {
      const id = contentIdOf(row.normalized, context);
      byContentId.set(id, [...(byContentId.get(id) ?? []), row]);
    }
    // As a file without order ids stores them: the first under the id itself, each other with its count.
    const contentIds = [...byContentId].flatMap(([id, alike]) => alike.map((row, position) => ({ id: position === 0 ? id : repeatId('row-hash', [id, position + 1]), row })));
    const stored = new Map((await findInBatches(contentIds.map(({ id }) => id), (ids) => em.find(FinancialTransaction, { internalTransactionId: { $in: ids } }))).map((trade) => [trade.internalTransactionId, trade]));
    for (const { id, row } of contentIds) {
      const trade = stored.get(id);
      if (trade) matchesOf.get(row)!.set(row, trade);
    }
  }
  const open = [...numbered.flatMap(({ matches, row }) => (isRestarted && !matches.has(row) ? [row] : [])), ...plain];
  if (open.length === 0) return;
  for (const [row, trade] of matchStoredTrades(open, underNumbers.filter(({ trade }) => !claimed.has(trade.transactionKey)), { sameAssetOnly: true })) {
    const matches = matchesOf.get(row);
    if (matches) matches.set(row, trade);
    else identities[row.index] = { internalTransactionId: trade.internalTransactionId, repeatsEarlierRow: false, stored: true };
  }
}

/** The id a row gets without its order id. */
function contentIdOf(normalized: Record<string, unknown>, context: ImportIdentityContext): string {
  const text = (key: string) => normalized[key] as string | undefined;
  const number = (key: string) => normalized[key] as number | undefined;
  return generatePortfolioImportInternalTransactionId({
    ...context,
    assetIdentity: { assetName: text('assetName'), assetSymbol: text('assetSymbol'), isin: text('isin'), ticker: text('ticker') },
    feeAmount: number('feeAmount'),
    quantity: number('quantity'),
    settlementCurrency: text('settlementCurrencyCode'),
    totalAmount: number('totalAmount'),
    transactionDate: text('date'),
    transactionType: text('transactionType'),
    unitPrice: number('unitPrice'),
  });
}

/** A trade's facts for `areNumbersRestarted`; its name is its side and asset. */
function numberedFacts({ date, price, quantity }: TradeFacts, number: string) {
  return { amounts: [`${quantity.toFixed(8)}@${price.toFixed(8)}`], day: dayOf(date), number };
}

/**
 * The portfolio's trades from the same broker whose order id is a small number, deleted ones too, as
 * they were imported when the rows they came from are still there.
 */
async function findTradesUnderNumbers(em: EntityManager, context: ImportIdentityContext): Promise<StoredTrade[]> {
  const found = await em.find(FinancialTransaction, {
    externalTransactionId: { $re: '^.{1,20}$' },
    financialBrokerKey: context.brokerId === undefined ? null : { financialBrokerKey: context.brokerId },
    portfolioKey: { portfolioKey: context.portfolioId },
  }, { orderBy: { transactionKey: 'asc' }, populate: ['financialAssetKey.financialAssetTypeKey', 'financialTransactionTypeKey'] });
  const trades = found.filter((trade) => isSmallNumber(trade.externalTransactionId ?? ''));
  const sources = await findSourceRows(em, trades.map((trade) => trade.transactionKey));
  return trades.map((trade) => {
    const source = sources.get(trade.transactionKey);
    // Without an order in common the nearest row will not do: only the same trade is.
    return { asImported: true, facts: source ? factsOfRow(source) : factsOfTrade(trade), source, trade };
  });
}

/** The import row each trade came from, by the trade's key, until import rows are purged. */
async function findSourceRows(em: EntityManager, tradeKeys: number[]): Promise<Map<number, Record<string, unknown>>> {
  const sources = new Map<number, Record<string, unknown>>();
  const sourceRows = await findInBatches(tradeKeys, (keys) => em.find(PortfolioImportRow, { importedFinancialTransactionKey: { transactionKey: { $in: keys } }, status: PortfolioImportRowStatus.IMPORTED }, { orderBy: { portfolioImportRowKey: 'asc' } }));
  for (const { importedFinancialTransactionKey: trade, normalizedJson } of sourceRows) {
    if (trade && normalizedJson && !sources.has(trade.transactionKey)) sources.set(trade.transactionKey, normalizedJson);
  }
  return sources;
}

/** What a stored trade is now, when nothing says what it was imported as. */
function factsOfTrade(trade: FinancialTransaction): TradeFacts {
  return { date: trade.transactionDate?.toISOString() ?? '', price: trade.settlementUnitAmount, quantity: Math.abs(trade.quantity), side: trade.financialTransactionTypeKey?.name ?? '' };
}

/**
 * Pairs each stored trade of an order with the row it came from. The same day, side, quantity and
 * price make a pair, whatever the asset is called now; among several, the same time and then the
 * same asset decide. Two different times are two parts, when the trade's import row says its time. A trade whose import row is gone may have been corrected since, so it also
 * takes the nearest row of its asset, side and day that has its quantity or its price. A savings
 * certificate's trade is always priced at 1, whatever price its row had worked out from its total,
 * so it is told by its quantity, then by its asset and by what it paid. Any other trade came from a row this
 * file does not have. `sameAssetOnly` never pairs a trade with a row of another asset.
 */
function matchStoredTrades(order: OrderRow[], storedTrades: StoredTrade[], { sameAssetOnly = false } = {}): Map<OrderRow, FinancialTransaction> {
  const matches = new Map<OrderRow, FinancialTransaction>();
  if (storedTrades.length === 0) return matches;
  const alike = new Map<string, OrderRow[]>();
  const sameDayAndSide = new Map<string, OrderRow[]>();
  const add = (groups: Map<string, OrderRow[]>, key: string, row: OrderRow) => {
    const group = groups.get(key) ?? [];
    groups.set(key, group);
    group.push(row);
  };
  for (const row of order) {
    add(alike, factsKey(row.facts, dayOf(row.facts.date)), row);
    add(sameDayAndSide, `${dayOf(row.facts.date)}|${row.facts.side}`, row);
  }

  let unmatched = storedTrades;
  const pairWith = (find: (stored: StoredTrade) => OrderRow | undefined) => {
    unmatched = unmatched.filter((stored) => {
      const row = find(stored);
      if (row) matches.set(row, stored.trade);
      return !row;
    });
  };
  const sameTime = (stored: StoredTrade, row: OrderRow) => timeKey(stored.facts) === timeKey(row.facts);
  const otherTime = (stored: StoredTrade, row: OrderRow) => stored.source !== undefined && stored.facts.time !== undefined && row.facts.time !== undefined && !sameTime(stored, row);
  const mayPair = (stored: StoredTrade, row: OrderRow) => !sameAssetOnly || sameAsset(stored, row);
  const pairCertificates = (agrees: (stored: StoredTrade, row: OrderRow) => boolean) => {
    pairWith((stored) => {
      if (stored.trade.financialAssetKey?.financialAssetTypeKey?.name !== SAVINGS_CERTIFICATE_TYPE_NAME) return undefined;
      const { date, quantity, side } = stored.facts;
      return sameDayAndSide.get(`${dayOf(date)}|${side}`)?.find((row) => !matches.has(row) && !otherTime(stored, row)
        && relativeDifference(quantity, row.facts.quantity) === 0 && certificateImportAmounts(row.normalized, side).unitPrice === 1 && mayPair(stored, row) && agrees(stored, row));
    });
  };
  const samePaid = ({ trade }: StoredTrade, { facts, normalized }: OrderRow) => relativeDifference(Math.abs(trade.settlementAmount), certificateImportAmounts(normalized, facts.side).amountReceived ?? facts.quantity) === 0;
  // The certificate first: another série of the same order can have the same quantity and amount.
  pairCertificates((stored, row) => samePaid(stored, row) && sameAsset(stored, row));
  pairCertificates(sameAsset);
  pairCertificates(samePaid);
  for (const agrees of [
    (stored: StoredTrade, row: OrderRow) => sameTime(stored, row) && sameAsset(stored, row),
    sameTime,
    sameAsset,
    () => true,
  ]) {
    pairWith((stored) => alike.get(factsKey(stored.facts, dayOf(stored.facts.date)))?.find((row) => !matches.has(row) && !otherTime(stored, row) && mayPair(stored, row) && agrees(stored, row)));
  }
  pairCertificates(() => true);
  pairWith((stored) => {
    if (stored.asImported) return undefined;
    let nearest: undefined | { away: number; row: OrderRow };
    for (const row of sameDayAndSide.get(`${dayOf(stored.facts.date)}|${stored.facts.side}`) ?? []) {
      if (matches.has(row) || !sameAsset(stored, row)) continue;
      const quantityAway = relativeDifference(stored.facts.quantity, row.facts.quantity);
      const priceAway = relativeDifference(stored.facts.price, row.facts.price);
      if (quantityAway > 0 && priceAway > 0) continue;
      if (!nearest || quantityAway + priceAway < nearest.away) nearest = { away: quantityAway + priceAway, row };
    }
    return nearest?.row;
  });
  return matches;
}

function orderIdOf(normalized: Record<string, unknown>): string {
  const externalTransactionId = normalized['externalTransactionId'];
  return typeof externalTransactionId === 'string' ? externalTransactionId.trim() : '';
}

/** 0 for numbers equal to the 8 decimals a trade is stored with. */
function relativeDifference(a: number, b: number): number {
  return a.toFixed(8) === b.toFixed(8) ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
}

function repeatId(kind: 'external' | 'row-hash', identity: (number | string)[]): string {
  return `portfolio-import:${kind}:${createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32)}`;
}

/** Whether a stored trade's asset is the row's, by what its own row called it, else by the asset's symbol or name. */
function sameAsset({ source, trade }: StoredTrade, { normalized }: OrderRow): boolean {
  if (source) return source['assetSymbol'] === normalized['assetSymbol'];
  const { isin, name, symbol } = trade.financialAssetKey ?? {};
  return symbol !== undefined && (symbol === normalized['assetSymbol'] || symbol.split('.')[0] === normalized['assetSymbol'])
    || Boolean(isin) && isin === normalized['isin']
    || Boolean(name) && name === normalized['assetName'];
}

function timeKey({ date, time }: TradeFacts) { return `${date}|${time ?? ''}`; }
