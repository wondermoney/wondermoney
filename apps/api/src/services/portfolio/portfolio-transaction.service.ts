/* eslint-disable perfectionist/sort-classes */
import { randomUUID } from 'node:crypto';

import { type EntityManager, type FilterQuery, QueryOrder, TransactionPropagation, UniqueConstraintViolationException } from '@mikro-orm/core';
import { normalizePortfolioTransactionQuantity } from '@wondermoney/shared';
import { pick } from 'lodash-es';

import { DI } from '@app/app';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { CertificadoAforroSubscriptionDetail } from '@entity/CertificadoAforroSubscriptionDetail';
import { Currency } from '@entity/Currency';
import type { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import type { Enqueue } from '@service/queue/enqueue';
import { BadRequestError, ConflictError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import { convertMoney } from '@utils/money';

import assetPriceService from './asset-price.service.js';
import { CERTIFICADO_AFORRO_SERIES_CONSTANTS } from './certificado-aforro-calculation.service.js';
import { SAVINGS_CERTIFICATE_TYPE_NAME } from './certificado-aforro-holdings.service.js';
import { resolveOrCreateFinancialAsset } from './financial-asset.service.js';
import historicalAssetPriceBackfillClient, { type HistoricalAssetPriceBackfillItem, toYmd } from './historical-asset-price-backfill-client.js';
import { BEFORE_MIN_PORTFOLIO_DAY_MESSAGE, isOnOrAfterMinPortfolioDay } from './portfolio-date-bounds.js';
import { type HoldingTransactionTimelineItem, replayHoldingTimeline, type StockSplitTimelineItem } from './portfolio-holdings.utils.js';
import portfolioSnapshotService from './portfolio-snapshot.service.js';
import { applyUserCurrencyConversion, resolveUserCurrencyConversion } from './portfolio-transaction-conversion.js';
import { portfolioWriteScope } from './portfolio-write-scope.js';
import { syncStockSplitsForAsset } from './stock-split-sync.service.js';

interface CreateTransactionParams {
  assetSymbol: string;
  brokerId?: number;
  externalTransactionId?: string;
  feeAmount?: number;
  feeCurrencyId?: number;
  financialAsset?: FinancialAsset;
  financialTransactionTypeId: number;
  internalTransactionId?: string;
  notes?: string;
  originalCurrencyId?: number;
  originalUnitPrice?: number;
  portfolioId: number;
  quantity: number;
  settlementCurrencyId: number;
  skipMaintenance?: boolean;
  /**
   * The caller fetched the asset's stock splits already. Import finalize sets it: it fetches them
   * for every asset before its transaction opens, so no market-data request runs inside it.
   */
  skipStockSplitSync?: boolean;
  taxExempt?: boolean;
  tenantId?: number;
  transactionDate: Date;
  unitPrice: number;
}

interface QuantityValidationTransaction {
  financialTransactionTypeKey?: Pick<FinancialTransactionType, 'financialTransactionTypeKey'>;
  quantity: number;
  transactionDate?: Date;
  transactionKey?: number;
}

interface SyntheticSplitRow {
  denominator?: number;
  editable: false;
  financialAssetKey: { esgScore?: number; financialAssetKey: number; logoUrl?: string; name?: string; symbol?: string };
  id: string;
  itemType: 'STOCK_SPLIT';
  numerator?: number;
  portfolioKey: { name?: string; portfolioKey: number };
  splitRatio?: number;
  transactionDate: Date;
}

interface UpdateTransactionParams {
  brokerId?: null | number;
  feeAmount?: null | number;
  feeCurrencyId?: null | number;
  financialTransactionTypeId?: number;
  notes?: null | string;
  originalCurrencyId?: null | number;
  originalUnitPrice?: null | number;
  quantity?: number;
  settlementCurrencyId?: number;
  transactionDate?: Date;
  unitPrice?: number;
}

/**
 * Manual entries have no broker-supplied external id, so they cannot reuse
 * @wondermoney/shared's generateInternalFinancialTransactionId (a content-derived
 * key meant for import re-run de-duplication) without one — omitting the argument
 * silently interpolated the literal string "undefined", and the resulting key
 * carried no tenant/portfolio component against a DB-global unique constraint, so
 * two different tenants entering the same symbol/amount/timestamp collided with a
 * raw 500. A random id sidesteps both: manual entries have no import to
 * re-run, so there is nothing for a content-derived key to protect here.
 */
function generateManualPortfolioTransactionId(): string {
  return `manual:${randomUUID()}`;
}

const SELL_QUANTITY_EXCEEDS_HOLDINGS_MESSAGE = 'Sell quantity exceeds available holdings for this portfolio';

export const TRANSACTION_TYPE_CHANGE_MESSAGE =
  'A transaction can only change between buy and sell. To turn a trade into a dividend or back, delete it and record a new transaction.';

const TRADE_TYPE_NAMES: ReadonlySet<string | undefined> = new Set(['BUY', 'SELL']);

/**
 * An edit may switch a trade between BUY and SELL (the quantity's sign follows the type), but
 * never a trade into a DIVIDEND or any other type, or back: quantity and unit price mean
 * different things on each, so the row would be silently wrong. A row with no type yet may
 * take any.
 */
function isAllowedTransactionTypeChange(from: FinancialTransactionType | undefined, to: FinancialTransactionType): boolean {
  if (!from || from.financialTransactionTypeKey === to.financialTransactionTypeKey) return true;
  return TRADE_TYPE_NAMES.has(from.name) && TRADE_TYPE_NAMES.has(to.name);
}

/** A trade starts no earlier than the first day a portfolio can hold anything on (`portfolio-date-bounds.ts`). */
function assertPortfolioTradeDate(transactionDate: Date): void {
  if (!isOnOrAfterMinPortfolioDay(transactionDate)) throw new BadRequestError(BEFORE_MIN_PORTFOLIO_DAY_MESSAGE);
}

/**
 * Turns a missing enqueue seam into a loud, up-front failure. Callers that enable
 * maintenance must supply the transport before anything is persisted; discovering the
 * missing dependency after commit would strand a saved transaction behind a retry that
 * then hits the unique constraint instead of the real problem.
 */
function requireMaintenanceEnqueue(enqueue: Enqueue | undefined): Enqueue {
  if (!enqueue) {
    throw new Error('Enqueue capability is required for portfolio transaction maintenance');
  }
  return enqueue;
}

/** A page of `listPortfolioTransactions`; see there. */
export interface PortfolioTransactionListRequest {
  /** Opaque keyset cursor from the previous page's `nextCursor`; absent for the first page. */
  cursor?: string;
  fromDate?: Date;
  /** The most real rows on the page; stock splits come on top. */
  limit: number;
  /** One portfolio's list; absent for every portfolio the household has. */
  portfolioId?: number;
  /** Only these assets' rows (by symbol); absent or empty for every asset. */
  tickers?: readonly string[];
  toDate?: Date;
}

export interface PortfolioTransactionPage {
  nextCursor: null | string;
  /** Real rows plus stock splits across every page; null after the first. */
  total: null | number;
  transactions: (ReturnType<PortfolioTransactionService['toTransactionListRow']> | SyntheticSplitRow)[];
}

/** `<epochMs>_<transactionKey>` of the last row on a page (before 1970 the time is negative). Opaque to clients. */
function encodePortfolioTransactionCursor(transaction: FinancialTransaction): null | string {
  const date = transaction.transactionDate;
  return date ? `${date.getTime()}_${transaction.transactionKey}` : null;
}

function parsePortfolioTransactionCursor(cursor: string | undefined): null | { key: number; time: number } {
  const [rawTime, rawKey] = cursor?.split('_') ?? [];
  const time = Number(rawTime);
  const key = Number(rawKey);
  return cursor && Number.isSafeInteger(time) && Number.isSafeInteger(key) ? { key, time } : null;
}

/** The time a cursor names: the upper end of the page it asks for. */
function cursorTime(cursor: string | undefined): Date | undefined {
  const parsed = parsePortfolioTransactionCursor(cursor);
  return parsed ? new Date(parsed.time) : undefined;
}

/**
 * The keyset predicate for `(transactionDate DESC, transactionKey DESC)`: strictly older, or the
 * same instant with a smaller key. An absent or malformed cursor yields none: the first page.
 */
function decodePortfolioTransactionCursor(cursor: string | undefined): FilterQuery<FinancialTransaction> | null {
  const parsed = parsePortfolioTransactionCursor(cursor);
  if (!parsed) return null;
  const at = new Date(parsed.time);
  return { $or: [{ transactionDate: { $lt: at } }, { transactionDate: at, transactionKey: { $lt: parsed.key } }] };
}

/** A page spans `[its last row's date, the cursor's date)`; the first page has no upper end and the last no lower one. */
function isWithinPage(date: Date, before: Date | undefined, from: Date | undefined): boolean {
  return (!before || date < before) && (!from || date >= from);
}

function sameCalendarDate(left: Date, right: Date): boolean {
  return left.toISOString().slice(0, 10) === right.toISOString().slice(0, 10);
}

/**
 * Service for managing portfolio transactions
 */
class PortfolioTransactionService {
  /**
   * Serialise sell checks and trade edits on one portfolio until `entityManager`'s transaction
   * ends, so two of them cannot both pass the oversell check on the same holding.
   */
  private async lockPortfolioTrades(entityManager: EntityManager, portfolioId: number): Promise<void> {
    await entityManager.getConnection().execute(
      'SELECT pg_advisory_xact_lock(?, ?)',
      [ADVISORY_LOCK_NAMESPACE.PORTFOLIO_TRADES, portfolioId],
      'run',
      entityManager.getTransactionContext(),
    );
  }

  private async refreshSnapshotsFromDate(portfolioId: number, affectedDate?: Date): Promise<void> {
    await portfolioSnapshotService.backfillSnapshotsForPortfolio(portfolioId, affectedDate);
  }

  private async loadSyntheticSplitRows(params: {
    appuser: Appuser;
    fromDate?: Date;
    portfolioId?: number;
    tickers?: readonly string[];
    toDate?: Date;
  }): Promise<
    SyntheticSplitRow[]
  > {
    const { fromDate, portfolioId, tickers, toDate } = params;
    const txFilter: Record<string, unknown> = {
      deletedAt: undefined,
      financialTransactionTypeKey: { financialTransactionTypeKey: { $in: [FINANCIAL_TRANSACTION_TYPES.BUY, FINANCIAL_TRANSACTION_TYPES.SELL] } },
      portfolioKey: { deletedAt: null, ...(portfolioId ? { portfolioKey: portfolioId } : {}) },
    };
    if (tickers?.length) txFilter['financialAssetKey'] = { symbol: { $in: tickers } };

    const ownershipHistory = await DI.em.find(FinancialTransaction, txFilter, {
      orderBy: { transactionDate: QueryOrder.ASC },
      populate: ['financialAssetKey', 'financialTransactionTypeKey', 'portfolioKey'],
    });

    const relevantAssetKeys = [...new Set(ownershipHistory.map((transaction) => transaction.financialAssetKey?.financialAssetKey).filter((key): key is number => key != null))];
    if (!relevantAssetKeys.length) return [];

    const splitFilter: Record<string, unknown> = { adjustmentType: 'SPLIT', deletedAt: undefined, financialAssetKey: { financialAssetKey: { $in: relevantAssetKeys } } };
    if (tickers?.length) splitFilter['financialAssetKey'] = { financialAssetKey: { $in: relevantAssetKeys }, symbol: { $in: tickers } };
    if (fromDate && toDate) splitFilter['date'] = { $gte: fromDate, $lte: toDate };
    else if (fromDate) splitFilter['date'] = { $gte: fromDate };
    else if (toDate) splitFilter['date'] = { $lte: toDate };

    const displaySplits = await DI.em.find(FinancialAssetStockAdjustment, splitFilter, { populate: ['financialAssetKey'] });
    if (!displaySplits.length) return [];

    const latestDisplaySplitDate = displaySplits.reduce(
      (max, split) => (split.date > max ? split.date : max),
      displaySplits[0]?.date ?? new Date(0),
    );

    const replayOwnershipHistory = ownershipHistory.filter((transaction) => transaction.transactionDate && transaction.transactionDate <= latestDisplaySplitDate);
    const relevantPortfolioKeys = portfolioId
      ? [portfolioId]
      : [...new Set(replayOwnershipHistory.map((transaction) => transaction.portfolioKey?.portfolioKey).filter((key): key is number => key != null))];
    const replaySplitFilter: Record<string, unknown> = {
      adjustmentType: 'SPLIT',
      date: { $lte: latestDisplaySplitDate },
      deletedAt: undefined,
      financialAssetKey: { financialAssetKey: { $in: [...new Set(displaySplits.map((split) => split.financialAssetKey.financialAssetKey))] } },
    };
    const replaySplits = await DI.em.find(FinancialAssetStockAdjustment, replaySplitFilter, { populate: ['financialAssetKey'] });
    const rows: SyntheticSplitRow[] = [];

    const historyByPortfolioAsset = new Map<string, FinancialTransaction[]>();
    for (const transaction of replayOwnershipHistory) {
      const portfolio = transaction.portfolioKey?.portfolioKey;
      const asset = transaction.financialAssetKey?.financialAssetKey;
      if (portfolio == null || asset == null || !transaction.transactionDate) continue;
      const key = `${portfolio}:${asset}`;
      const current = historyByPortfolioAsset.get(key) ?? [];
      current.push(transaction);
      historyByPortfolioAsset.set(key, current);
    }
    for (const history of historyByPortfolioAsset.values()) {
      history.sort((a, b) => (a.transactionDate?.getTime() ?? 0) - (b.transactionDate?.getTime() ?? 0));
    }

    const replaySplitsByAsset = new Map<number, FinancialAssetStockAdjustment[]>();
    for (const split of replaySplits) {
      const assetKey = split.financialAssetKey.financialAssetKey;
      const current = replaySplitsByAsset.get(assetKey) ?? [];
      current.push(split);
      replaySplitsByAsset.set(assetKey, current);
    }
    for (const splits of replaySplitsByAsset.values()) {
      splits.sort((a, b) => a.date.getTime() - b.date.getTime());
    }

    for (const split of displaySplits) {
      const assetKey = split.financialAssetKey.financialAssetKey;
      for (const currentPortfolioKey of relevantPortfolioKeys) {
        const baseHistory = historyByPortfolioAsset.get(`${currentPortfolioKey}:${assetKey}`) ?? [];
        const history = this.getHistoryBeforeSplit(baseHistory, split.date);
        const priorSplits = this.getPriorSplitTimelineItems(replaySplitsByAsset.get(assetKey) ?? [], split.date, assetKey);
        const timeline = [
          ...history.map((transaction) => this.toHoldingTimelineTransaction(transaction, currentPortfolioKey, split.financialAssetKey)),
          ...priorSplits,
        ];
        const replayResult = replayHoldingTimeline(timeline);
        if (!replayResult.openBatches.some((batch) => batch.portfolio_key === currentPortfolioKey && batch.financial_asset_key === assetKey)) continue;
        const portfolioName = history[0]?.portfolioKey?.name ?? baseHistory[0]?.portfolioKey?.name;
        rows.push({
          denominator: split.denominator,
          editable: false,
          financialAssetKey: {
            esgScore: split.financialAssetKey.esgScore,
            financialAssetKey: assetKey,
            logoUrl: split.financialAssetKey.logoUrl,
            name: split.financialAssetKey.name,
            symbol: split.financialAssetKey.symbol,
          },
          id: `stock-split:${split.financialAssetStockAdjustmentKey}:${currentPortfolioKey}:${assetKey}`,
          itemType: 'STOCK_SPLIT',
          numerator: split.numerator,
          portfolioKey: { name: portfolioName, portfolioKey: currentPortfolioKey },
          splitRatio: split.splitRatio,
          transactionDate: split.date,
        });
      }
    }

    return rows;
  }

  private getHistoryBeforeSplit(history: FinancialTransaction[], splitDate: Date): FinancialTransaction[] {
    const rows: FinancialTransaction[] = [];
    for (const transaction of history) {
      if (!transaction.transactionDate) continue;
      if (transaction.transactionDate >= splitDate || sameCalendarDate(transaction.transactionDate, splitDate)) break;
      rows.push(transaction);
    }
    return rows;
  }

  private getPriorSplitTimelineItems(
    splits: FinancialAssetStockAdjustment[],
    splitDate: Date,
    assetKey: number,
  ): StockSplitTimelineItem[] {
    const rows: StockSplitTimelineItem[] = [];
    for (const candidate of splits) {
      if (candidate.date >= splitDate || sameCalendarDate(candidate.date, splitDate)) break;
      rows.push(this.toStockSplitTimelineItem(candidate, assetKey));
    }
    return rows;
  }

  private toHoldingTimelineTransaction(
    transaction: QuantityValidationTransaction,
    portfolioId: number,
    financialAsset: FinancialAsset,
  ): HoldingTransactionTimelineItem {
    return {
      financial_asset_currency_code: undefined,
      financial_asset_esg_score: undefined,
      financial_asset_key: financialAsset.financialAssetKey,
      financial_asset_logo_url: financialAsset.logoUrl,
      financial_asset_name: financialAsset.name ?? 'UNKNOWN',
      financial_asset_symbol: financialAsset.symbol,
      financial_asset_type_name: financialAsset.financialAssetTypeKey?.name ?? 'UNKNOWN',
      financial_transaction_type_key: transaction.financialTransactionTypeKey?.financialTransactionTypeKey ?? 0,
      itemType: 'TRANSACTION',
      portfolio_key: portfolioId,
      quantity: transaction.quantity,
      transaction_date: transaction.transactionDate ?? new Date(0),
      transaction_key: transaction.transactionKey ?? Number.MAX_SAFE_INTEGER,
      unit_appuser_amount: 0,
      unit_settlement_amount: 0,
    };
  }

  private sortTransactionTimeline<T extends { transactionDate?: Date }>(rows: T[]): T[] {
    return [...rows].sort((a, b) => {
      const dateDiff = (b.transactionDate?.getTime() ?? 0) - (a.transactionDate?.getTime() ?? 0);
      if (dateDiff !== 0) return dateDiff;
      const aType = 'itemType' in a ? (a as { itemType?: string }).itemType : 'TRANSACTION';
      const bType = 'itemType' in b ? (b as { itemType?: string }).itemType : 'TRANSACTION';
      if (aType !== bType) return aType === 'STOCK_SPLIT' ? -1 : 1;
      const aKey = 'transactionKey' in a ? (a as { transactionKey?: number }).transactionKey ?? 0 : 0;
      const bKey = 'transactionKey' in b ? (b as { transactionKey?: number }).transactionKey ?? 0 : 0;
      if (aKey !== bKey) return bKey - aKey;
      const aId = 'id' in a ? (a as { id?: string }).id ?? '' : '';
      const bId = 'id' in b ? (b as { id?: string }).id ?? '' : '';
      return aId.localeCompare(bId);
    });
  }

  toTransactionListRow(transaction: FinancialTransaction) {
    return pick(transaction, [
      'transactionKey',
      'transactionDate',
      'quantity',
      'financialTransactionTypeKey.financialTransactionTypeKey',
      'financialTransactionTypeKey.name',
      'financialBrokerKey.financialBrokerKey',
      'financialBrokerKey.name',
      'originalUnitAmount',
      'originalAmount',
      'originalCurrencyKey.currencyKey',
      'originalCurrencyKey.code',
      'settlementUnitAmount',
      'settlementAmount',
      'settlementCurrencyKey.currencyKey',
      'settlementCurrencyKey.code',
      'settlementExchangeRate',
      'appuserUnitAmount',
      'appuserSettlementAmount',
      'appuserCurrencyExchangeRate',
      'notes',
      'financialAssetKey.name',
      'financialAssetKey.symbol',
      'financialAssetKey.financialAssetKey',
      'financialAssetKey.logoUrl',
      'financialAssetKey.esgScore',
      'financialAssetExchangeKey.',
      'portfolioKey.portfolioKey',
      'portfolioKey.name',
      'feeAmount',
      'feeCurrencyKey.currencyKey',
      'feeCurrencyKey.code',
    ]);
  }

  private toStockSplitTimelineItem(
    split: Pick<FinancialAssetStockAdjustment, 'date' | 'denominator' | 'financialAssetKey' | 'numerator' | 'splitRatio'>,
    financialAssetKey: number,
  ): StockSplitTimelineItem {
    return {
      date: split.date,
      denominator: split.denominator ?? Number.NaN,
      financial_asset_key: financialAssetKey,
      itemType: 'SPLIT',
      numerator: split.numerator ?? Number.NaN,
      split_ratio: split.splitRatio,
    };
  }

  private async triggerHistoricalAssetPriceBackfill(
    portfolioId: number,
    item: HistoricalAssetPriceBackfillItem,
    enqueue: Enqueue,
  ): Promise<void> {
    await historicalAssetPriceBackfillClient.trigger({ items: [item], portfolioId }, { enqueue });
  }

  private async validateTransactionTimelineDoesNotOversell(
    entityManager: EntityManager,
    portfolioId: number,
    financialAsset: FinancialAsset,
    proposedTransaction?: QuantityValidationTransaction,
    excludedTransactionKey?: number,
  ): Promise<void> {
    // The method does not change which quantities are available, but it is the same replay the
    // holdings and gains use, so pass the portfolio's method rather than assuming FIFO.
    const portfolio = await entityManager.findOne(Portfolio, { portfolioKey: portfolioId }, { fields: ['costBasisMethod'] });
    const costBasisMethod = portfolio?.costBasisMethod ?? PortfolioCostBasisMethod.FIFO;
    // Every member's rows in the portfolio: the caller has already authorised the portfolio,
    // and a household portfolio's holdings are the sum of what both members recorded.
    const existingTransactions = await entityManager.find(
      FinancialTransaction,
      {
        deletedAt: undefined,
        financialAssetKey: financialAsset,
        portfolioKey: { portfolioKey: portfolioId },
      },
      { populate: ['financialTransactionTypeKey'] },
    );

    const stockSplits = await entityManager.find(FinancialAssetStockAdjustment, {
      adjustmentType: 'SPLIT',
      deletedAt: undefined,
      financialAssetKey: financialAsset,
    });

    const timeline = existingTransactions
      .filter((transaction) => transaction.transactionKey !== excludedTransactionKey)
      .map((transaction) =>
        transaction.transactionKey === proposedTransaction?.transactionKey ? proposedTransaction : transaction,
      );

    if (proposedTransaction && !timeline.some((transaction) => transaction.transactionKey === proposedTransaction.transactionKey)) {
      timeline.push(proposedTransaction);
    }

    const replayResult = replayHoldingTimeline([
      ...timeline.map((transaction) => this.toHoldingTimelineTransaction(transaction, portfolioId, financialAsset)),
      ...stockSplits.map((split) => this.toStockSplitTimelineItem(split, financialAsset.financialAssetKey)),
    ], costBasisMethod);

    if (replayResult.oversoldByPortfolioAsset.has(`${portfolioId}:${financialAsset.financialAssetKey}`)) {
      throw new BadRequestError(SELL_QUANTITY_EXCEEDS_HOLDINGS_MESSAGE);
    }
  }

  /**
   * One page of a portfolio's transactions, or of every portfolio's in the household, newest
   * first: `GET /v1/portfolio/transactions` and `GET /v1/portfolio/:portfolioId/transactions`.
   *
   * Real rows are ordered `(transactionDate DESC, transactionKey DESC)` and paged with a keyset
   * cursor on that pair, as the account transaction list is (`transaction-list.service.ts`), so a
   * trade added or removed between pages cannot skip or repeat another. `limit` bounds the real
   * rows; a stock split (a synthetic, read-only row) goes on the page whose date span holds it:
   * `[its last row's date, the cursor's date)`, unbounded at the start and the end of the list.
   *
   * `total` (real rows plus splits) is counted on the first page only; later pages answer null and
   * `nextCursor` says whether there is another. Rows are read through the request's tenant filter,
   * so another household's portfolio answers an empty list.
   */
  async listPortfolioTransactions(appuser: Appuser, request: PortfolioTransactionListRequest): Promise<PortfolioTransactionPage> {
    const { cursor, fromDate, limit, portfolioId, tickers, toDate } = request;
    const tickerList = tickers?.length ? tickers : undefined;
    const where: FilterQuery<FinancialTransaction> = {
      deletedAt: undefined,
      portfolioKey: { deletedAt: null, ...(portfolioId ? { portfolioKey: portfolioId } : {}) },
      ...(tickerList && { financialAssetKey: { symbol: { $in: tickerList } } }),
      ...(fromDate && !toDate && { transactionDate: { $gte: fromDate } }),
      ...(toDate && !fromDate && { transactionDate: { $lte: toDate } }),
      ...(fromDate && toDate && { transactionDate: { $gte: fromDate, $lte: toDate } }),
    };
    const keyset = decodePortfolioTransactionCursor(cursor);
    const transactions = await DI.em.find(FinancialTransaction, keyset ? { $and: [where, keyset] } : where, {
      limit,
      orderBy: { transactionDate: QueryOrder.DESC, transactionKey: QueryOrder.DESC },
      populate: [
        'settlementCurrencyKey',
        'originalCurrencyKey',
        'portfolioKey',
        'financialAssetKey',
        'financialBrokerKey',
        'financialTransactionTypeKey',
        'feeCurrencyKey',
      ],
    });

    const lastRow = transactions.at(-1);
    // Null when this page ends the list, so a client stops without another request.
    const nextCursor = lastRow && transactions.length >= limit ? encodePortfolioTransactionCursor(lastRow) : null;
    const splitRows = await this.loadSyntheticSplitRows({ appuser, fromDate, portfolioId, tickers: tickerList, toDate });
    const pageSplitRows = splitRows.filter((row) => isWithinPage(row.transactionDate, cursorTime(cursor), nextCursor ? lastRow?.transactionDate : undefined));
    const timeline = this.sortTransactionTimeline([...transactions.map((transaction) => this.toTransactionListRow(transaction)), ...pageSplitRows]);
    const total = cursor ? null : (await DI.em.count(FinancialTransaction, where)) + splitRows.length;
    return { nextCursor, total, transactions: timeline };
  }

  /**
   * Fetches an asset's stock splits from the market-data provider before a trade on it is
   * recorded. Best effort: a failed fetch is logged and the trade is recorded without it.
   * Certificados de Aforro never have stock splits, so the (real, rate-limited) request is
   * skipped for them. The caller populates `financialAssetTypeKey`.
   */
  async syncStockSplitsForTradeAsset(financialAsset: FinancialAsset): Promise<void> {
    if (financialAsset.financialAssetTypeKey?.name === SAVINGS_CERTIFICATE_TYPE_NAME) return;
    try {
      await syncStockSplitsForAsset(financialAsset);
    } catch (err) {
      logger.warn({ err, symbol: financialAsset.symbol }, 'Failed to sync stock splits for transaction asset');
    }
  }

  /**
   * Create a new portfolio transaction, and return it once it is committed (with its type).
   */
  async createPortfolioTransaction(
    appuser: Appuser,
    params: CreateTransactionParams,
    entityManager?: EntityManager,
    deps?: { enqueue: Enqueue },
  ): Promise<FinancialTransaction> {
    // Maintenance transport is resolved before anything is persisted: when maintenance is
    // enabled the deps are mandatory, and `skipMaintenance` paths (import finalize) are
    // exempt without inventing a transport. The discriminated result keeps `enqueue`
    // non-optional inside the maintenance branch below with no post-commit detection.
    const maintenance = params.skipMaintenance === true
      ? { skip: true as const }
      : { enqueue: requireMaintenanceEnqueue(deps?.enqueue), skip: false as const };
    const em = entityManager ?? DI.em;
    const {
      assetSymbol,
      brokerId,
      feeAmount,
      feeCurrencyId,
      financialAsset: providedFinancialAsset,
      financialTransactionTypeId,
      notes,
      originalCurrencyId,
      originalUnitPrice,
      portfolioId,
      quantity,
      settlementCurrencyId,
      tenantId,
      transactionDate,
      unitPrice,
    } = params;
    // The request validator refuses it too; this covers the callers that skip it (CSV import).
    assertPortfolioTradeDate(transactionDate);

    // Validate and fetch app user tenant. With a tenant, the writer must still be an active
    // member of it (a partner who left keeps no write access, even from a queued import).
    const appUserTenantCriteria: Record<string, unknown> = { appuserKey: appuser, deletedAt: undefined };
    if (tenantId !== undefined) {
      appUserTenantCriteria['tenantKey'] = tenantId;
      appUserTenantCriteria['recordActive'] = true;
    }
    const appUserTenant = await em.findOne(AppuserTenant, appUserTenantCriteria);
    if (!appUserTenant) {
      throw new NotFoundError('App user tenant not found');
    }

    // Validate and fetch portfolio: any of the household's with a tenant, else the writer's own.
    const portfolio = await em.findOne(Portfolio, {
      closedAt: undefined,
      deletedAt: undefined,
      portfolioKey: portfolioId,
      ...portfolioWriteScope(appuser, tenantId),
    }, { populate: ['portfolioOwnerAppuserKey.currencyKey'] });
    if (!portfolio) {
      throw new NotFoundError('Portfolio not found');
    }
    // A portfolio's transactions belong to its owner, whoever in the household records them:
    // its converted amounts and snapshots are kept in the owner's currency, and the
    // owner-scoped worker reads (snapshots, price refresh) must see every row.
    const portfolioOwner = portfolio.portfolioOwnerAppuserKey;

    // Resolve financial asset — creates it on demand from EODHD if not yet in DB
    const financialAsset = providedFinancialAsset ?? await resolveOrCreateFinancialAsset(assetSymbol, { skipStockSplitSync: true, ...(entityManager ? { em } : {}) });
    // financialAssetTypeKey isn't guaranteed populated here: resolveOrCreateFinancialAsset's
    // final lookup is a plain `em.findOne` with no `populate` option, and a caller-provided
    // `financialAsset` (e.g. CSV import) carries no such guarantee either. MikroORM leaves an
    // unpopulated to-one relation's non-PK properties `undefined` rather than throwing, so
    // skipping this would silently make every Savings Certificate look like "not a Savings
    // Certificate" below. Populate explicitly (a no-op if already loaded) before branching on it.
    await em.populate(financialAsset, ['financialAssetTypeKey']);
    const isSavingsCertificate = financialAsset.financialAssetTypeKey?.name === SAVINGS_CERTIFICATE_TYPE_NAME;

    // A Certificado de Aforro subscription is stored as `quantity` = principal in euros at a fixed
    // `unitPrice` of 1 (1 unit = €1 nominal, IGCP's own convention — design doc decision 5). The
    // entire accrual engine reads the lot's principal straight off `remaining_batch` (a *quantity*),
    // so a transaction like `{quantity: 1, unitPrice: 5000}` would be valued as a €1 subscription
    // while the FIFO/settlement pipeline books €5,000 — silently wrong in opposite directions.
    // Reject the bad input at the boundary rather than deriving principal as quantity × unitPrice
    // downstream: `settlementAmount` is already currency-converted elsewhere in the pipeline, so
    // reusing it as the principal would double-convert against `conversionRate` in
    // `enrichSavingsCertificateHoldings`.
    if (isSavingsCertificate && unitPrice !== 1) {
      throw new BadRequestError(
        'Savings Certificate transactions must have unitPrice = 1 (quantity is the subscribed principal in euros)',
      );
    }

    if (params.skipStockSplitSync !== true) {
      await this.syncStockSplitsForTradeAsset(financialAsset);
    }

    // Validate and fetch transaction type
    const financialTransactionType = await em.findOne(FinancialTransactionType, {
      financialTransactionTypeKey: financialTransactionTypeId,
    });
    if (!financialTransactionType) {
      throw new NotFoundError('Financial transaction type not found');
    }

    // Validate and fetch broker if provided
    let financialBroker: FinancialBroker | null = null;
    if (brokerId) {
      financialBroker = await em.findOne(FinancialBroker, {
        financialBrokerKey: brokerId,
      });
      if (!financialBroker) {
        throw new NotFoundError('Financial broker not found');
      }
    }

    // Validate and fetch settlement currency
    const settlementCurrency = await em.findOne(Currency, { currencyKey: settlementCurrencyId });
    if (!settlementCurrency) {
      throw new NotFoundError('Currency not found');
    }

    // Create transaction
    const financialTransaction = new FinancialTransaction();
    financialTransaction.appuserKey = portfolioOwner;
    financialTransaction.tenantKey = appUserTenant.tenantKey;
    financialTransaction.portfolioKey = portfolio;
    financialTransaction.financialAssetKey = financialAsset;
    financialTransaction.financialTransactionTypeKey = financialTransactionType;
    if (financialBroker) {
      financialTransaction.financialBrokerKey = financialBroker;
    }
    financialTransaction.transactionDate = transactionDate;
    const normalizedQuantity = normalizePortfolioTransactionQuantity(financialTransactionType.name, quantity);
    financialTransaction.quantity = normalizedQuantity;
    financialTransaction.settlementUnitAmount = unitPrice;
    const settlementAmount = convertMoney(unitPrice, normalizedQuantity);
    financialTransaction.settlementAmount = settlementAmount;
    financialTransaction.settlementCurrencyKey = settlementCurrency;
    financialTransaction.notes = notes;
    financialTransaction.internalTransactionId = params.internalTransactionId ?? generateManualPortfolioTransactionId();
    if (params.externalTransactionId) financialTransaction.externalTransactionId = params.externalTransactionId;

    // Handle original currency and exchange rate
    if (originalUnitPrice && originalCurrencyId) {
      const originalCurrency = await em.findOne(Currency, { currencyKey: originalCurrencyId });
      if (!originalCurrency) {
        throw new NotFoundError('Original currency not found');
      }
      financialTransaction.originalCurrencyKey = originalCurrency;
      financialTransaction.originalUnitAmount = originalUnitPrice;
      financialTransaction.originalAmount = convertMoney(originalUnitPrice, normalizedQuantity);
      financialTransaction.settlementExchangeRate = unitPrice / originalUnitPrice;
    }

    // Handle fee currency. A fee sent without a currency is in the settlement currency (the
    // importer's rule too): gains need a currency for every non-zero fee.
    if (feeAmount) {
      const feeCurrency = feeCurrencyId ? await em.findOne(Currency, { currencyKey: feeCurrencyId }) : settlementCurrency;
      if (!feeCurrency) {
        throw new NotFoundError('Fee currency not found');
      }
      financialTransaction.feeCurrencyKey = feeCurrency;
      financialTransaction.feeAmount = feeAmount;
    }

    // Convert to the user's currency at the latest rate on or before the trade date.
    applyUserCurrencyConversion(financialTransaction, await resolveUserCurrencyConversion(em, financialTransaction, portfolioOwner.currencyKey));

    try {
      await em.transactional(async (txEm) => {
        if (financialTransactionType.financialTransactionTypeKey === FINANCIAL_TRANSACTION_TYPES.SELL) {
          await this.lockPortfolioTrades(txEm, portfolioId);
          await this.validateTransactionTimelineDoesNotOversell(txEm, portfolioId, financialAsset, {
            financialTransactionTypeKey: financialTransactionType,
            quantity: normalizedQuantity,
            transactionDate,
          });
        }
        txEm.persist(financialTransaction);
        // taxExempt only means anything for accrual-mode series (C/D/E/F): the detail row feeds
        // the accrual engine's tax-exempt-withholding branch. Séries A/B are
        // static-valuation and have no tax-exempt/accrual concept, so — same as every non-Savings-
        // Certificate asset type — taxExempt is silently ignored for them: no error, no detail row,
        // since it's an optional field and a client sending `false` (its default) must not error.
        if (isSavingsCertificate && CERTIFICADO_AFORRO_SERIES_CONSTANTS[assetSymbol]?.valuationMode === 'accrual') {
          const certificadoAforroSubscriptionDetail = new CertificadoAforroSubscriptionDetail();
          certificadoAforroSubscriptionDetail.transactionKey = financialTransaction;
          certificadoAforroSubscriptionDetail.taxExempt = params.taxExempt ?? false;
          txEm.persist(certificadoAforroSubscriptionDetail);
        }
        await txEm.flush();
      }, { propagation: TransactionPropagation.NESTED });
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError('A transaction with this identity already exists');
      }
      throw error;
    }

    if (!maintenance.skip) {
      // Best-effort: the transaction above already committed. A failure here (asset-price
      // provider hiccup, backfill timeout) must not turn a persisted transaction into a
      // response the caller reads as failure and retries — retrying then hits the unique
      // constraint on a transaction that was never actually missing.
      try {
        // Ensure recent asset price is available. A member adding a trade is asking about this
        // asset now: a symbol no provider knew is asked for again rather than left to the back-off.
        await assetPriceService.ensureRecentAssetPrice(financialAsset, undefined, { userAction: true });

        if (financialTransactionType.name === 'BUY') {
          // v1 keeps this bounded by the client timeout; we await so failures are visible in logs
          // without letting the transaction path grow unbounded.
          await this.triggerHistoricalAssetPriceBackfill(portfolioId, {
            financialAssetId: financialAsset.financialAssetKey,
            symbol: financialAsset.symbol,
            transactionDate: toYmd(transactionDate),
          }, maintenance.enqueue);
        }

        // Update portfolio snapshots from the affected transaction date
        await this.refreshSnapshotsFromDate(portfolioId, transactionDate);
      } catch (err) {
        logger.warn(
          { err, portfolioId, transactionKey: financialTransaction.transactionKey },
          'Post-commit portfolio transaction maintenance failed; the transaction itself was saved',
        );
      }
    }
    return financialTransaction;
  }

  /**
   * Apply an edit to a trade read inside the caller's transaction, resolving every reference
   * through that transaction's `entityManager`. Throws before changing anything on a type change
   * the trade does not allow.
   */
  private async applyTransactionUpdate(
    entityManager: EntityManager,
    appuser: Appuser,
    transaction: FinancialTransaction,
    params: UpdateTransactionParams,
  ): Promise<void> {
    // Resolve and check the new type before touching the row, so a rejected edit changes nothing.
    let transactionType: FinancialTransactionType | undefined;
    if (params.financialTransactionTypeId !== undefined) {
      transactionType = (await entityManager.findOne(FinancialTransactionType, {
        financialTransactionTypeKey: params.financialTransactionTypeId,
      })) ?? undefined;
      if (!transactionType) {
        throw new NotFoundError('Financial transaction type not found');
      }
      if (!isAllowedTransactionTypeChange(transaction.financialTransactionTypeKey, transactionType)) {
        throw new BadRequestError(TRANSACTION_TYPE_CHANGE_MESSAGE);
      }
    }

    // Update fields if provided
    if (params.transactionDate !== undefined) {
      transaction.transactionDate = params.transactionDate;
    }

    if (transactionType) {
      transaction.financialTransactionTypeKey = transactionType;
    }

    if (params.brokerId !== undefined) {
      if (params.brokerId === null) {
        transaction.financialBrokerKey = undefined;
      } else {
        const broker = await entityManager.findOne(FinancialBroker, { financialBrokerKey: params.brokerId });
        if (!broker) {
          throw new NotFoundError('Broker not found');
        }
        transaction.financialBrokerKey = broker;
      }
    }

    if (params.quantity !== undefined) {
      transaction.quantity = params.quantity;
    }

    if (params.quantity !== undefined || params.financialTransactionTypeId !== undefined) {
      transaction.quantity = normalizePortfolioTransactionQuantity(transaction.financialTransactionTypeKey?.name, transaction.quantity);
    }

    // A Certificado de Aforro subscription stores `quantity` as principal in euros at a fixed
    // `unitPrice` of 1 (see the identical guard in createPortfolioTransaction). Without this check
    // a valid Savings Certificate transaction (e.g. `{quantity: 5000, unitPrice: 1}`) could be
    // edited to `{quantity: 1, unitPrice: 5000}`, reproducing the same silent-wrong-valuation bug
    // via the update path.
    if (params.unitPrice !== undefined && transaction.financialAssetKey) {
      await entityManager.populate(transaction.financialAssetKey, ['financialAssetTypeKey']);
      const isSavingsCertificate = transaction.financialAssetKey.financialAssetTypeKey?.name === SAVINGS_CERTIFICATE_TYPE_NAME;
      if (isSavingsCertificate && params.unitPrice !== 1) {
        throw new BadRequestError(
          'Savings Certificate transactions must have unitPrice = 1 (quantity is the subscribed principal in euros)',
        );
      }
    }

    if (params.unitPrice !== undefined) {
      transaction.settlementUnitAmount = params.unitPrice;
    }

    // Recalculate settlement amount if quantity or price changed
    if (params.quantity !== undefined || params.unitPrice !== undefined || params.financialTransactionTypeId !== undefined) {
      transaction.settlementAmount = convertMoney(transaction.settlementUnitAmount, transaction.quantity);
    }

    if (params.settlementCurrencyId !== undefined) {
      const currency = await entityManager.findOne(Currency, { currencyKey: params.settlementCurrencyId });
      if (!currency) {
        throw new NotFoundError('Settlement currency not found');
      }
      transaction.settlementCurrencyKey = currency;
    }

    if (params.feeAmount !== undefined) {
      transaction.feeAmount = params.feeAmount ?? undefined;
    }

    if (params.feeCurrencyId !== undefined) {
      if (params.feeCurrencyId === null) {
        transaction.feeCurrencyKey = undefined;
      } else {
        const feeCurrency = await entityManager.findOne(Currency, { currencyKey: params.feeCurrencyId });
        if (!feeCurrency) {
          throw new NotFoundError('Fee currency not found');
        }
        transaction.feeCurrencyKey = feeCurrency;
      }
    }

    if (transaction.feeAmount && !transaction.feeCurrencyKey) {
      transaction.feeCurrencyKey = transaction.settlementCurrencyKey;
    }

    if (params.originalUnitPrice !== undefined) {
      transaction.originalUnitAmount = params.originalUnitPrice ?? undefined;
      if (transaction.originalUnitAmount && transaction.quantity) {
        transaction.originalAmount = convertMoney(transaction.originalUnitAmount, transaction.quantity);
      } else {
        transaction.originalAmount = undefined;
      }
    }

    if (params.originalCurrencyId !== undefined) {
      if (params.originalCurrencyId === null) {
        transaction.originalCurrencyKey = undefined;
      } else {
        const originalCurrency = await entityManager.findOne(Currency, { currencyKey: params.originalCurrencyId });
        if (!originalCurrency) {
          throw new NotFoundError('Original currency not found');
        }
        transaction.originalCurrencyKey = originalCurrency;
      }
    }

    if (params.notes !== undefined) {
      transaction.notes = params.notes ?? undefined;
    }

    // Recalculate exchange rate if original and settlement prices are set
    if (transaction.originalUnitAmount && transaction.settlementUnitAmount) {
      transaction.settlementExchangeRate = transaction.settlementUnitAmount / transaction.originalUnitAmount;
    } else {
      transaction.settlementExchangeRate = undefined;
    }

    // Recalculate user currency conversion if needed. With nothing to convert (settled in the
    // user's currency) or no rate, the converted amounts are cleared rather than left over from
    // the transaction's previous currency, price or date. The amounts are in the currency of
    // the row's own app user (holdings read them against it), not the editor's.
    applyUserCurrencyConversion(transaction, await resolveUserCurrencyConversion(entityManager, transaction, transaction.appuserKey?.currencyKey ?? appuser.currencyKey));
  }

  /**
   * Update an existing portfolio transaction. With `tenantKey` (request paths) any household
   * member may edit a transaction on any of the tenant's portfolios; without it, only on
   * portfolios the user owns.
   */
  async updatePortfolioTransaction(
    appuser: Appuser,
    portfolioId: number,
    transactionId: number,
    params: UpdateTransactionParams,
    deps: { enqueue: Enqueue },
    tenantKey?: number,
  ): Promise<void> {
    // Only a date the edit sets: a trade stored before the bound existed can still be edited.
    if (params.transactionDate !== undefined) assertPortfolioTradeDate(params.transactionDate);
    const criteria = this.writableTransactionCriteria(appuser, portfolioId, transactionId, tenantKey);
    // Who may edit the trade depends on nothing an edit changes, so it is checked before waiting
    // for the lock.
    if (!(await DI.em.findOne(FinancialTransaction, criteria))) {
      throw new NotFoundError('Transaction not found');
    }

    // Take the portfolio's trade lock, then read the trade: an edit that held the lock first has
    // committed by then, so this one applies its changes to that edit's result and checks the
    // combination it will write. Read before the lock, two edits of one trade would each pass the
    // check against the row as it was, and the flush, writing only the fields each changed, would
    // store a combination nobody checked. `clear: true` is required: the ownership check above
    // loaded the trade into the request's entity manager, and an uncleared fork would hand back
    // that stale copy instead of reading the row again.
    const { originalTransactionDate, originalTransactionTypeName, transaction } = await DI.em.transactional(async (entityManager) => {
      await this.lockPortfolioTrades(entityManager, portfolioId);
      const transaction = await entityManager.findOne(FinancialTransaction, criteria, {
        populate: ['appuserKey.currencyKey', 'financialAssetKey', 'financialTransactionTypeKey', 'portfolioKey'],
      });
      if (!transaction) {
        throw new NotFoundError('Transaction not found');
      }
      const originalTransactionDate = transaction.transactionDate;
      const originalTransactionTypeName = transaction.financialTransactionTypeKey?.name;

      await this.applyTransactionUpdate(entityManager, appuser, transaction, params);

      if (transaction.financialAssetKey) {
        await this.validateTransactionTimelineDoesNotOversell(
          entityManager,
          portfolioId,
          transaction.financialAssetKey,
          {
            financialTransactionTypeKey: transaction.financialTransactionTypeKey,
            quantity: transaction.quantity,
            transactionDate: transaction.transactionDate,
            transactionKey: transaction.transactionKey,
          },
        );
      }
      await entityManager.flush();
      return { originalTransactionDate, originalTransactionTypeName, transaction };
    }, { clear: true });

    // Ensure recent asset price is available; an edit asks again for a symbol no provider knew.
    // Best-effort, as on create: the edit above already committed, and a provider outage must not
    // turn it into a failed response or skip the backfill and snapshot refresh below.
    if (transaction.financialAssetKey) {
      try {
        await assetPriceService.ensureRecentAssetPrice(transaction.financialAssetKey, undefined, { userAction: true });
      } catch (err) {
        logger.warn({ err, portfolioId, transactionKey: transaction.transactionKey }, 'Could not refresh the asset price after a portfolio transaction edit; the edit itself was saved');
      }
    }

    const currentTransactionTypeName = transaction.financialTransactionTypeKey?.name;
    const dateChanged = params.transactionDate !== undefined && originalTransactionDate?.getTime() !== transaction.transactionDate?.getTime();
    const changedIntoBuy = originalTransactionTypeName !== 'BUY' && currentTransactionTypeName === 'BUY';
    if (currentTransactionTypeName === 'BUY' && (dateChanged || changedIntoBuy) && transaction.financialAssetKey) {
      const replayFromDate = dateChanged
        ? originalTransactionDate && transaction.transactionDate
          ? originalTransactionDate < transaction.transactionDate
            ? originalTransactionDate
            : transaction.transactionDate
          : originalTransactionDate ?? transaction.transactionDate
        : transaction.transactionDate;

      if (replayFromDate) {
        await this.triggerHistoricalAssetPriceBackfill(portfolioId, {
          earliestTransactionDate: originalTransactionDate ? toYmd(originalTransactionDate) : undefined,
          financialAssetId: transaction.financialAssetKey.financialAssetKey,
          symbol: transaction.financialAssetKey.symbol,
          transactionDate: toYmd(replayFromDate),
        }, deps.enqueue);
      }
    }

    // Update portfolio snapshots from the affected transaction date
    const replayFromDate =
      originalTransactionDate && transaction.transactionDate
        ? originalTransactionDate < transaction.transactionDate
          ? originalTransactionDate
          : transaction.transactionDate
        : originalTransactionDate ?? transaction.transactionDate;

    await this.refreshSnapshotsFromDate(portfolioId, replayFromDate);
  }

  /**
   * Delete (soft delete) a portfolio transaction, scoped like `updatePortfolioTransaction`.
   */
  async deletePortfolioTransaction(appuser: Appuser, portfolioId: number, transactionId: number, tenantKey?: number): Promise<void> {
    const criteria = this.writableTransactionCriteria(appuser, portfolioId, transactionId, tenantKey);
    if (!(await DI.em.findOne(FinancialTransaction, criteria))) {
      throw new NotFoundError('Transaction not found');
    }

    // As in `updatePortfolioTransaction`: read the trade under the portfolio's trade lock, so an
    // edit that held the lock first has committed. Its date then is the one to refresh snapshots
    // from: an edit that moved the trade earlier leaves snapshots from that earlier date counting
    // it, and a date read before the lock would refresh only from where the trade used to be.
    // `clear: true` makes the read a fresh one, rather than the copy the ownership check loaded.
    const transactionDate = await DI.em.transactional(async (entityManager) => {
      await this.lockPortfolioTrades(entityManager, portfolioId);
      const transaction = await entityManager.findOne(FinancialTransaction, criteria, { populate: ['financialAssetKey'] });
      if (!transaction) {
        throw new NotFoundError('Transaction not found');
      }

      if (transaction.financialAssetKey) {
        await this.validateTransactionTimelineDoesNotOversell(
          entityManager,
          portfolioId,
          transaction.financialAssetKey,
          undefined,
          transaction.transactionKey,
        );
      }
      transaction.deletedAt = new Date();
      await entityManager.flush();
      return transaction.transactionDate;
    }, { clear: true });

    await this.refreshSnapshotsFromDate(portfolioId, transactionDate);
  }

  /**
   * A live transaction on a portfolio the user may write to. The tenant is matched on both the
   * transaction and its portfolio, as the holdings reads do, so a row with a stale tenant key
   * is not writable from the other household.
   */
  private writableTransactionCriteria(appuser: Appuser, portfolioId: number, transactionId: number, tenantKey?: number) {
    return {
      deletedAt: undefined,
      portfolioKey: { deletedAt: undefined, portfolioKey: portfolioId, ...portfolioWriteScope(appuser, tenantKey) },
      transactionKey: transactionId,
      ...(tenantKey == null ? {} : { tenantKey: { tenantKey } }),
    };
  }
}

export default new PortfolioTransactionService();

/* eslint-enable perfectionist/sort-classes */
