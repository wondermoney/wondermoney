/* eslint-disable perfectionist/sort-classes */
import { randomUUID } from 'node:crypto';

import { type EntityManager, type FilterQuery, QueryOrder, TransactionPropagation, UniqueConstraintViolationException } from '@mikro-orm/core';
import { normalizePortfolioTransactionQuantity } from '@wondermoney/shared';
import { pick } from 'lodash-es';

import { DI } from '@app/app';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import { TENANT_FILTER, type TenantContext } from '@app/database/filters/tenant-filter';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { CertificadoAforroSubscriptionDetail } from '@entity/CertificadoAforroSubscriptionDetail';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import type { Enqueue } from '@service/queue/enqueue';
import type { SaveAnswer } from '@service/request-key/request-key.service';
import { BadRequestError, ConflictError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import { convertMoney } from '@utils/money';

import assetPriceService from './asset-price.service.js';
import { CERTIFICADO_AFORRO_SERIES_CONSTANTS } from './certificado-aforro-calculation.service.js';
import { estimateCertificateLotsValue, SAVINGS_CERTIFICATE_TYPE_NAME } from './certificado-aforro-holdings.service.js';
import { resolveOrCreateFinancialAsset } from './financial-asset.service.js';
import historicalAssetPriceBackfillClient, { type HistoricalAssetPriceBackfillItem, toYmd } from './historical-asset-price-backfill-client.js';
import { portfolioTradeDateProblem } from './portfolio-date-bounds.js';
import { buildSplitAdjustedHoldingBatches, type HoldingTransactionTimelineItem, isMoreOversold, type StockSplitTimelineItem } from './portfolio-holdings.utils.js';
import portfolioSnapshotService from './portfolio-snapshot.service.js';
import { portfolioTradeDateRangeWhere } from './portfolio-trade-date-range.js';
import { applyUserCurrencyConversion, resolveUserCurrencyConversion } from './portfolio-transaction-conversion.js';
import { encodePortfolioTransactionCursor, parsePortfolioTransactionCursor, portfolioTransactionCursorWhere } from './portfolio-transaction-cursor.js';
import { countTransactionSplits, listTransactionSplits, type SyntheticSplitRow } from './portfolio-transaction-splits.js';
import { portfolioWriteScope } from './portfolio-write-scope.js';
import { syncStockSplitsForAsset } from './stock-split-sync.service.js';

interface CertificateRedemptionRequest {
  assetSymbol: string;
  portfolioId: number;
  /** The principal to redeem, in euros. */
  quantity: number;
  transactionDate: Date;
  /** The redemption being edited, left out of the trades before it. */
  transactionId?: number;
}

/** What a redemption would pay by the app's own accrual; null when it can't tell. */
export interface CertificateRedemptionEstimate {
  currencyCode: 'EUR';
  estimatedAmount: null | number;
}

interface CreateTransactionParams {
  /**
   * What the redemption (SELL) of a savings certificate paid, in euros, which the settlement
   * currency must then be; its `quantity` is the principal redeemed. Absent: not known, recorded as the principal.
   */
  amountReceived?: number;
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

interface UpdateTransactionParams {
  /** As on create. Null forgets it: the redemption is recorded at its principal. */
  amountReceived?: null | number;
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

const AMOUNT_RECEIVED_MESSAGE = 'amountReceived is only for the redemption (SELL) of a savings certificate';
const AMOUNT_RECEIVED_CURRENCY_MESSAGE = 'The amount received for a savings certificate is in euros, so its settlement currency must be EUR';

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

/** The part of a trade the oversell check reads, copied so a later edit of the row leaves it alone. */
function toQuantityValidationTransaction(transaction: FinancialTransaction): QuantityValidationTransaction {
  return {
    financialTransactionTypeKey: transaction.financialTransactionTypeKey,
    quantity: transaction.quantity,
    transactionDate: transaction.transactionDate,
    transactionKey: transaction.transactionKey,
  };
}

/** A trade is dated from the first day a portfolio can hold anything on to today (`portfolio-date-bounds.ts`). */
function assertPortfolioTradeDate(transactionDate: Date): void {
  const problem = portfolioTradeDateProblem(transactionDate);
  if (problem) throw new BadRequestError(problem);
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

/** An asset ever traded in the requested portfolios, independent of the loaded pages. */
export interface PortfolioTransactionAsset {
  exchange?: string;
  financialAssetKey: number;
  logoUrl?: string;
  name?: string;
  symbol: string;
}

export interface PortfolioTransactionListRequest {
  /** Opaque keyset cursor from the previous page's `nextCursor`; absent for the first page. */
  cursor?: string;
  fromDate?: Date;
  /** The most real rows on the page; stock splits come on top. */
  limit: number;
  /** One portfolio's list; absent for every portfolio the household has. */
  portfolioId?: number;
  /** Only these assets' rows, by identity rather than symbol. */
  assetIds?: readonly number[];
  portfolioIds?: readonly number[];
  tenantKey?: number;
  /** Legacy symbol filter; combined with asset IDs when both are supplied. */
  tickers?: readonly string[];
  /** The viewer's, whose calendar days `fromDate` and `toDate` bound (`portfolio-trade-date-range.ts`). */
  timeZone?: string;
  toDate?: Date;
  types?: readonly string[];
}

export interface PortfolioTransactionPage {
  /** All assets ever traded in this list's portfolios, independent of filters; first page only. */
  assets?: PortfolioTransactionAsset[];
  nextCursor: null | string;
  /** Real rows plus stock splits across every page; null after the first. */
  total: null | number;
  transactions: (ReturnType<PortfolioTransactionService['toTransactionListRow']> | SyntheticSplitRow)[];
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

  /** Makes an import that reads which trades are there wait for this one, and no other save by hand. */
  private async lockTradesByHand(entityManager: EntityManager, portfolioId: number): Promise<void> {
    await entityManager.getConnection().execute(
      'SELECT pg_advisory_xact_lock_shared(?, ?)',
      [ADVISORY_LOCK_NAMESPACE.PORTFOLIO_TRADES_BY_HAND, portfolioId],
      'run',
      entityManager.getTransactionContext(),
    );
  }

  private async refreshSnapshotsFromDate(portfolioId: number, affectedDate?: Date): Promise<void> {
    await portfolioSnapshotService.backfillSnapshotsForPortfolio(portfolioId, affectedDate);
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
      const aDate = a.transactionDate?.getTime() ?? -Infinity;
      const bDate = b.transactionDate?.getTime() ?? -Infinity;
      if (aDate !== bDate) return bDate - aDate;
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

  /**
   * Refuses a change to one trade (`before` null for a new one, `after` null for a deletion) that
   * would leave its position more oversold, at any date, than it is. A position can be oversold
   * already (a reverse split found later, an old import): the changes that correct it, or don't
   * touch it, go through. The caller holds the portfolio's trade lock.
   */
  private async assertNotMoreOversold(
    entityManager: EntityManager,
    portfolioId: number,
    financialAsset: FinancialAsset,
    { after, before }: { after: null | QuantityValidationTransaction; before: null | QuantityValidationTransaction },
  ): Promise<void> {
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

    const unchanged = existingTransactions.filter((transaction) => transaction.transactionKey !== before?.transactionKey);
    const timelineWith = (changed: null | QuantityValidationTransaction) => [
      ...(changed ? [...unchanged, changed] : unchanged).map((transaction) => this.toHoldingTimelineTransaction(transaction, portfolioId, financialAsset)),
      ...stockSplits.map((split) => this.toStockSplitTimelineItem(split, financialAsset.financialAssetKey)),
    ];

    if (isMoreOversold(timelineWith(before), timelineWith(after))) {
      throw new BadRequestError(SELL_QUANTITY_EXCEEDS_HOLDINGS_MESSAGE);
    }
  }

  /**
   * One page of a portfolio's transactions, or of every portfolio's in the household, newest
   * first: `GET /v1/portfolio/transactions` and `GET /v1/portfolio/:portfolioId/transactions`.
   *
   * Real rows are ordered `(transactionDate DESC NULLS LAST, transactionKey DESC)` and paged with a keyset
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
    const { assetIds, cursor, fromDate, limit, portfolioId, portfolioIds, tickers, timeZone, toDate, types } = request;
    const tenantKey = request.tenantKey ?? (DI.em.getFilterParams(TENANT_FILTER) as Partial<TenantContext> | undefined)?.tenantKey;
    const portfolioScope = portfolioWriteScope(appuser, tenantKey);
    const selectedPortfolios = portfolioId == null ? portfolioIds
      : portfolioIds?.length && !portfolioIds.includes(portfolioId) ? [] : [portfolioId];
    const tickerList = tickers?.length ? tickers : undefined;
    const dates = { from: fromDate, timeZone, to: toDate };
    // Built per query: the date condition is a raw fragment, which each query consumes.
    const where = (): FilterQuery<FinancialTransaction> => ({
      deletedAt: undefined,
      ...(tenantKey != null && { tenantKey: { tenantKey } }),
      portfolioKey: { deletedAt: undefined, ...portfolioScope, ...(selectedPortfolios && { portfolioKey: { $in: selectedPortfolios } }) },
      ...(types?.length && { financialTransactionTypeKey: { name: { $in: types.filter((type) => type !== 'STOCK_SPLIT') } } }),
      ...((assetIds?.length || tickerList) && { financialAssetKey: { ...(assetIds?.length && { financialAssetKey: { $in: assetIds } }), ...(tickerList && { symbol: { $in: tickerList } }) } }),
      ...portfolioTradeDateRangeWhere(dates),
    });
    const position = parsePortfolioTransactionCursor(cursor);
    const keyset = position ? portfolioTransactionCursorWhere(position) : null;
    const read = (condition: FilterQuery<FinancialTransaction>, size: number) => DI.em.find(FinancialTransaction, condition, {
      limit: size,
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
    // Keep the date index's natural order for dated pages. Undated rows follow the last dated row.
    const fetchSize = limit + 1;
    const fetched = await read({ $and: [where(), keyset ?? { transactionDate: { $ne: null } }] }, fetchSize);
    if (position?.time !== null && !fromDate && !toDate && fetched.length < fetchSize) {
      fetched.push(...await read({ $and: [where(), { transactionDate: null }] }, fetchSize - fetched.length));
    }

    const hasMore = fetched.length > limit;
    const transactions = fetched.slice(0, limit);
    const lastRow = transactions.at(-1);
    // Null when this page ends the list, so a client stops without another request.
    const nextCursor = hasMore && lastRow ? encodePortfolioTransactionCursor(lastRow) : null;
    const pageFrom = nextCursor ? lastRow?.transactionDate : undefined;
    const pageBefore = position?.time == null ? undefined : new Date(position.time);
    const includeSplits = !types?.length || types.includes('STOCK_SPLIT');
    const splitScope = { appuserKey: appuser.appuserKey, assetIds, dates, portfolioId, portfolioIds, tenantKey, tickers: tickerList };
    // The page that first reaches undated trades already includes the oldest remaining splits.
    const pageSplitRows = includeSplits && position?.time !== null ? await listTransactionSplits(DI.em, { ...splitScope, pageBefore, pageFrom }) : [];
    const timeline = this.sortTransactionTimeline([...transactions.map((transaction) => this.toTransactionListRow(transaction)), ...pageSplitRows]);
    const total = keyset ? null : (await DI.em.count(FinancialTransaction, where())) + (includeSplits ? await countTransactionSplits(DI.em, splitScope) : 0);
    return { ...(!keyset && { assets: await this.listTransactionAssets(appuser, tenantKey, portfolioId) }), nextCursor, total, transactions: timeline };
  }

  private async listTransactionAssets(appuser: Appuser, tenantKey?: number, portfolioId?: number): Promise<PortfolioTransactionAsset[]> {
    const traded = DI.em.createQueryBuilder(FinancialTransaction, 'traded')
      .select('financialAssetKey').distinct()
      .where({ deletedAt: undefined, ...(tenantKey != null && { tenantKey: { tenantKey } }), financialAssetKey: { $ne: null }, portfolioKey: { deletedAt: undefined, ...portfolioWriteScope(appuser, tenantKey), ...(portfolioId ? { portfolioKey: portfolioId } : {}) } });
    await traded.applyFilters();
    const rows = await traded.execute<{ financialAssetKey: number }[]>('all');
    if (!rows.length) return [];
    const assets = await DI.em.find(FinancialAsset, { financialAssetKey: { $in: rows.map((row) => row.financialAssetKey) } }, { orderBy: { financialAssetKey: QueryOrder.ASC, symbol: QueryOrder.ASC }, populate: ['financialAssetExchangeKey'] });
    return assets.map((asset) => ({ exchange: asset.financialAssetExchangeKey?.acronym, financialAssetKey: asset.financialAssetKey, logoUrl: asset.logoUrl, name: asset.name, symbol: asset.symbol }));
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
   * What redeeming `quantity` of a savings certificate on a day would pay: the value that day,
   * interest included, of the lots a sale dated then takes from (the oldest still held). Null when
   * the app can't value them, or when less than `quantity` is held.
   */
  async estimateCertificateRedemption(
    appuser: Appuser,
    { assetSymbol, portfolioId, quantity, transactionDate, transactionId }: CertificateRedemptionRequest,
    tenantKey?: number,
  ): Promise<CertificateRedemptionEstimate> {
    const portfolio = await DI.em.findOne(Portfolio, { deletedAt: undefined, portfolioKey: portfolioId, ...portfolioWriteScope(appuser, tenantKey) });
    if (!portfolio) throw new NotFoundError('Portfolio not found');
    const trades = await DI.em.find(FinancialTransaction, {
      deletedAt: undefined,
      financialAssetKey: { financialAssetTypeKey: { name: SAVINGS_CERTIFICATE_TYPE_NAME }, symbol: assetSymbol },
      portfolioKey: { portfolioKey: portfolioId },
      transactionDate: { $lte: transactionDate },
      ...(tenantKey == null ? {} : { tenantKey: { tenantKey } }),
    }, { populate: ['financialAssetKey.financialAssetTypeKey', 'financialTransactionTypeKey'] });
    // Trades of one instant count in the order they were recorded, so an edited one precedes the later ones.
    const earlier = trades.filter((trade) => trade.transactionKey !== transactionId
      && (transactionId === undefined || trade.transactionDate?.getTime() !== transactionDate.getTime() || trade.transactionKey < transactionId));
    const lots = buildSplitAdjustedHoldingBatches(earlier.flatMap((trade) => (trade.financialAssetKey ? [this.toHoldingTimelineTransaction(trade, portfolioId, trade.financialAssetKey)] : [])));
    return { currencyCode: 'EUR', estimatedAmount: await estimateCertificateLotsValue(lots, quantity, transactionDate, DI.em) };
  }

  /**
   * Waits until the trades being saved by hand in a portfolio are committed, so that what is read next
   * has them. One saved later is not kept out: it comes after, as any trade added after an import does.
   * Rolling back to the savepoint lets go of the lock at once, where the transaction would keep it.
   */
  async waitForTradesByHand(entityManager: EntityManager, portfolioId: number): Promise<void> {
    const run = (sql: string, params: number[] = []) => entityManager.getConnection().execute(sql, params, 'run', entityManager.getTransactionContext());
    await run('savepoint trades_by_hand');
    await run('select pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.PORTFOLIO_TRADES_BY_HAND, portfolioId]);
    await run('rollback to savepoint trades_by_hand');
  }

  /**
   * Create a new portfolio transaction, and return it once it is committed (with its type).
   */
  async createPortfolioTransaction(
    appuser: Appuser,
    params: CreateTransactionParams,
    entityManager?: EntityManager,
    deps?: { enqueue: Enqueue; saveAnswer?: SaveAnswer },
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
      amountReceived,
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
    if (amountReceived !== undefined && !(isSavingsCertificate && financialTransactionType.name === 'SELL')) {
      throw new BadRequestError(AMOUNT_RECEIVED_MESSAGE);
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
    if (amountReceived !== undefined && settlementCurrency.code !== 'EUR') throw new BadRequestError(AMOUNT_RECEIVED_CURRENCY_MESSAGE);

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
    // Signed as the quantity is. Every reader of a sale takes its proceeds from this amount.
    financialTransaction.settlementAmount = amountReceived === undefined ? convertMoney(unitPrice, normalizedQuantity) : convertMoney(amountReceived, -1);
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
          await this.assertNotMoreOversold(txEm, portfolioId, financialAsset, {
            after: { financialTransactionTypeKey: financialTransactionType, quantity: normalizedQuantity, transactionDate },
            before: null,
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
        // After the insert, which can wait for the rows it points at: from here to the commit nothing does.
        if (!entityManager) await this.lockTradesByHand(txEm, portfolioId);
        await deps?.saveAnswer?.(txEm);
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

    // What the stored amount was worked out from, or recorded for.
    const before = { quantity: transaction.quantity, type: transaction.financialTransactionTypeKey?.name, unitPrice: transaction.settlementUnitAmount };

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
    const changesAmounts = [params.amountReceived, params.financialTransactionTypeId, params.quantity, params.settlementCurrencyId, params.unitPrice].some((value) => value !== undefined);
    if (changesAmounts && transaction.financialAssetKey) await entityManager.populate(transaction.financialAssetKey, ['financialAssetTypeKey']);
    const isSavingsCertificate = changesAmounts && transaction.financialAssetKey?.financialAssetTypeKey?.name === SAVINGS_CERTIFICATE_TYPE_NAME;
    if (isSavingsCertificate && params.unitPrice !== undefined && params.unitPrice !== 1) {
      throw new BadRequestError(
        'Savings Certificate transactions must have unitPrice = 1 (quantity is the subscribed principal in euros)',
      );
    }
    const isRedemption = isSavingsCertificate && transaction.financialTransactionTypeKey?.name === 'SELL';
    if (params.amountReceived != null && !isRedemption) throw new BadRequestError(AMOUNT_RECEIVED_MESSAGE);

    if (params.unitPrice !== undefined) {
      transaction.settlementUnitAmount = params.unitPrice;
    }

    // Recalculate settlement amount if quantity or price changed. A redemption's amount received is
    // kept while the principal it was paid for stands: a client that doesn't know it sends every
    // field on any edit. Once the principal changes without a new amount, it is no longer known.
    const isSameTrade = before.quantity === transaction.quantity && before.unitPrice === transaction.settlementUnitAmount && before.type === transaction.financialTransactionTypeKey?.name;
    if (params.amountReceived != null) {
      transaction.settlementAmount = convertMoney(params.amountReceived, -1);
    } else if (isRedemption ? params.amountReceived === null || !isSameTrade : params.quantity !== undefined || params.unitPrice !== undefined || params.financialTransactionTypeId !== undefined) {
      transaction.settlementAmount = convertMoney(transaction.settlementUnitAmount, transaction.quantity);
    }

    if (params.settlementCurrencyId !== undefined) {
      const currency = await entityManager.findOne(Currency, { currencyKey: params.settlementCurrencyId });
      if (!currency) {
        throw new NotFoundError('Settlement currency not found');
      }
      transaction.settlementCurrencyKey = currency;
    }
    // An amount given now, or kept from before, is in euros. One at the principal was never given,
    // and older apps may keep such a redemption in any currency.
    const hasAmountReceived = isRedemption && (params.amountReceived != null || transaction.settlementAmount !== convertMoney(transaction.settlementUnitAmount, transaction.quantity));
    if (hasAmountReceived && transaction.settlementCurrencyKey.code !== 'EUR') throw new BadRequestError(AMOUNT_RECEIVED_CURRENCY_MESSAGE);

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

    // As on create: a fee without a currency is in the settlement currency, and no fee keeps none.
    if (transaction.feeAmount && !transaction.feeCurrencyKey) {
      transaction.feeCurrencyKey = transaction.settlementCurrencyKey;
    } else if (!transaction.feeAmount && (params.feeAmount !== undefined || params.feeCurrencyId !== undefined)) {
      transaction.feeAmount = undefined;
      transaction.feeCurrencyKey = undefined;
    }

    if (params.originalUnitPrice !== undefined) {
      transaction.originalUnitAmount = params.originalUnitPrice ?? undefined;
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

    // As on create, the original price and its currency come together: clearing either clears both.
    if (params.originalCurrencyId === null || (params.originalUnitPrice !== undefined && !params.originalUnitPrice)) {
      transaction.originalAmount = undefined;
      transaction.originalCurrencyKey = undefined;
      transaction.originalUnitAmount = undefined;
    } else if (transaction.originalUnitAmount && [params.financialTransactionTypeId, params.originalUnitPrice, params.quantity, params.unitPrice].some((value) => value !== undefined)) {
      // The total follows the quantity and its sign, as the settlement amount does.
      transaction.originalAmount = convertMoney(transaction.originalUnitAmount, transaction.quantity);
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
    // Only a date the edit sets: a trade stored before the bounds existed can still be edited.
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
      const before = toQuantityValidationTransaction(transaction);

      await this.applyTransactionUpdate(entityManager, appuser, transaction, params);

      if (transaction.financialAssetKey) {
        await this.assertNotMoreOversold(entityManager, portfolioId, transaction.financialAssetKey, {
          after: toQuantityValidationTransaction(transaction),
          before,
        });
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
      const transaction = await entityManager.findOne(FinancialTransaction, criteria, { populate: ['financialAssetKey', 'financialTransactionTypeKey'] });
      if (!transaction) {
        throw new NotFoundError('Transaction not found');
      }

      if (transaction.financialAssetKey) {
        await this.assertNotMoreOversold(entityManager, portfolioId, transaction.financialAssetKey, {
          after: null,
          before: toQuantityValidationTransaction(transaction),
        });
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
