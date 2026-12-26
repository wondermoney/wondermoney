import type { EntityManager } from '@mikro-orm/postgresql';
import type { Big } from 'big.js';
import { type Expression, type Kysely, sql, type SqlBool } from 'kysely';

import { DI } from '@app/app';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { anyOf, type SqlDatabase, sqlQuery } from '@app/database/sql';
import type { Appuser } from '@entity/Appuser';
import type { Portfolio } from '@entity/Portfolio';
import { FEED_RATES_ONLY } from '@service/currency/exchange-rate';
import { completenessFromCounts, currencyKeySql, loadDailyRates, type ReportCompleteness, type UnconvertedCount } from '@service/reports/report-currency';
import logger from '@utils/logger';
import { addMoney, big, DISPLAY_SCALE, Money, roundDisplay, roundMoney, subtractMoney, sumMoney } from '@utils/money';

import assetPriceService from './asset-price.service';
import { enrichSavingsCertificateHoldings, isSavingsCertificateBatch } from './certificado-aforro-holdings.service';
import { buyCashFlowAmount, saleCashFlowAmount } from './portfolio-cashflows.utils';
import { resolveHoldingCurrentMetrics } from './portfolio-currency.utils';
import {
  aggregateBatchesIntoAssets,
  type CostBasisMethodResolver,
  getPortfolioAssetInvalidKey,
  type HoldingBatch,
  type HoldingDisposal,
  type HoldingReplayResult,
  holdingsAfterTrades,
  type HoldingTimelineItem,
  type HoldingTransactionTimelineItem,
  type PortfolioAsset,
  type PortfolioHolding,
  recomputeAllocation,
  replayHoldingTimeline,
} from './portfolio-holdings.utils';
import type { InvestmentCashFlow } from './portfolio-metrics.utils';
import { tradeCalendarDay } from './portfolio-trade-date-range';
import { type PortfolioValue, valuePortfolioHoldings } from './portfolio-value';

export interface RealizedGains {
  /** The trades no rate converts into the viewer's currency that a sale's gain reads: those sales are left out of the totals. */
  completeness: ReportCompleteness;
  /** The same for every gain in scope: the sales above, and the open positions whose cost reads such a trade. */
  gainsCompleteness: ReportCompleteness;
  /** The open positions' part alone: the buys their cost holds. */
  openCompleteness: ReportCompleteness;
  /**
   * Assets with a fee that could not be converted and was counted as zero. A fully sold asset
   * has no holding to carry `feeConversionIncomplete`, so the scope-level list is the only place
   * it shows. Present only when non-empty.
   */
  feeConversionIncompleteAssetKeys?: number[];
  totalCostBasisOfSold: number;
  totalRealizedGains: number;
}

/** Totals of a set of sales, in the report's currency. */
export interface RealizedGainsTotals {
  costBasis: number;
  proceeds: number;
  realizedGain: number;
  sales: number;
}

/** One sale. Amounts are in `currencyCode`: the viewer's, unless no rate converts the sale. */
export interface RealizedDisposal {
  /** Unknown when the sale reads any unconverted trade; never a mixed-currency sum. */
  costBasis: null | number;
  currencyCode: null | string;
  /** The sale's date, ISO 8601. */
  date: string;
  /** Set when a fee feeding this sale's figures could not be converted and counted as zero. */
  feeConversionIncomplete?: true;
  financialAssetKey: number;
  financialAssetName: string;
  /** The purchase date of the oldest lot the sale consumed, ISO 8601; null when it consumed none. */
  holdingPeriodStart: null | string;
  portfolioKey: number;
  portfolioName: string;
  /** Proceeds less the sale's fee. */
  proceeds: number;
  quantity: number;
  realizedGain: null | number;
  symbol: string;
  transactionKey: number;
}

export interface RealizedGainsByAsset extends RealizedGainsTotals {
  financialAssetKey: number;
  financialAssetName: string;
  quantity: number;
  symbol: string;
}

export interface RealizedGainsByYear extends RealizedGainsTotals {
  year: number;
}

/** An asset sold out of every portfolio in scope, with its lifetime result. */
export interface ClosedPosition extends RealizedGainsTotals {
  financialAssetKey: number;
  financialAssetLogoUrl: null | string;
  financialAssetName: string;
  financialAssetType: string;
  /** The oldest lot any of its sales consumed, ISO 8601. */
  holdingPeriodStart: null | string;
  lastSaleDate: string;
  quantity: number;
  symbol: string;
}

/**
 * Realized gains per sale, per asset and per calendar year, in the viewer's currency. `disposals`,
 * `byAsset` and `totals` cover the requested year (every year when none is given); `byYear` and
 * `closedPositions` always cover the whole history. A sale no rate converts is listed in its own
 * currency, left out of every total and counted in `completeness`.
 */
export interface RealizedGainsReport {
  byAsset: RealizedGainsByAsset[];
  byYear: RealizedGainsByYear[];
  closedPositions: ClosedPosition[];
  completeness: ReportCompleteness;
  currencyCode: string;
  disposals: RealizedDisposal[];
  /** Assets with a fee that was counted as zero, as on the realized total. Present only when non-empty. */
  feeConversionIncompleteAssetKeys?: number[];
  totals: RealizedGainsTotals;
  year: null | number;
}

/** Dividend income in the viewer's currency (`completeness.currencyCode`). */
export interface DividendIncome {
  byAsset: { financialAssetKey: number; symbol: string; totalDividends: number }[];
  /** The dividends left out of the totals because no rate converts them. */
  completeness: ReportCompleteness;
  totalDividends: number;
}

/**
 * What one asset's trades add up to, in the viewer's currency (`currencyCode`). Each trade counts
 * at the stored amount {@link viewerSourceAmount} picks, converted at the rate of its UTC day; one
 * with no rate is left out of the amounts and counted in `completeness`, never added at face value.
 * `transactionCount` and the dates cover every trade, converted or not.
 */
export interface HoldingTotals {
  completeness: ReportCompleteness;
  currencyCode: string;
  dividendsReceived: number;
  /** The earliest trade's date, ISO 8601; null when there is none. */
  firstTransactionDate: null | string;
  lastTransactionDate: null | string;
  /** Bought less sold. */
  netInvested: number;
  totalBought: number;
  /** Sale proceeds, positive. */
  totalSold: number;
  transactionCount: number;
}

/** One purchase lot as the holding-detail lots view reads it, in the lots' `currencyCode`. */
export interface HoldingLot {
  /** The purchase date, ISO 8601. For an AVERAGE pool, the earliest open lot's date. */
  date: string;
  /** The fee recorded on the purchase (split does not change it). Null when no rate converts the buy. */
  fees: null | number;
  /** The lot's quantity at purchase, split-adjusted. */
  quantity: number;
  /** What is still open from this lot. */
  remainingQuantity: number;
  status: 'CLOSED' | 'OPEN';
  /** The buy that created the lot; null for the single AVERAGE pooled position. */
  transactionKey: null | number;
  /** Per-unit cost excluding fees; with `fees`, this is the lot's cost basis. Null when no rate converts the buy. */
  unitCost: null | number;
}

/**
 * A holding's lots in the viewer's currency (`currencyCode`). The position's figures are null when
 * a buy has no rate into it (`completeness` counts those buys), as is an AVERAGE pool's lot.
 */
export interface HoldingLots {
  /** All-in cost per open unit (fees included), matching the holding's `averageBuyPrice`. */
  averageUnitCost: null | number;
  completeness: ReportCompleteness;
  costBasisMethod: PortfolioCostBasisMethod;
  currencyCode: string;
  lots: HoldingLot[];
  /** Cost basis of the open position, fees included. */
  openCostBasis: null | number;
  openQuantity: number;
  /** Cost relieved by sales so far, under this portfolio's method. */
  realizedCostBasis: null | number;
}

type FeeConversion = { amount: number } | { reason: string };

/** Which amounts a replay reads a trade at: the viewer's currency (when the rows carry it), or the stored accounting amounts. */
type TimelineBasis = 'stored' | 'viewer';

/** The currency a holdings read reports in: the viewer's. */
interface ViewerCurrency {
  code: string;
  currencyKey: number;
}

/**
 * The portfolios a read covers: one portfolio, or a set of them (the member filter's, see
 * `memberPortfolioKeys`). An empty set covers none. Absent, a read covers every portfolio in its
 * scope (the household's with a tenant, else the user's own).
 */
export type PortfolioSelection = number | readonly number[];

/** SQL: the row's portfolio is one of the selection. */
function inPortfolios(column: string, selection: PortfolioSelection): Expression<SqlBool> {
  return typeof selection === 'number' ? sql<SqlBool>`${sql.ref(column)} = ${selection}` : anyOf(column, selection);
}

/**
 * Service for calculating portfolio holdings from purchase lots.
 *
 * A portfolio's `costBasisMethod` decides how a sale relieves cost. FIFO (First In, First Out)
 * sells the oldest lots first, the standard method in Portugal and Spain. AVERAGE relieves the
 * running average of the open position, as in Brazil. Both run through `replayHoldingTimeline`.
 */
class PortfolioHoldingsService {
  /**
   * The household's (else the user's own) buys and sales, with their splits. With `viewer`, each
   * row also carries its amounts in the viewer's currency (see {@link applyViewerAmounts}), which
   * the replay then reads instead of the stored accounting amounts.
   */
  private async getPortfolioTransactionRows(appuserKey: number, portfolios?: PortfolioSelection, tenantKey?: number, em: EntityManager = DI.em, viewer?: ViewerCurrency, timeZone?: string): Promise<{
    splitRows: Record<string, unknown>[];
    transactionRows: Record<string, unknown>[];
  }> {
    const db = sqlQuery(em);
    const viewerSource = viewer ? viewerSourceAmount(viewer.currencyKey) : null;
    const viewerColumns = viewerSource
      ? [viewerSource.fromSettlement.as('viewer_from_settlement'), viewerSource.currencyCode.as('viewer_source_currency_code')]
      : [];
    const rawTransactionRows: Record<string, unknown>[] = await db
      .selectFrom('financial_transaction as ft')
      .innerJoin('financial_asset as fa', 'ft.financial_asset_key', 'fa.financial_asset_key')
      .innerJoin('portfolio as p', 'ft.portfolio_key', 'p.portfolio_key')
      .leftJoin('currency as c', 'fa.currency_key', 'c.currency_key')
      .leftJoin('currency as fee_c', 'ft.fee_currency_key', 'fee_c.currency_key')
      .leftJoin('currency as settlement_c', 'ft.settlement_currency_key', 'settlement_c.currency_key')
      .leftJoin('currency as original_c', 'ft.original_currency_key', 'original_c.currency_key')
      .leftJoin('appuser as au', 'ft.appuser_key', 'au.appuser_key')
      .leftJoin('currency as member_c', 'au.currency_key', 'member_c.currency_key')
      .leftJoin('financial_asset_type as fat', 'fa.financial_asset_type_key', 'fat.financial_asset_type_key')
      .select([
        'ft.financial_asset_key',
        'ft.portfolio_key',
        'ft.transaction_key',
        'ft.transaction_date',
        'ft.financial_transaction_type_key',
        'ft.quantity',
        'ft.appuser_unit_amount',
        'ft.appuser_settlement_amount',
        'ft.settlement_amount',
        'ft.settlement_unit_amount',
        'ft.fee_amount',
        'ft.settlement_exchange_rate',
        'ft.appuser_currency_exchange_rate',
        'fee_c.code as fee_currency_code',
        'settlement_c.code as settlement_currency_code',
        'original_c.code as original_currency_code',
        'ft.transaction_date',
        'member_c.code as appuser_currency_code',
        'fee_c.currency_key as fee_currency_key',
        'settlement_c.currency_key as settlement_currency_key',
        'original_c.currency_key as original_currency_key',
        'member_c.currency_key as appuser_currency_key',
        'c.code as financial_asset_currency_code',
        'fa.name as financial_asset_name',
        'fa.symbol as financial_asset_symbol',
        'fat.name as financial_asset_type_name',
        'fa.logo_url as financial_asset_logo_url',
        'fa.esg_score as financial_asset_esg_score',
        'fa.symbol_not_found_at as financial_asset_symbol_not_found_at',
        'p.cost_basis_method as cost_basis_method',
        'p.name as portfolio_name',
      ])
      .select(viewerColumns)
      // Household scope when a tenant is supplied (request path, raw SQL bypasses
      // the filter); otherwise fall back to appuser scope (worker/snapshot path).
      .where((eb) =>
        tenantKey == null
          ? eb('ft.appuser_key', '=', appuserKey)
          // Keep both sides of the relationship tenant-scoped. The transaction tenant is
          // the normal request predicate, while the portfolio predicate makes an explicit
          // portfolio lookup safe even if upstream portfolio validation regresses or a
          // legacy transaction has a stale tenant key.
          : eb.and([eb('ft.tenant_key', '=', tenantKey), eb('p.tenant_key', '=', tenantKey)]))
      .where('ft.deleted_at', 'is', null)
      .where('p.deleted_at', 'is', null)
      .where('ft.financial_transaction_type_key', 'in', [FINANCIAL_TRANSACTION_TYPES.BUY, FINANCIAL_TRANSACTION_TYPES.SELL])
      .$if(portfolios != null, (query) => query.where(inPortfolios('ft.portfolio_key', portfolios ?? [])))
      .execute();

    // An asset with no resolved FinancialAssetType (unreachable through normal app
    // creation paths today, but possible via the type FK's `on delete set null`) must still
    // surface as a holding — the left join above keeps the row, this coalesce keeps it labeled.
    const transactionRows = rawTransactionRows.map(
      (row): Record<string, unknown> => ({
        ...row,
        financial_asset_type_name: row['financial_asset_type_name'] ?? 'Unclassified',
      }),
    );

    await Promise.all(transactionRows.map(async (row) => {
      // A gains report uses the viewer's days for disposals, lot dates and daily rates.
      // Keep the original instant for the same trade order as the oversell check,
      // including when a timed buy and an untimed sale land on different local days.
      if (timeZone) {
        const instant = new Date(row['transaction_date'] as Date | string);
        row['transaction_instant'] = instant.getTime();
        row['transaction_date'] = tradeCalendarDay(instant, timeZone);
      }
      const conversion = await convertFeeToAccountingCurrency(row, db);
      if ('amount' in conversion) {
        row['fee_accounting_amount'] = conversion.amount;
        return;
      }
      // One fee we cannot convert must not make the whole portfolio unreadable: count it as
      // zero, flag its asset (feeConversionIncomplete) and leave a trace to repair the data.
      row['fee_accounting_amount'] = 0;
      row['fee_conversion_incomplete'] = true;
      logger.warn(
        { feeCurrency: row['fee_currency_code'] ?? null, financialAssetKey: row['financial_asset_key'], reason: conversion.reason, transactionKey: row['transaction_key'] },
        'Portfolio fee left out of gains: it cannot be converted to the accounting currency',
      );
    }));

    if (viewer) await applyViewerAmounts(transactionRows, viewer.code, em);

    const assetKeys = [...new Set(transactionRows.map((row) => Number(row['financial_asset_key'])).filter(Number.isFinite))];
    const splitRows = assetKeys.length > 0
      ? await db
          .selectFrom('financial_asset_stock_adjustment as fasa')
          .select(['fasa.financial_asset_key', 'fasa.date', 'fasa.numerator', 'fasa.denominator', 'fasa.split_ratio'])
          .where('fasa.adjustment_type', '=', 'SPLIT')
          .where('fasa.deleted_at', 'is', null)
          .where(anyOf('fasa.financial_asset_key', assetKeys))
          .execute()
      : [];

    return { splitRows, transactionRows };
  }

  /**
   * Replays the rows under each portfolio's cost basis method: the open lots the holdings are
   * built from and one disposal per sale (see `replayHoldingTimeline`).
   *
   * Example under FIFO: Buy 100, Buy 50, Sell 120
   * - Lot 1: fully sold; Lot 2: 30 remain
   * - One disposal of 120 relieving all of lot 1 and 20 of lot 2
   */
  private replayRows(
    transactionRows: Record<string, unknown>[],
    splitRows: Record<string, unknown>[],
    costBasisMethod: CostBasisMethodResolver,
    basis: TimelineBasis = 'viewer',
  ): HoldingReplayResult {
    return replayHoldingTimeline(this.buildTimelineFromRows(transactionRows, splitRows, basis), costBasisMethod);
  }

  /**
   * The replay timeline for a set of transaction and split rows: at their amounts in the viewer's
   * currency when the rows carry them, or (`basis` 'stored') at their stored accounting amounts.
   */
  private buildTimelineFromRows(
    transactionRows: Record<string, unknown>[],
    splitRows: Record<string, unknown>[],
    basis: TimelineBasis = 'viewer',
  ): HoldingTimelineItem[] {
    return [
      ...transactionRows.map((row) => ({
        ...timelineAmounts(row, basis),
        financial_asset_currency_code: row['financial_asset_currency_code'] as string | undefined,
        financial_asset_esg_score: row['financial_asset_esg_score'] as number | string | undefined,
        financial_asset_key: Number(row['financial_asset_key']),
        financial_asset_logo_url: row['financial_asset_logo_url'] as string | undefined,
        financial_asset_name: String(row['financial_asset_name']),
        financial_asset_symbol: String(row['financial_asset_symbol']),
        financial_asset_type_name: String(row['financial_asset_type_name']),
        financial_transaction_type_key: Number(row['financial_transaction_type_key']),
        itemType: 'TRANSACTION' as const,
        portfolio_key: Number(row['portfolio_key']),
        ...(row['fee_conversion_incomplete'] === true ? { fee_conversion_incomplete: true } : {}),
        quantity: Number(row['quantity']),
        transaction_date: new Date(String(row['transaction_date'])),
        transaction_instant: row['transaction_instant'] as number | undefined,
        transaction_key: Number(row['transaction_key']),
      })),
      ...splitRows.map((row) => ({
        date: new Date(String(row['date'])),
        denominator: row['denominator'] == null ? Number.NaN : Number(row['denominator']),
        financial_asset_key: Number(row['financial_asset_key']),
        itemType: 'SPLIT' as const,
        numerator: row['numerator'] == null ? Number.NaN : Number(row['numerator']),
        split_ratio: row['split_ratio'] == null ? undefined : Number(row['split_ratio']),
      })),
    ];
  }

  /**
   * The portfolio's method per row, so one replay can span portfolios with different methods
   * (the aggregate holdings read). Rows carry the portfolio's `cost_basis_method`; a missing
   * value (legacy/partial fixtures) is FIFO.
   */
  private costBasisMethodFromRows(transactionRows: Record<string, unknown>[]): (portfolioKey: number) => PortfolioCostBasisMethod {
    const byPortfolio = new Map<number, PortfolioCostBasisMethod>();
    for (const row of transactionRows) {
      const portfolioKey = Number(row['portfolio_key']);
      if (byPortfolio.has(portfolioKey)) continue;
      byPortfolio.set(
        portfolioKey,
        row['cost_basis_method'] === PortfolioCostBasisMethod.AVERAGE
          ? PortfolioCostBasisMethod.AVERAGE
          : PortfolioCostBasisMethod.FIFO,
      );
    }
    return (portfolioKey) => byPortfolio.get(portfolioKey) ?? PortfolioCostBasisMethod.FIFO;
  }

  private getInvalidHoldingsFromRows(
    transactionRows: Record<string, unknown>[],
    splitRows: Record<string, unknown>[],
    currency: string,
    costBasisMethod: CostBasisMethodResolver,
  ): PortfolioHolding[] {

    const holdingsByKey = new Map<string, { assetCurrencyCode?: string; assetKey: number; assetLogoUrl?: string; assetName: string; assetSymbol: string; assetType: string; portfolioKey: number; portfolioName: string; relatedTransactionKeys: number[]; timeline: HoldingTimelineItem[] }>();
    for (const row of transactionRows) {
      const portfolioKey = Number(row['portfolio_key']);
      const assetKey = Number(row['financial_asset_key']);
      const key = getPortfolioAssetInvalidKey(portfolioKey, assetKey);
      const entry = holdingsByKey.get(key) ?? {
        assetCurrencyCode: row['financial_asset_currency_code'] as string | undefined,
        assetKey,
        assetLogoUrl: row['financial_asset_logo_url'] as string | undefined,
        assetName: String(row['financial_asset_name'] ?? ''),
        assetSymbol: String(row['financial_asset_symbol'] ?? ''),
        assetType: String(row['financial_asset_type_name'] ?? ''),
        portfolioKey,
        portfolioName: String(row['portfolio_name'] ?? ''),
        relatedTransactionKeys: [],
        timeline: [],
      };
      entry.relatedTransactionKeys.push(Number(row['transaction_key']));
      entry.timeline.push({
        financial_asset_key: assetKey,
        financial_asset_name: entry.assetName,
        financial_asset_symbol: entry.assetSymbol,
        financial_asset_type_name: entry.assetType,
        financial_transaction_type_key: Number(row['financial_transaction_type_key']),
        itemType: 'TRANSACTION',
        portfolio_key: portfolioKey,
        quantity: Number(row['quantity']),
        transaction_date: new Date(String(row['transaction_date'])),
        transaction_instant: row['transaction_instant'] as number | undefined,
        transaction_key: Number(row['transaction_key']),
        unit_settlement_amount: 0,
      });
      holdingsByKey.set(key, entry);
    }

    for (const row of splitRows) {
      const assetKey = Number(row['financial_asset_key']);
      for (const entry of holdingsByKey.values()) {
        if (entry.assetKey !== assetKey) continue;
        entry.timeline.push({
          date: new Date(String(row['date'])),
          denominator: row['denominator'] == null ? Number.NaN : Number(row['denominator']),
          financial_asset_key: assetKey,
          itemType: 'SPLIT',
          numerator: row['numerator'] == null ? Number.NaN : Number(row['numerator']),
          split_ratio: row['split_ratio'] == null ? undefined : Number(row['split_ratio']),
        });
      }
    }

    const invalidHoldings: PortfolioHolding[] = [];
    for (const entry of holdingsByKey.values()) {
      const { oversoldByPortfolioAsset } = replayHoldingTimeline(entry.timeline, costBasisMethod);
      const oversold = oversoldByPortfolioAsset.get(getPortfolioAssetInvalidKey(entry.portfolioKey, entry.assetKey)) ?? 0;

      if (oversold <= 0) continue;

      invalidHoldings.push({
        allocation: null,
        averageBuyPrice: 0,
        currency,
        currentPrice: null,
        currentValue: null,
        financialAssetCurrencyCode: entry.assetCurrencyCode,
        financialAssetKey: entry.assetKey,
        financialAssetLogoUrl: entry.assetLogoUrl,
        financialAssetName: entry.assetName,
        financialAssetSymbol: entry.assetSymbol,
        financialAssetType: entry.assetType,
        invalidReason: 'NEGATIVE_UNITS',
        isInvalid: true,
        portfolioKey: entry.portfolioKey,
        portfolioName: entry.portfolioName,
        quantity: -Math.abs(oversold),
        relatedTransactionKeys: entry.relatedTransactionKeys,
        unrealizedGains: null,
        unrealizedGainsPercentage: null,
      });
    }

    return invalidHoldings;
  }

  /**
   * Add current prices and calculate gains/allocation for holdings
   */
  private async enrichHoldingsWithPrices(portfolioAssets: PortfolioAsset[], currency = 'USD', tenantKey?: number, em: EntityManager = DI.em, unknownSymbolAssetKeys: ReadonlySet<number> = new Set()): Promise<PortfolioHolding[]> {
    const prices = await assetPriceService.getCurrentAssetPrices(portfolioAssets.map((asset) => asset.financialAssetKey), tenantKey, em);
    const pricesByAsset = new Map(prices.map((price) => [price.financial_asset_key, price]));

    const assetCurrencyCodes = [...new Set(portfolioAssets.map((p) => p.financialAssetCurrencyCode).filter(Boolean))] as string[];
    // The newest rate per pair, one index lookup each: the table holds every ECB pair since 1999
    // (about five million rows), so it is never aggregated whole.
    const exchangeRateRows = assetCurrencyCodes.length > 0
      ? await sqlQuery(em)
          .selectFrom('currency as from_c')
          .innerJoin('currency as to_c', (join) => join.on('to_c.code', '=', currency))
          .innerJoinLateral(
            (eb) => eb.selectFrom('exchange_rate as er')
              .select('er.rate')
              .whereRef('er.from_currency_key', '=', 'from_c.currency_key')
              .whereRef('er.to_currency_key', '=', 'to_c.currency_key')
              .orderBy('er.date', 'desc')
              .limit(1)
              .as('latest'),
            (join) => join.onTrue(),
          )
          .select(['from_c.code as from_currency_code', 'latest.rate'])
          .where(anyOf('from_c.code', assetCurrencyCodes))
          .execute()
      : [];

    const exchangeRateMap = new Map<string, number>();
    for (const row of exchangeRateRows as { from_currency_code: string; rate: string }[]) {
      exchangeRateMap.set(row.from_currency_code, Number(row.rate));
    }

    const assetsPrices = portfolioAssets.map((p) => {
      const currentPrice = pricesByAsset.get(p.financialAssetKey);
      const conversionRate = p.financialAssetCurrencyCode && p.financialAssetCurrencyCode !== currency
        ? exchangeRateMap.get(p.financialAssetCurrencyCode)
        : 1;
      const { currentPrice: normalizedCurrentPrice, currentPriceInAssetCurrency, currentValue, unrealizedGains, unrealizedGainsPercentage } =
        resolveHoldingCurrentMetrics({
          assetType: p.financialAssetType,
          averageBuyPrice: p.averageBuyPrice,
          conversionRate,
          quantity: p.quantity,
          rawCurrentPrice: currentPrice?.price ?? null,
        });
      // The market price shown is the last one stored, as no provider knows the symbol any more;
      // a household's own override is not, and neither is cash, which has no market price.
      const unknownSymbol = unknownSymbolAssetKeys.has(p.financialAssetKey) && p.financialAssetType.toLowerCase() !== 'cash';
      const priceStale = unknownSymbol && currentPrice?.source === 'market' && normalizedCurrentPrice != null;
      // No price stored at all, market or the household's own, so nothing waits to arrive: the
      // provider does not know the symbol. A stored price with no exchange rate yet is not this.
      const symbolUnrecognised = unknownSymbol && currentPrice == null;

      return {
        ...p,
        allocation: null,
        currency,
        currentPrice: normalizedCurrentPrice,
        currentPriceInAssetCurrency,
        currentValue,
        ...(priceStale ? { priceStale: true } : {}),
        ...(symbolUnrecognised ? { symbolUnrecognised: true } : {}),
        unrealizedGains,
        unrealizedGainsPercentage,
      };
    });

    // Calculate allocation
    const totalInvestmentCurrentValue = assetsPrices.reduce((acc, cur) => acc + (cur.currentValue ?? 0), 0);
    return assetsPrices.map((p) => ({
      ...p,
      allocation:
        p.currentValue && totalInvestmentCurrentValue > 0 ? (p.currentValue / totalInvestmentCurrentValue) * 100 : null,
    }));
  }

  /**
   * Combines FIFO batches into priced holdings. Savings Certificate batches are branched off
   * *before* `aggregateBatchesIntoAssets` — that aggregation collapses multiple lots of the same
   * asset into one weighted-average `PortfolioAsset` and discards each lot's own
   * `transaction_date`, but Certificado de Aforro valuation needs each lot's own subscription
   * date. `enrichHoldingsWithPrices` (market-price path) and
   * `enrichSavingsCertificateHoldings` (per-lot accrual path) compute `allocation` against only
   * the holdings passed to them, so `recomputeAllocation` re-derives it across the full combined
   * set before returning — otherwise every non-CA holding's allocation would overstate its share.
   */
  private async buildHoldingsFromOpenBatches(
    batches: HoldingBatch[],
    invalidHoldings: PortfolioHolding[],
    invalidKeys: Set<string>,
    currency: string,
    tenantKey?: number,
    em: EntityManager = DI.em,
    unknownSymbolAssetKeys: ReadonlySet<number> = new Set(),
  ): Promise<PortfolioHolding[]> {
    const openBatches = batches.filter((batch) => !invalidKeys.has(getPortfolioAssetInvalidKey(batch.portfolio_key, batch.financial_asset_key)));
    const savingsCertificateBatches = openBatches.filter(isSavingsCertificateBatch);
    const otherBatches = openBatches.filter((batch) => !isSavingsCertificateBatch(batch));

    const portfolioAssets = aggregateBatchesIntoAssets(otherBatches);
    const [enrichedOther, enrichedSavingsCertificates] = await Promise.all([
      this.enrichHoldingsWithPrices(portfolioAssets, currency, tenantKey, em, unknownSymbolAssetKeys),
      enrichSavingsCertificateHoldings(savingsCertificateBatches, currency, undefined, em),
    ]);
    const combined = recomputeAllocation([...enrichedOther, ...enrichedSavingsCertificates]);
    return [...combined, ...invalidHoldings];
  }

  /**
   * Get holdings for a specific portfolio. `tenantKey` scopes the trades to the household (else
   * the appuser's own) and prices them with the household's price overrides; `priceTenantKey`
   * applies a household's overrides without changing the trade scope (the snapshot worker). `em`
   * defaults to the request's; the snapshot worker passes the transaction that holds the
   * portfolio's snapshot lock.
   */
  async getPortfolioHoldings(
    appuser: Appuser,
    portfolioId: number,
    tenantKey?: number,
    { em = DI.em, priceTenantKey = tenantKey, timeZone }: { em?: EntityManager; priceTenantKey?: number; timeZone?: string } = {},
  ): Promise<PortfolioHolding[]> {
    if (!appuser.currencyKey.code) await em.populate(appuser, ['currencyKey']);
    const viewer = viewerCurrencyOf(appuser);
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(appuser.appuserKey, portfolioId, tenantKey, em, viewer, timeZone);
    const currency = viewer.code;
    const costBasisMethod = this.costBasisMethodFromRows(transactionRows);
    const replay = this.replayRows(transactionRows, splitRows, costBasisMethod);
    const invalidHoldings = this.getInvalidHoldingsFromRows(transactionRows, splitRows, currency, costBasisMethod);
    const invalidKeys = new Set(
      invalidHoldings.map((holding) => getPortfolioAssetInvalidKey(holding.portfolioKey!, holding.financialAssetKey)),
    );
    const holdings = await this.buildHoldingsFromOpenBatches(replay.openBatches, invalidHoldings, invalidKeys, currency, priceTenantKey, em, getUnknownSymbolAssetKeys(transactionRows));
    // An oversold position has no figures, so it reaches none (as the realized gains read leaves it out).
    const validRows = transactionRows.filter((row) => !invalidKeys.has(getPortfolioAssetInvalidKey(Number(row['portfolio_key']), Number(row['financial_asset_key']))));
    const gaps = conversionGaps(validRows, this.buildTimelineFromRows(validRows, splitRows), costBasisMethod);
    return attachCostCompleteness(flagIncompleteFeeConversions(attachRealizedGains(holdings, replay.disposals, invalidKeys), transactionRows), gaps, currency);
  }

  /**
   * A portfolio's trades and splits as the holdings replay them, at amounts in `currency`. The
   * daily history values each day from it, so it agrees with the holdings.
   */
  async getPortfolioTimeline(portfolio: Portfolio, currency: ViewerCurrency, em: EntityManager): Promise<HoldingTimelineItem[]> {
    return (await this.getPortfolioTimelines([portfolio], currency, em)).get(portfolio.portfolioKey) ?? [];
  }

  /** {@link getPortfolioTimeline} of several portfolios of one household, by portfolio key. One with no trades has none. */
  async getPortfolioTimelines(portfolios: readonly Portfolio[], currency: ViewerCurrency, em: EntityManager): Promise<Map<number, HoldingTimelineItem[]>> {
    const [first] = portfolios;
    if (!first) return new Map();
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(first.portfolioOwnerAppuserKey.appuserKey, portfolios.map((portfolio) => portfolio.portfolioKey), first.tenantKey.tenantKey, em, currency);
    return new Map([...Map.groupBy(transactionRows, (row) => Number(row['portfolio_key']))].map(([portfolioKey, rows]) => {
      const assetKeys = new Set(rows.map((row) => Number(row['financial_asset_key'])));
      return [portfolioKey, this.buildTimelineFromRows(rows, splitRows.filter((row) => assetKeys.has(Number(row['financial_asset_key']))))];
    }));
  }

  private async getInvalidHoldings(appuserKey: number, currency: string, portfolioId?: number): Promise<PortfolioHolding[]> {
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(appuserKey, portfolioId);
    const costBasisMethod = this.costBasisMethodFromRows(transactionRows);
    return this.getInvalidHoldingsFromRows(transactionRows, splitRows, currency, costBasisMethod);
  }

  /**
   * Holdings across portfolios, one per asset: the household's (the user's own without a
   * tenant), or only `portfolios` (the member filter's). Selecting the portfolios before the
   * replay, not filtering its result, matters because an asset held in several merges into one.
   */
  async getPortfoliosHoldings(appuser: Appuser, tenantKey?: number, portfolios?: readonly number[], timeZone?: string): Promise<PortfolioHolding[]> {
    if (!appuser.currencyKey.code) await DI.em.populate(appuser, ['currencyKey']);
    const viewer = viewerCurrencyOf(appuser);
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(appuser.appuserKey, portfolios, tenantKey, DI.em, viewer, timeZone);
    const currency = viewer.code;
    const costBasisMethod = this.costBasisMethodFromRows(transactionRows);
    const replay = this.replayRows(transactionRows, splitRows, costBasisMethod);
    const invalidHoldings = this.getInvalidHoldingsFromRows(transactionRows, splitRows, currency, costBasisMethod);
    const invalidKeys = new Set(
      invalidHoldings.map((holding) => getPortfolioAssetInvalidKey(holding.portfolioKey!, holding.financialAssetKey)),
    );
    const holdings = await this.buildHoldingsFromOpenBatches(replay.openBatches, invalidHoldings, invalidKeys, currency, tenantKey, DI.em, getUnknownSymbolAssetKeys(transactionRows));
    // An oversold position has no figures, so it reaches none (as the realized gains read leaves it out).
    const validRows = transactionRows.filter((row) => !invalidKeys.has(getPortfolioAssetInvalidKey(Number(row['portfolio_key']), Number(row['financial_asset_key']))));
    const gaps = conversionGaps(validRows, this.buildTimelineFromRows(validRows, splitRows), costBasisMethod);
    return attachCostCompleteness(flagIncompleteFeeConversions(attachRealizedGains(holdings, replay.disposals, invalidKeys), transactionRows), gaps, currency);
  }

  /**
   * The open and closed purchase lots of one holding, under the portfolio's cost basis method, in
   * the viewer's currency: each buy converted at the rate of its own day, as the holding's average
   * buy price is. Under AVERAGE the open lots are one pooled position: its quantity, average unit
   * cost and remaining fees. A buy no rate converts leaves its lot unpriced, and `completeness`
   * counts it. The open position's cost is unknown when it holds such a buy, by the same rule as
   * the holding's average buy price ({@link conversionGaps}); the realized cost when a sale
   * relieved one. Null when the portfolio has no trades in this asset (the caller 404s).
   */
  async getHoldingLots(
    appuser: Appuser,
    portfolioId: number,
    financialAssetKey: number,
    tenantKey?: number,
    timeZone?: string,
  ): Promise<HoldingLots | null> {
    if (!appuser.currencyKey.code) await DI.em.populate(appuser, ['currencyKey']);
    const viewer = viewerCurrencyOf(appuser);
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(appuser.appuserKey, portfolioId, tenantKey, DI.em, viewer, timeZone);
    const assetRows = transactionRows.filter((row) => Number(row['financial_asset_key']) === financialAssetKey);
    if (assetRows.length === 0) return null;
    const method = this.costBasisMethodFromRows(assetRows)(portfolioId);
    const timeline = this.buildTimelineFromRows(
      assetRows,
      splitRows.filter((row) => Number(row['financial_asset_key']) === financialAssetKey),
    );
    const replay = replayHoldingTimeline(timeline, method);
    const gaps = conversionGaps(assetRows, timeline, method);
    const unconvertedBuys = assetRows.filter((row) => !isSale(row) && row['viewer_unconverted'] === true);
    const completeness = completenessFromCounts(viewer.code, unconvertedCounts(unconvertedBuys));
    const unpricedLots = new Set(unconvertedBuys.map((row) => Number(row['transaction_key'])));
    const openKnown = !gaps.openByAsset.has(financialAssetKey);
    const known = (value: number) => (openKnown ? value : null);
    const realizedKnown = !replay.disposals.some((disposal) => gaps.costTaintedSales.has(disposal.transactionKey));
    const realizedCostBasis = replay.realizedCostBasisByPortfolioAsset.get(getPortfolioAssetInvalidKey(portfolioId, financialAssetKey)) ?? 0;
    const openBatches = replay.openBatches;
    const openQuantity = openBatches.reduce((sum, batch) => sum + (batch.remaining_batch ?? 0), 0);
    const openFees = openBatches.reduce((sum, batch) => sum + (batch.remaining_fee_amount ?? 0), 0);
    const openUnitCosts = openBatches.reduce(
      (sum, batch) => sum + (batch.unit_appuser_amount ?? batch.unit_settlement_amount) * (batch.remaining_batch ?? 0),
      0,
    );
    const openCostBasis = openUnitCosts + openFees;
    const position = {
      averageUnitCost: openQuantity > 0 ? known(openCostBasis / openQuantity) : null,
      completeness,
      costBasisMethod: method,
      currencyCode: viewer.code,
      openCostBasis: known(openCostBasis),
      openQuantity,
      realizedCostBasis: realizedKnown ? realizedCostBasis : null,
    };

    if (method === PortfolioCostBasisMethod.AVERAGE) {
      const firstDate = openBatches.reduce<Date | null>(
        (earliest, batch) => (!earliest || batch.transaction_date < earliest ? batch.transaction_date : earliest),
        null,
      );
      return {
        ...position,
        lots: openQuantity > 0 && firstDate
          ? [{
            date: firstDate.toISOString(),
            fees: known(openFees),
            quantity: openQuantity,
            remainingQuantity: openQuantity,
            status: 'OPEN',
            transactionKey: null,
            unitCost: known(openQuantity > 0 ? openUnitCosts / openQuantity : 0),
          }]
          : [],
      };
    }

    return {
      ...position,
      lots: replay.allBatches.map((batch) => {
        const priced = !unpricedLots.has(batch.transaction_key);
        return {
          date: batch.transaction_date.toISOString(),
          fees: priced ? batch.fee_amount ?? 0 : null,
          quantity: batch.quantity,
          remainingQuantity: batch.remaining_batch ?? 0,
          status: (batch.remaining_batch ?? 0) > 0 ? 'OPEN' : 'CLOSED',
          transactionKey: batch.transaction_key,
          unitCost: priced ? batch.unit_appuser_amount ?? batch.unit_settlement_amount : null,
        };
      }),
    };
  }

  /**
   * Current value of each portfolio (see `valuePortfolioHoldings`), keyed by portfolio key.
   * One portfolio at a time, because holdings across portfolios merge per asset.
   */
  async getPortfolioValues(appuser: Appuser, portfolioKeys: number[], tenantKey?: number): Promise<Map<number, PortfolioValue>> {
    const values = new Map<number, PortfolioValue>();
    for (const portfolioKey of portfolioKeys) {
      values.set(portfolioKey, valuePortfolioHoldings(await this.getPortfolioHoldings(appuser, portfolioKey, tenantKey)));
    }
    return values;
  }

  /**
   * Every buy, sale and dividend as a dated cash flow for `viewer` (see InvestmentCashFlow), oldest
   * first, for money-weighted returns. Trades are priced exactly as the holdings and realized gains
   * price them: a buy at its quantity times its unit amount plus its converted fee, a sale at its
   * proceeds less its fee. A dividend counts at the stored amount dividend income reads it at
   * ({@link viewerSourceAmount}), so the two agree for every member. Each flow carries its
   * currency (`currencyCode`) for the reader to convert into the viewer's. With `tenantKey`, the
   * household's flows, otherwise the viewer's own; with `portfolioKey`, only those portfolios'.
   * `withHoldings` adds to each trade whether its portfolio still held anything after it
   * (`holdsAfter`), which daily returns need.
   */
  async getInvestmentCashFlows(viewer: Appuser, tenantKey?: number, portfolioKey?: PortfolioSelection, { withHoldings = false } = {}): Promise<InvestmentCashFlow[]> {
    const appuserKey = viewer.appuserKey;
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(appuserKey, portfolioKey, tenantKey);
    const holdings = withHoldings ? holdingsAfterTrades(this.buildTimelineFromRows(transactionRows, splitRows)) : null;
    const dividend = viewerSourceAmount(viewer.currencyKey.currencyKey);
    const dividendRows = (await sqlQuery(DI.em)
      .selectFrom('financial_transaction as ft')
      .innerJoin('portfolio as p', 'ft.portfolio_key', 'p.portfolio_key')
      .leftJoin('appuser as au', 'ft.appuser_key', 'au.appuser_key')
      .leftJoin('currency as member_c', 'au.currency_key', 'member_c.currency_key')
      .leftJoin('currency as settlement_c', 'ft.settlement_currency_key', 'settlement_c.currency_key')
      .select(['ft.transaction_date', dividend.amount.as('amount'), dividend.currencyCode.as('currency_code')])
      .where('ft.financial_transaction_type_key', '=', FINANCIAL_TRANSACTION_TYPES.DIVIDEND)
      // Household scope when a tenant is supplied (raw SQL bypasses the filter), on both the
      // transaction and its portfolio as for trades; otherwise appuser scope.
      .where((eb) =>
        tenantKey == null
          ? eb('ft.appuser_key', '=', appuserKey)
          : eb.and([eb('ft.tenant_key', '=', tenantKey), eb('p.tenant_key', '=', tenantKey)]))
      .where('ft.deleted_at', 'is', null)
      .where('p.deleted_at', 'is', null)
      .$if(portfolioKey != null, (query) => query.where(inPortfolios('ft.portfolio_key', portfolioKey ?? [])))
      .execute()) as Record<string, unknown>[];

    // Each flow carries the currency its amount is in, as gains count it: the recording member's
    // when the row holds a converted amount, else the settlement currency. Its fee is already
    // converted into that currency (`fee_accounting_amount`).
    const codeOf = (value: unknown) => (typeof value === 'string' ? value : null);
    const flows: InvestmentCashFlow[] = [];
    for (const row of transactionRows) {
      const date = new Date(String(row['transaction_date']));
      const fee = Number(row['fee_accounting_amount'] ?? 0);
      const holds = holdings && { holdsAfter: holdings.get(Number(row['portfolio_key']))?.get(date.toISOString().slice(0, 10)) };
      if (Number(row['financial_transaction_type_key']) === FINANCIAL_TRANSACTION_TYPES.BUY) {
        const converted = row['appuser_unit_amount'] != null;
        const unitAmount = converted ? row['appuser_unit_amount'] : row['settlement_unit_amount'];
        const currencyCode = codeOf(converted ? row['appuser_currency_code'] : row['settlement_currency_code']);
        flows.push({ amount: buyCashFlowAmount(Number(row['quantity']), Number(unitAmount), fee), currencyCode, date, kind: 'BUY', ...holds });
      } else {
        const converted = row['appuser_settlement_amount'] != null;
        const proceeds = saleProceedsAmount(row);
        const currencyCode = codeOf(converted ? row['appuser_currency_code'] : row['settlement_currency_code']);
        flows.push({ amount: saleCashFlowAmount(proceeds, fee), currencyCode, date, kind: 'SELL', ...holds });
      }
    }
    // A dividend in the currency of the amount it is read at, for the reader to convert or report
    // as unknown; it is never dropped.
    for (const row of dividendRows) {
      if (row['amount'] == null) continue;
      flows.push({ amount: Math.abs(Number(row['amount'])), currencyCode: codeOf(row['currency_code']), date: new Date(String(row['transaction_date'])), kind: 'DIVIDEND' });
    }
    return flows.toSorted((a, b) => a.date.getTime() - b.date.getTime());
  }

  /**
   * Every dividend received, per asset and in total, in the viewer's currency. A dividend counts at
   * the stored amount {@link viewerSourceAmount} picks: exact when one is already in the viewer's
   * currency, otherwise converted into it at the rate of the dividend's UTC day. One with no rate is
   * left out of both totals and counted in `completeness`, never added at face value. With
   * `tenantKey`, the household's dividends; otherwise the viewer's own (worker path). With
   * `portfolioId`, only those portfolios'.
   */
  async getDividendIncome(viewer: Appuser, portfolioId?: PortfolioSelection, tenantKey?: number): Promise<DividendIncome> {
    if (!viewer.currencyKey.code) await DI.em.populate(viewer, ['currencyKey']);
    const viewerCurrency = viewer.currencyKey.code;
    // Summed per asset, currency and UTC day (rates are daily), so each day's sum is converted once.
    const day = sql<string>`to_char(ft.transaction_date AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
    const { amount, currencyCode } = viewerSourceAmount(viewer.currencyKey.currencyKey);
    const rows = (await sqlQuery(DI.em)
      .selectFrom('financial_transaction as ft')
      .innerJoin('financial_asset as fa', 'ft.financial_asset_key', 'fa.financial_asset_key')
      .leftJoin('portfolio as p', 'ft.portfolio_key', 'p.portfolio_key')
      .leftJoin('appuser as au', 'ft.appuser_key', 'au.appuser_key')
      .leftJoin('currency as member_c', 'au.currency_key', 'member_c.currency_key')
      .leftJoin('currency as settlement_c', 'ft.settlement_currency_key', 'settlement_c.currency_key')
      .select([
        'fa.financial_asset_key',
        'fa.symbol',
        currencyCode.as('currency_code'),
        day.as('day'),
        sql<string>`SUM(${amount})`.as('amount'),
        sql<string>`COUNT(*)`.as('transactions'),
      ])
      .where('ft.financial_transaction_type_key', '=', FINANCIAL_TRANSACTION_TYPES.DIVIDEND)
      // Household scope when a tenant is supplied (request path, raw SQL bypasses
      // the filter); otherwise fall back to appuser scope (worker/snapshot path).
      .where((eb) => (tenantKey == null ? eb('ft.appuser_key', '=', viewer.appuserKey) : eb('ft.tenant_key', '=', tenantKey)))
      .where('ft.deleted_at', 'is', null)
      .where('p.deleted_at', 'is', null)
      .where(sql<boolean>`${amount} IS NOT NULL`)
      .$if(portfolioId != null, (query) => query.where(inPortfolios('ft.portfolio_key', portfolioId ?? [])))
      .groupBy(['fa.financial_asset_key', 'fa.symbol', currencyCode, day])
      .orderBy('fa.financial_asset_key')
      .execute()) as { amount: string; currency_code: null | string; day: string; financial_asset_key: number; symbol: string; transactions: string }[];

    const rateFor = await loadDailyRates(DI.em, viewerCurrency, rows.flatMap((row) => (row.currency_code == null ? [] : [{ currencyCode: row.currency_code, day: row.day }])), FEED_RATES_ONLY);
    const unconverted: UnconvertedCount[] = [];
    const byAssetKey = new Map<number, { financialAssetKey: number; symbol: string; total: Big }>();
    for (const row of rows) {
      const asset = byAssetKey.get(row.financial_asset_key) ?? { financialAssetKey: row.financial_asset_key, symbol: row.symbol, total: big(0) };
      byAssetKey.set(row.financial_asset_key, asset);
      // A row that records no currency cannot be read in the viewer's; one with no rate neither.
      const rate = row.currency_code == null ? null : rateFor({ currencyCode: row.currency_code, day: row.day });
      if (rate == null) {
        unconverted.push({ currencyCode: row.currency_code, transactions: row.transactions });
        continue;
      }
      asset.total = asset.total.plus(big(row.amount).times(big(rate)));
    }

    const byAsset = [...byAssetKey.values()].map((asset) => ({ financialAssetKey: asset.financialAssetKey, symbol: asset.symbol, totalDividends: roundDisplay(asset.total) }));
    const totalDividends = roundDisplay(sumMoney(byAsset.map((asset) => asset.totalDividends)));
    return { byAsset, completeness: completenessFromCounts(viewerCurrency, unconverted), totalDividends };
  }

  /**
   * What one asset's buys, sales and dividends add up to (see {@link HoldingTotals}), over every
   * trade of it in `portfolios` (every portfolio of the household when absent). Summed in SQL per
   * type, currency and UTC day, so the work grows with the days traded, not the trades, and no
   * trade is left out for being old. Household-scoped on both the trade and its portfolio, as the
   * other raw reads here are.
   */
  async getHoldingTotals(viewer: Appuser, financialAssetKey: number, options: { portfolios?: PortfolioSelection; tenantKey: number }): Promise<HoldingTotals> {
    if (!viewer.currencyKey.code) await DI.em.populate(viewer, ['currencyKey']);
    const viewerCurrency = viewer.currencyKey.code;
    const { portfolios, tenantKey } = options;
    const day = sql<null | string>`to_char(ft.transaction_date AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
    const { amount, currencyCode } = viewerSourceAmount(viewer.currencyKey.currencyKey);
    const tradeTypes = [FINANCIAL_TRANSACTION_TYPES.BUY, FINANCIAL_TRANSACTION_TYPES.SELL, FINANCIAL_TRANSACTION_TYPES.DIVIDEND];
    const rows = (await sqlQuery(DI.em)
      .selectFrom('financial_transaction as ft')
      .innerJoin('portfolio as p', 'ft.portfolio_key', 'p.portfolio_key')
      .leftJoin('appuser as au', 'ft.appuser_key', 'au.appuser_key')
      .leftJoin('currency as member_c', 'au.currency_key', 'member_c.currency_key')
      .leftJoin('currency as settlement_c', 'ft.settlement_currency_key', 'settlement_c.currency_key')
      .select([
        'ft.financial_transaction_type_key as type',
        currencyCode.as('currency_code'),
        day.as('day'),
        // Buys and sales are stored signed by quantity; the totals read both as positive amounts.
        sql<null | string>`SUM(CASE WHEN ft.financial_transaction_type_key = ${FINANCIAL_TRANSACTION_TYPES.DIVIDEND} THEN ${amount} ELSE ABS(${amount}) END)`.as('amount'),
        sql<string>`COUNT(*)`.as('transactions'),
        sql<null | string>`COUNT(*) - COUNT(${amount})`.as('without_amount'),
        sql<Date | null>`MIN(ft.transaction_date)`.as('first_date'),
        sql<Date | null>`MAX(ft.transaction_date)`.as('last_date'),
      ])
      .where('ft.financial_asset_key', '=', financialAssetKey)
      .where('ft.financial_transaction_type_key', 'in', tradeTypes)
      .where('ft.tenant_key', '=', tenantKey)
      .where('p.tenant_key', '=', tenantKey)
      .where('ft.deleted_at', 'is', null)
      .where('p.deleted_at', 'is', null)
      .$if(portfolios != null, (query) => query.where(inPortfolios('ft.portfolio_key', portfolios ?? [])))
      .groupBy(['ft.financial_transaction_type_key', currencyCode, day])
      .execute()) as { amount: null | string; currency_code: null | string; day: null | string; first_date: Date | null | string; last_date: Date | null | string; transactions: string; type: number; without_amount: string }[];

    const rateFor = await loadDailyRates(DI.em, viewerCurrency, rows.flatMap((row) => (row.currency_code == null ? [] : [{ currencyCode: row.currency_code, day: row.day }])), FEED_RATES_ONLY);
    const totals = { bought: Money.of(0, viewerCurrency), dividends: Money.of(0, viewerCurrency), sold: Money.of(0, viewerCurrency) };
    const unconverted: UnconvertedCount[] = [];
    let transactionCount = 0;
    let first: Date | null = null;
    let last: Date | null = null;
    for (const row of rows) {
      transactionCount += Number(row.transactions);
      const firstDate = row.first_date == null ? null : new Date(row.first_date);
      const lastDate = row.last_date == null ? null : new Date(row.last_date);
      if (firstDate && (!first || firstDate < first)) first = firstDate;
      if (lastDate && (!last || lastDate > last)) last = lastDate;
      // A group that records no currency cannot be read in the viewer's; one with no rate neither.
      const rate = row.currency_code == null ? null : rateFor({ currencyCode: row.currency_code, day: row.day });
      if (rate == null || row.amount == null) {
        unconverted.push({ currencyCode: row.currency_code, transactions: row.transactions });
        continue;
      }
      if (Number(row.without_amount) > 0) unconverted.push({ currencyCode: row.currency_code, transactions: row.without_amount });
      const converted = Money.convert(Money.of(row.amount, row.currency_code ?? viewerCurrency), { rate, to: viewerCurrency });
      const key = row.type === FINANCIAL_TRANSACTION_TYPES.BUY ? 'bought' : row.type === FINANCIAL_TRANSACTION_TYPES.SELL ? 'sold' : 'dividends';
      totals[key] = Money.add(totals[key], converted);
    }

    return {
      completeness: completenessFromCounts(viewerCurrency, unconverted),
      currencyCode: viewerCurrency,
      dividendsReceived: Money.toNumber(totals.dividends, DISPLAY_SCALE),
      firstTransactionDate: first?.toISOString() ?? null,
      lastTransactionDate: last?.toISOString() ?? null,
      netInvested: Money.toNumber(Money.subtract(totals.bought, totals.sold), DISPLAY_SCALE),
      totalBought: Money.toNumber(totals.bought, DISPLAY_SCALE),
      totalSold: Money.toNumber(totals.sold, DISPLAY_SCALE),
      transactionCount,
    };
  }

  /**
   * Calculate portfolio-weighted ESG score
   */
  calculatePortfolioEsgScore(holdings: PortfolioHolding[]): null | number {
    const holdingsWithEsg = holdings.filter((h) => h.financialAssetEsgScore != null && h.currentValue != null);
    if (holdingsWithEsg.length === 0) return null;

    const totalValue = holdingsWithEsg.reduce((sum, h) => sum + (h.currentValue || 0), 0);
    if (totalValue === 0) return null;

    return holdingsWithEsg.reduce((score, h) => {
      const weight = (h.currentValue || 0) / totalValue;
      return score + weight * Number(h.financialAssetEsgScore);
    }, 0);
  }

  /**
   * The realized gains of every sale in scope, in the viewer's currency: each sale's proceeds at
   * the rate of its day less the cost it relieved, each lot at the rate of its own purchase day
   * (the holdings' and the report's basis, so every surface shows the same figure). An oversold
   * asset is left out. A sale that reads a trade no rate converts is left out of the totals and
   * counted in `completeness`, as the report counts it.
   */
  async getRealizedGains(
    viewer: Appuser,
    portfolioId?: PortfolioSelection,
    tenantKey?: number,
    timeZone?: string,
  ): Promise<RealizedGains> {
    if (!viewer.currencyKey.code) await DI.em.populate(viewer, ['currencyKey']);
    const currency = viewerCurrencyOf(viewer);
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(viewer.appuserKey, portfolioId, tenantKey, DI.em, currency, timeZone);
    const costBasisMethod = this.costBasisMethodFromRows(transactionRows);
    const invalidHoldings = this.getInvalidHoldingsFromRows(transactionRows, splitRows, currency.code, costBasisMethod);
    const invalidKeys = new Set(
      invalidHoldings.map((holding) => getPortfolioAssetInvalidKey(holding.portfolioKey!, holding.financialAssetKey)),
    );
    const isValid = (portfolioKey: number, financialAssetKey: number) => !invalidKeys.has(getPortfolioAssetInvalidKey(portfolioKey, financialAssetKey));
    const validRows = transactionRows.filter((row) => isValid(Number(row['portfolio_key']), Number(row['financial_asset_key'])));
    const gaps = conversionGaps(validRows, this.buildTimelineFromRows(validRows, splitRows), costBasisMethod);
    // A sale whose gain reads a trade with no rate is left out, as the report leaves it out.
    const disposals = this.replayRows(transactionRows, splitRows, costBasisMethod).disposals
      .filter((disposal) => isValid(disposal.portfolioKey, disposal.financialAssetKey) && !gaps.taintedSales.has(disposal.transactionKey));
    const feeConversionIncompleteAssetKeys = getFeeConversionIncompleteAssetKeys(validRows);
    const realizedKeys = new Set([...gaps.taintedSales.values()].flatMap((keys) => [...keys]));
    const openKeys = [...gaps.openByAsset.values()].flatMap((keys) => [...keys]);

    return {
      completeness: completenessFromCounts(currency.code, gaps.counts(realizedKeys)),
      gainsCompleteness: completenessFromCounts(currency.code, gaps.counts(new Set([...realizedKeys, ...openKeys]))),
      openCompleteness: completenessFromCounts(currency.code, gaps.counts(new Set(openKeys))),
      ...(feeConversionIncompleteAssetKeys.length > 0 ? { feeConversionIncompleteAssetKeys } : {}),
      // Rounded once, as the report's totals are, so the two read the same.
      totalCostBasisOfSold: roundMoney(disposals.reduce((sum, disposal) => sum.plus(big(disposal.costBasis)), big(0))),
      totalRealizedGains: roundMoney(disposals.reduce((sum, disposal) => sum.plus(big(disposal.realizedGain)), big(0))),
    };
  }

  /**
   * Every sale as a disposal (see {@link RealizedGainsReport}), from the replay that prices the
   * holdings and the realized total, so the per-sale figures add up to `getRealizedGains`: the
   * proceeds at the rate of the sale's report day, the cost it relieved at the rate of each lot's
   * purchase day, both in the viewer's currency. A sale that reads a trade no rate converts (the
   * sale itself, or a lot it relieved) lists only its stored proceeds (the recording member's
   * currency, else its settlement currency), with unknown cost and gain, left out of every
   * total and counted in `completeness`. An oversold asset is left out, as from the realized total.
   * `tenantKey` scopes the trades to the household, as for the holdings.
   */
  async getRealizedGainsReport(
    viewer: Appuser,
    options: { portfolioId?: PortfolioSelection; tenantKey?: number; timeZone?: string; year?: number } = {},
  ): Promise<RealizedGainsReport> {
    if (!viewer.currencyKey.code) await DI.em.populate(viewer, ['currencyKey']);
    const viewerCurrency = viewer.currencyKey.code;
    const { portfolioId, tenantKey, year } = options;
    const { splitRows, transactionRows } = await this.getPortfolioTransactionRows(viewer.appuserKey, portfolioId, tenantKey, DI.em, viewerCurrencyOf(viewer), options.timeZone);
    const costBasisMethod = this.costBasisMethodFromRows(transactionRows);
    const invalidKeys = new Set(
      this.getInvalidHoldingsFromRows(transactionRows, splitRows, viewerCurrency, costBasisMethod)
        // Invalid holdings are built per portfolio, so they always carry their portfolio key.
        .map((holding) => getPortfolioAssetInvalidKey(holding.portfolioKey ?? 0, holding.financialAssetKey)),
    );
    const replay = this.replayRows(transactionRows, splitRows, costBasisMethod);
    const rowByTransactionKey = new Map(transactionRows.map((row) => [Number(row['transaction_key']), row]));
    const isValid = (disposal: HoldingDisposal) => !invalidKeys.has(getPortfolioAssetInvalidKey(disposal.portfolioKey, disposal.financialAssetKey));
    const validRows = transactionRows.filter((row) => !invalidKeys.has(getPortfolioAssetInvalidKey(Number(row['portfolio_key']), Number(row['financial_asset_key']))));
    const gaps = conversionGaps(validRows, this.buildTimelineFromRows(validRows, splitRows), costBasisMethod);
    // Stored proceeds have one currency. Its relieved costs may mix currencies, so they stay unknown.
    const storedDisposals = gaps.taintedSales.size === 0
      ? new Map<number, HoldingDisposal>()
      : new Map(this.replayRows(transactionRows, splitRows, costBasisMethod, 'stored').disposals.map((disposal) => [disposal.transactionKey, disposal]));
    const sourceCurrencyOf = (row: Record<string, unknown> | undefined) => {
      const code = row?.['appuser_settlement_amount'] == null ? row?.['settlement_currency_code'] : row['appuser_currency_code'];
      return typeof code === 'string' ? code : null;
    };

    const converted = replay.disposals.filter(isValid).map((disposal) => {
      const row = rowByTransactionKey.get(disposal.transactionKey);
      const gap = gaps.taintedSales.get(disposal.transactionKey);
      const listed = gap ? storedDisposals.get(disposal.transactionKey) ?? disposal : disposal;
      const proceeds = roundMoney(listed.proceeds);
      const costBasis = gap ? null : roundMoney(listed.costBasis);
      const entry: RealizedDisposal = {
        costBasis,
        currencyCode: gap ? sourceCurrencyOf(row) : viewerCurrency,
        date: disposal.transactionDate.toISOString(),
        ...(disposal.feeConversionIncomplete ? { feeConversionIncomplete: true as const } : {}),
        financialAssetKey: disposal.financialAssetKey,
        financialAssetName: String(row?.['financial_asset_name'] ?? ''),
        holdingPeriodStart: disposal.holdingPeriodStart?.toISOString() ?? null,
        portfolioKey: disposal.portfolioKey,
        portfolioName: String(row?.['portfolio_name'] ?? ''),
        proceeds,
        quantity: disposal.quantity,
        realizedGain: costBasis === null ? null : subtractMoney(proceeds, costBasis),
        symbol: String(row?.['financial_asset_symbol'] ?? ''),
        transactionKey: disposal.transactionKey,
      };
      // The totals add up the unrounded figures, as the realized total does; only each row is rounded.
      return { entry, exact: listed, gap, isConverted: gap === undefined, row, year: disposal.transactionDate.getUTCFullYear() };
    });

    const inYear = converted.filter((item) => year == null || item.year === year);
    const counted = (items: typeof converted) => items.filter((item) => item.isConverted);
    const sums = new WeakMap<RealizedGainsTotals, ExactTotals>();
    const addToTotals = (totals: RealizedGainsTotals, item: (typeof converted)[number]) => {
      const sum = sums.get(totals) ?? { costBasis: big(0), proceeds: big(0) };
      sum.costBasis = sum.costBasis.plus(big(item.exact.costBasis));
      sum.proceeds = sum.proceeds.plus(big(item.exact.proceeds));
      sums.set(totals, sum);
      totals.costBasis = roundMoney(sum.costBasis);
      totals.proceeds = roundMoney(sum.proceeds);
      totals.realizedGain = roundMoney(sum.proceeds.minus(sum.costBasis));
      totals.sales += 1;
    };

    const byAsset = new Map<number, RealizedGainsByAsset>();
    for (const item of counted(inYear)) {
      const disposal = item.entry;
      const asset = byAsset.get(disposal.financialAssetKey) ?? { ...emptyTotals(), financialAssetKey: disposal.financialAssetKey, financialAssetName: disposal.financialAssetName, quantity: 0, symbol: disposal.symbol };
      addToTotals(asset, item);
      asset.quantity = addMoney(asset.quantity, disposal.quantity, 8);
      byAsset.set(disposal.financialAssetKey, asset);
    }

    const byYear = new Map<number, RealizedGainsByYear>();
    for (const item of counted(converted)) {
      const entry = byYear.get(item.year) ?? { ...emptyTotals(), year: item.year };
      addToTotals(entry, item);
      byYear.set(item.year, entry);
    }

    // Closed: no open quantity left in any portfolio in scope (the holdings merge per asset too).
    const openAssetKeys = new Set(replay.openBatches.map((batch) => batch.financial_asset_key));
    const closed = new Map<number, ClosedPosition>();
    for (const item of counted(converted)) {
      if (openAssetKeys.has(item.entry.financialAssetKey)) continue;
      const { entry, row } = item;
      const position = closed.get(entry.financialAssetKey) ?? {
        ...emptyTotals(),
        financialAssetKey: entry.financialAssetKey,
        financialAssetLogoUrl: typeof row?.['financial_asset_logo_url'] === 'string' ? row['financial_asset_logo_url'] : null,
        financialAssetName: entry.financialAssetName,
        financialAssetType: String(row?.['financial_asset_type_name'] ?? ''),
        holdingPeriodStart: null,
        lastSaleDate: entry.date,
        quantity: 0,
        symbol: entry.symbol,
      };
      addToTotals(position, item);
      position.quantity = addMoney(position.quantity, entry.quantity, 8);
      if (entry.date > position.lastSaleDate) position.lastSaleDate = entry.date;
      if (entry.holdingPeriodStart && (!position.holdingPeriodStart || entry.holdingPeriodStart < position.holdingPeriodStart)) {
        position.holdingPeriodStart = entry.holdingPeriodStart;
      }
      closed.set(entry.financialAssetKey, position);
    }

    const totals = emptyTotals();
    for (const item of counted(inYear)) addToTotals(totals, item);

    // Each distinct trade read by the sales in this year, including every missing currency.
    const unconverted = gaps.counts(new Set(inYear.flatMap((item) => [...(item.gap ?? [])])));
    const feeConversionIncompleteAssetKeys = getFeeConversionIncompleteAssetKeys(validRows);

    return {
      byAsset: [...byAsset.values()].toSorted((a, b) => a.symbol.localeCompare(b.symbol) || a.financialAssetKey - b.financialAssetKey),
      byYear: [...byYear.values()].toSorted((a, b) => a.year - b.year),
      closedPositions: [...closed.values()].toSorted((a, b) => b.lastSaleDate.localeCompare(a.lastSaleDate) || a.financialAssetKey - b.financialAssetKey),
      completeness: completenessFromCounts(viewerCurrency, unconverted),
      currencyCode: viewerCurrency,
      // Newest first, as the transactions list reads.
      disposals: inYear.map((item) => item.entry).toReversed(),
      ...(feeConversionIncompleteAssetKeys.length > 0 ? { feeConversionIncompleteAssetKeys } : {}),
      totals,
      year: year ?? null,
    };
  }
}

/** The unrounded sums behind a set of rounded totals. */
interface ExactTotals {
  costBasis: Big;
  proceeds: Big;
}

function emptyTotals(): RealizedGainsTotals {
  return { costBasis: 0, proceeds: 0, realizedGain: 0, sales: 0 };
}

/**
 * Each holding's lifetime realized gain: its sales' gains, in the same accounting amounts as its
 * unrealized gain. Holdings merge per asset across portfolios, so the gains do too. An oversold
 * holding has none.
 */
function attachRealizedGains(holdings: PortfolioHolding[], disposals: HoldingDisposal[], invalidKeys: Set<string>): PortfolioHolding[] {
  const byAsset = new Map<number, Big>();
  for (const disposal of disposals) {
    if (invalidKeys.has(getPortfolioAssetInvalidKey(disposal.portfolioKey, disposal.financialAssetKey))) continue;
    byAsset.set(disposal.financialAssetKey, (byAsset.get(disposal.financialAssetKey) ?? big(0)).plus(big(disposal.realizedGain)));
  }
  return holdings.map((holding) => ({
    ...holding,
    realizedGains: holding.isInvalid ? null : roundDisplay(byAsset.get(holding.financialAssetKey) ?? 0),
  }));
}

/** A sale's gross proceeds in the currency its gains are counted in, as recorded. */
function saleProceedsAmount(row: Record<string, unknown>): number {
  return Number(row['appuser_settlement_amount'] ?? row['settlement_amount'] ?? 0);
}

function viewerCurrencyOf(appuser: Appuser): ViewerCurrency {
  return { code: appuser.currencyKey.code || 'EUR', currencyKey: appuser.currencyKey.currencyKey };
}

const isSale = (row: Record<string, unknown>) => Number(row['financial_transaction_type_key']) === FINANCIAL_TRANSACTION_TYPES.SELL;
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);

/** The currency a row's stored accounting amounts and its converted fee (`fee_accounting_amount`) are in. */
function accountingCurrencyOf(row: Record<string, unknown>): null | string {
  const usesAppuserAmount = isSale(row) ? row['appuser_settlement_amount'] != null : row['appuser_unit_amount'] != null;
  return textOrNull(usesAppuserAmount ? row['appuser_currency_code'] : row['settlement_currency_code']);
}

/**
 * Puts each trade's amounts in the viewer's currency on its row (`viewer_unit_amount`,
 * `viewer_fee_amount`, `viewer_proceeds_amount`). A trade is read at the stored amount
 * {@link viewerSourceAmount} picks, exact when it is already in the viewer's currency, and converted
 * at the rate of its trade day otherwise (UTC without a viewer time zone). Its fee is exact when paid in
 * the viewer's currency, else converted from the currency gains count it in at that day's rate.
 * A trade with no rate (or no amount to read) is marked `viewer_unconverted`, with the currency
 * that has none, and keeps no viewer amounts: the replay then reads its stored ones.
 */
async function applyViewerAmounts(rows: Record<string, unknown>[], viewerCurrency: string, em: EntityManager): Promise<void> {
  const dayOf = (row: Record<string, unknown>) => new Date(String(row['transaction_date'])).toISOString().slice(0, 10);
  const rateFor = await loadDailyRates(
    em,
    viewerCurrency,
    rows.flatMap((row) => [
      { currencyCode: textOrNull(row['viewer_source_currency_code']), day: dayOf(row) },
      ...(feeNeedsRate(row, viewerCurrency) ? [{ currencyCode: accountingCurrencyOf(row), day: dayOf(row) }] : []),
    ]),
    FEED_RATES_ONLY,
  );
  for (const row of rows) {
    const day = dayOf(row);
    const sourceCurrency = textOrNull(row['viewer_source_currency_code']);
    const fromSettlement = row['viewer_from_settlement'] === true;
    const unitAmount = fromSettlement ? row['settlement_unit_amount'] : row['appuser_unit_amount'];
    const proceeds = fromSettlement ? row['settlement_amount'] : row['appuser_settlement_amount'];
    const rate = sourceCurrency == null ? null : rateFor({ currencyCode: sourceCurrency, day });
    if (rate == null || (isSale(row) ? proceeds : unitAmount) == null) {
      row['viewer_unconverted'] = true;
      row['viewer_unconverted_currency'] = sourceCurrency;
      continue;
    }
    const fee = viewerFeeAmount(row, viewerCurrency, (code) => (code === sourceCurrency ? rate : rateFor({ currencyCode: code, day })));
    if (fee == null) {
      row['viewer_unconverted'] = true;
      row['viewer_unconverted_currency'] = accountingCurrencyOf(row);
      continue;
    }
    // Unrounded: the figures built from them are rounded once, where they are shown.
    row['viewer_fee_amount'] = fee;
    row['viewer_unit_amount'] = unitAmount == null ? 0 : times(Number(unitAmount), rate);
    if (isSale(row)) row['viewer_proceeds_amount'] = times(Math.abs(Number(proceeds)), rate);
    // A fee the recording member's currency could not take was paid in the viewer's, and is counted.
    if (row['fee_conversion_incomplete'] === true && row['fee_currency_code'] === viewerCurrency) delete row['fee_conversion_incomplete'];
  }
}

function times(amount: number, rate: number): number {
  return Number(big(amount).times(big(rate)).toString());
}

/** Whether a trade's fee is read through its accounting amount, converted (see {@link viewerFeeAmount}). */
function feeNeedsRate(row: Record<string, unknown>, viewerCurrency: string): boolean {
  return Number(row['fee_accounting_amount'] ?? 0) !== 0 && row['fee_conversion_incomplete'] !== true && row['fee_currency_code'] !== viewerCurrency;
}

/**
 * A trade's fee in the viewer's currency: the fee as paid when paid in it, else its converted
 * accounting amount at the day's rate (`rateFor`); null when no rate converts it. A fee left out of
 * the accounting amounts (see `convertFeeToAccountingCurrency`) stays out.
 */
function viewerFeeAmount(row: Record<string, unknown>, viewerCurrency: string, rateFor: (currencyCode: string) => null | number): null | number {
  const accounting = Number(row['fee_accounting_amount'] ?? 0);
  const leftOut = row['fee_conversion_incomplete'] === true;
  if (accounting === 0 && !leftOut) return 0;
  if (row['fee_currency_code'] === viewerCurrency) return Math.abs(Number(row['fee_amount'] ?? 0));
  if (leftOut) return 0;
  const accountingCurrency = accountingCurrencyOf(row);
  const rate = accountingCurrency == null ? null : rateFor(accountingCurrency);
  return rate == null ? null : times(accounting, rate);
}

/**
 * The amounts a trade is replayed at: in the viewer's currency when the read asked for it and a
 * rate converted the trade, else as stored (the recording member's currency when the trade holds
 * converted amounts, else its settlement currency).
 */
function timelineAmounts(row: Record<string, unknown>, basis: TimelineBasis): Pick<HoldingTransactionTimelineItem, 'fee_amount' | 'proceeds_amount' | 'unit_appuser_amount' | 'unit_settlement_amount'> {
  if (basis === 'viewer' && row['viewer_unit_amount'] !== undefined) {
    return {
      fee_amount: Number(row['viewer_fee_amount'] ?? 0),
      ...(isSale(row) ? { proceeds_amount: Number(row['viewer_proceeds_amount']) } : {}),
      unit_appuser_amount: null,
      unit_settlement_amount: Number(row['viewer_unit_amount']),
    };
  }
  return {
    fee_amount: Number(row['fee_accounting_amount'] ?? 0),
    ...(isSale(row) ? { proceeds_amount: saleProceedsAmount(row) } : {}),
    unit_appuser_amount: row['appuser_unit_amount'] == null ? row['appuser_unit_amount'] : Number(row['appuser_unit_amount']),
    unit_settlement_amount: Number(row['settlement_unit_amount']),
  };
}

/** The rows no rate converted into the viewer's currency, counted per currency. */
function unconvertedCounts(rows: Record<string, unknown>[]): UnconvertedCount[] {
  return rows.filter((row) => row['viewer_unconverted'] === true).map((row) => ({ currencyCode: textOrNull(row['viewer_unconverted_currency']), transactions: 1 }));
}

/**
 * Where the trades no rate converts into the viewer's currency reach (see {@link conversionGaps}).
 * Keys are transaction keys.
 */
interface ConversionGaps {
  /** The unconverted trades a sale's gain reads (the sale itself, or a lot its cost relieved), by sale. */
  taintedSales: Map<number, Set<number>>;
  /** The sales among them whose relieved cost reads one. */
  costTaintedSales: Set<number>;
  /** Per asset: the unconverted buys the open position's cost holds. */
  openByAsset: Map<number, Set<number>>;
  /** Per asset: the unconverted trades its sales' gains read. */
  realizedByAsset: Map<number, Set<number>>;
  /** `keys` counted per currency with no rate. */
  counts: (keys: ReadonlySet<number>) => UnconvertedCount[];
}

/** Tracks the exact unconverted purchases and sales read by each cost and gain. */
function conversionGaps(rows: Record<string, unknown>[], timeline: HoldingTimelineItem[], method: CostBasisMethodResolver): ConversionGaps {
  const unconverted = new Map(rows.filter((row) => row['viewer_unconverted'] === true).map((row) => [Number(row['transaction_key']), textOrNull(row['viewer_unconverted_currency'])]));
  const counts = (keys: ReadonlySet<number>) => [...keys].map((key) => ({ currencyCode: unconverted.get(key) ?? null, transactions: 1 }));
  const gaps: ConversionGaps = { costTaintedSales: new Set(), counts, openByAsset: new Map(), realizedByAsset: new Map(), taintedSales: new Map() };
  if (unconverted.size === 0) return gaps;

  const replay = replayHoldingTimeline(timeline, method, new Set(unconverted.keys()));
  const addTo = (byAsset: Map<number, Set<number>>, assetKey: number, keys: Iterable<number>) => {
    byAsset.set(assetKey, new Set([...(byAsset.get(assetKey) ?? []), ...keys]));
  };

  for (const [position, sources] of replay.openCostSourceTransactionKeys) {
    const keys = [...sources].filter((key) => unconverted.has(key));
    if (keys.length > 0) addTo(gaps.openByAsset, Number(position.split(':')[1]), keys);
  }

  for (const disposal of replay.disposals) {
    const costKeys = disposal.costSourceTransactionKeys.filter((key) => unconverted.has(key));
    const keys = new Set(costKeys);
    if (costKeys.length > 0) gaps.costTaintedSales.add(disposal.transactionKey);
    if (unconverted.has(disposal.transactionKey)) keys.add(disposal.transactionKey);
    if (keys.size === 0) continue;
    gaps.taintedSales.set(disposal.transactionKey, keys);
    addTo(gaps.realizedByAsset, disposal.financialAssetKey, keys);
  }
  return gaps;
}

/**
 * Each holding's completeness in the viewer's currency. `completeness`: the unconverted buys its
 * open position's cost holds; when not whole, the unrealized gain is null and `averageBuyPrice`
 * (still a number for older clients, mixing currencies) reads as unknown. `realizedCompleteness`:
 * the unconverted trades its sales' gains read; when not whole, `realizedGains` is null.
 */
function attachCostCompleteness(holdings: PortfolioHolding[], gaps: ConversionGaps, currency: string): PortfolioHolding[] {
  return holdings.map((holding) => {
    if (holding.isInvalid) return { ...holding, averageUnitCost: null };
    const completeness = completenessFromCounts(currency, gaps.counts(gaps.openByAsset.get(holding.financialAssetKey) ?? new Set()));
    const realizedCompleteness = completenessFromCounts(currency, gaps.counts(gaps.realizedByAsset.get(holding.financialAssetKey) ?? new Set()));
    const keys = new Set([
      ...(gaps.openByAsset.get(holding.financialAssetKey) ?? []),
      ...(gaps.realizedByAsset.get(holding.financialAssetKey) ?? []),
    ]);
    return {
      ...holding,
      averageUnitCost: completeness.isComplete ? holding.averageBuyPrice : null,
      completeness,
      gainsCompleteness: completenessFromCounts(currency, gaps.counts(keys)),
      realizedCompleteness,
      ...(completeness.isComplete ? {} : { unrealizedGains: null, unrealizedGainsPercentage: null }),
      ...(realizedCompleteness.isComplete ? {} : { realizedGains: null }),
    };
  });
}

/**
 * Converts a transaction's fee into the currency its gains are counted in: the appuser
 * currency when the row carries appuser amounts, otherwise the settlement currency.
 */
async function convertFeeToAccountingCurrency(row: Record<string, unknown>, db: Kysely<SqlDatabase>): Promise<FeeConversion> {
  if (String(row['financial_asset_type_name']) === 'Savings Certificate') return { amount: 0 };
  const fee = Math.abs(Number(row['fee_amount'] ?? 0));
  if (!fee) return { amount: 0 };
  const feeCode = row['fee_currency_code'] as string | undefined;
  if (!feeCode) return { reason: 'non-zero fee without a fee currency' };
  const usesAppuserAmount = Number(row['financial_transaction_type_key']) === FINANCIAL_TRANSACTION_TYPES.SELL
    ? row['appuser_settlement_amount'] != null
    : row['appuser_unit_amount'] != null;
  const accountingCode = usesAppuserAmount
    ? row['appuser_currency_code'] as string | undefined
    : row['settlement_currency_code'] as string | undefined;
  if (!accountingCode) return { reason: 'accounting currency could not be resolved' };
  if (feeCode === accountingCode) return { amount: fee };

  const settlementCode = row['settlement_currency_code'] as string | undefined;
  const appuserRateValue = row['appuser_currency_exchange_rate'];
  const missingStoredRate = (from: string | undefined) => ({ reason: `missing transaction-time exchange rate from ${from ?? 'unknown'} to ${accountingCode}` });
  if (feeCode === settlementCode) {
    if (!isValidFeeExchangeRate(appuserRateValue)) return missingStoredRate(settlementCode);
    return { amount: fee * Number(appuserRateValue) };
  }
  const originalCode = row['original_currency_code'] as string | undefined;
  if (feeCode === originalCode) {
    const settlementRateValue = row['settlement_exchange_rate'];
    if (!isValidFeeExchangeRate(settlementRateValue)) return missingStoredRate(originalCode);
    if (settlementCode === accountingCode) return { amount: fee * Number(settlementRateValue) };
    if (!isValidFeeExchangeRate(appuserRateValue)) return missingStoredRate(settlementCode);
    return { amount: fee * Number(settlementRateValue) * Number(appuserRateValue) };
  }
  const rateRow = await db
    .selectFrom('exchange_rate')
    .select('rate')
    .where('from_currency_key', '=', Number(row['fee_currency_key']))
    .where('to_currency_key', '=', Number(usesAppuserAmount ? row['appuser_currency_key'] : row['settlement_currency_key']))
    .where('date', '<=', new Date(String(row['transaction_date'])))
    .orderBy('date', 'desc')
    .limit(1)
    .executeTakeFirst() as undefined | { rate?: number | string };
  if (!isValidFeeExchangeRate(rateRow?.rate)) return { reason: `missing historical exchange rate from ${feeCode} to ${accountingCode}` };
  return { amount: fee * Number(rateRow?.rate) };
}

function getFeeConversionIncompleteAssetKeys(transactionRows: Record<string, unknown>[]): number[] {
  return [...new Set(
    transactionRows.filter((row) => row['fee_conversion_incomplete'] === true).map((row) => Number(row['financial_asset_key'])),
  )].toSorted((a, b) => a - b);
}

/**
 * Which stored amount a trade or dividend is read at for a viewer whose currency is
 * `viewerCurrencyKey`, and the currency that amount is in. One already in the viewer's currency
 * when there is one (exact, no conversion), else its settlement amount, converted once. The amount
 * stored in its member's currency is read only when the settlement amount is missing, or when the
 * settlement records no currency and the member amount does. Dividend income, the investment cash
 * flows' dividends and the holding totals all read it, so they agree. The query joins `ft`
 * (financial_transaction), `au` (its member), `member_c` (the member's currency) and
 * `settlement_c` (the settlement currency). The key is inlined (not bound) so a select and a
 * group-by repeat the same text.
 */
function viewerSourceAmount(viewerCurrencyKey: number) {
  const viewerKey = sql.raw(currencyKeySql(viewerCurrencyKey));
  const fromSettlement = sql<boolean>`(CASE
    WHEN ft.settlement_amount IS NOT NULL AND ft.settlement_currency_key = ${viewerKey} THEN TRUE
    WHEN ft.appuser_settlement_amount IS NOT NULL AND au.currency_key = ${viewerKey} THEN FALSE
    ELSE ft.settlement_amount IS NOT NULL AND (ft.settlement_currency_key IS NOT NULL OR ft.appuser_settlement_amount IS NULL)
  END)`;
  return {
    amount: sql<null | string>`CASE WHEN ${fromSettlement} THEN ft.settlement_amount ELSE ft.appuser_settlement_amount END`,
    currencyCode: sql<null | string>`CASE WHEN ${fromSettlement} THEN settlement_c.code ELSE member_c.code END`,
    /** True when the amount read is the settlement one (with its unit amount), else the member's. */
    fromSettlement,
  };
}

/** Marks every holding of an asset that has a fee we could not convert. */
function flagIncompleteFeeConversions(holdings: PortfolioHolding[], transactionRows: Record<string, unknown>[]): PortfolioHolding[] {
  const assetKeys = new Set(getFeeConversionIncompleteAssetKeys(transactionRows));
  if (assetKeys.size === 0) return holdings;
  return holdings.map((holding) => (assetKeys.has(holding.financialAssetKey) ? { ...holding, feeConversionIncomplete: true } : holding));
}

/** The traded assets whose symbol a market-data provider last answered it does not know. */
function getUnknownSymbolAssetKeys(transactionRows: Record<string, unknown>[]): Set<number> {
  return new Set(transactionRows.filter((row) => row['financial_asset_symbol_not_found_at'] != null).map((row) => Number(row['financial_asset_key'])));
}

function isValidFeeExchangeRate(rate: unknown): boolean {
  if (rate == null) return false;
  const value = Number(rate);
  return Number.isFinite(value) && value > 0;
}

export default new PortfolioHoldingsService();
