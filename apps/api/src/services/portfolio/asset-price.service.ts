import { wrap } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { subDays } from 'date-fns';
import { sql } from 'kysely';

import { DI } from '@app/database/di';
import { anyOf, sqlQuery, toDate } from '@app/database/sql';
import { type MarketDataProviderId, PRICE_PROVIDER_IDS } from '@config/market-data-providers';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetPrice } from '@entity/FinancialAssetPrice';
import { isMarketDataNotFound } from '@service/market-data/errors';
import type { MarketQuote } from '@service/market-data/providers/types';
import { marketData, type MarketDataAnswer } from '@service/market-data/registry';
import logger from '@utils/logger';

import { isBackingOffUnknownSymbol } from './unknown-symbol-backoff';

export interface EffectivePrice {
  date: Date;
  price: number;
  /** For a market price, the provider that supplied it when recorded; null for a manual price. */
  provider?: MarketDataProviderId | null;
  source: 'manual' | 'market';
}

/** `numeric` comes back as a number (`connectDatabase` installs that parser). */
interface PriceRow {
  date: Date | string;
  financial_asset_key: number;
  price: number;
  source?: null | string;
}

/** The provider recorded on a stored price, when it is one this server knows. */
export const priceProvider = (source: unknown): MarketDataProviderId | null => (PRICE_PROVIDER_IDS.find((id) => id === source) ?? null);

/** `YYYY-MM-DD` of a stored price date, in UTC. */
export const priceDay = (date: Date | string): string => toDate(date).toISOString().slice(0, 10);

/**
 * The newer of a market price and a household override for the same asset. Days are compared,
 * not instants: a market quote is stamped with its trading time and an override with 00:00 UTC,
 * and on the same day the override wins.
 */
export function pickNewerPrice(market: EffectivePrice | undefined, override: EffectivePrice | undefined): EffectivePrice | undefined {
  if (!override) return market;
  if (!market) return override;
  return priceDay(override.date) >= priceDay(market.date) ? override : market;
}

function mergePrices(marketRows: readonly PriceRow[], overrideRows: readonly PriceRow[]): Map<number, EffectivePrice> {
  const toPrice = (row: PriceRow, source: EffectivePrice['source']): EffectivePrice => ({
    date: toDate(row.date),
    price: row.price,
    provider: source === 'market' ? priceProvider(row.source) : null,
    source,
  });
  const merged = new Map<number, EffectivePrice>(marketRows.map((row) => [row.financial_asset_key, toPrice(row, 'market')]));
  for (const row of overrideRows) {
    const assetKey = row.financial_asset_key;
    const newer = pickNewerPrice(merged.get(assetKey), toPrice(row, 'manual'));
    if (newer) merged.set(assetKey, newer);
  }
  return merged;
}

/**
 * Stored asset prices, and fetching new ones through the market-data registry.
 */
class AssetPriceService {

  /**
   * Each requested asset's latest market price, or for `tenantKey` the
   * newer of that and the household's latest live override (`pickNewerPrice`). `em` defaults to
   * the request's.
   */
  async getCurrentAssetPrices(assetKeys: readonly number[], tenantKey?: number, em: EntityManager = DI.em): Promise<
    {
      date: Date;
      financial_asset_key: number;
      price: number;
      /** `manual` when the household's override is the current price. */
      source: EffectivePrice['source'];
    }[]
  > {
    const uniqueKeys = [...new Set(assetKeys)];
    if (uniqueKeys.length === 0) return [];
    // One index lookup per holding. DISTINCT ON would read every historical quote before
    // discarding all but the latest, even with an index on (financial_asset_key, date).
    const { rows: marketPrices } = await sql<PriceRow>`
      select held.financial_asset_key, latest.date, latest.price
      from unnest(${uniqueKeys}::int[]) as held(financial_asset_key)
      cross join lateral (
        select date, price from financial_asset_price
        where financial_asset_key = held.financial_asset_key
        order by date desc
        limit 1
      ) latest
      order by held.financial_asset_key`.execute(sqlQuery(em));
    const overrides = tenantKey === undefined ? [] : await this.latestOverrides(tenantKey, uniqueKeys, undefined, em);
    return [...mergePrices(marketPrices, overrides).entries()].map(([financialAssetKey, price]) => ({
      date: price.date,
      financial_asset_key: financialAssetKey,
      price: price.price,
      source: price.source,
    }));
  }

  /**
   * Each asset's price as it stood at `through` (inclusive): the latest market price on or before
   * it, or for `tenantKey` the newer of that and the household's latest live override on or before
   * it. Assets with neither are absent.
   */
  async getPricesAsOf(assetKeys: readonly number[], through: Date, tenantKey?: number): Promise<Map<number, EffectivePrice>> {
    const uniqueKeys = [...new Set(assetKeys)];
    if (uniqueKeys.length === 0) return new Map();
    const marketPrices = (await sqlQuery(DI.em)
      .selectFrom('financial_asset_price')
      .distinctOn('financial_asset_key')
      .select(['financial_asset_key', 'date', 'price', 'source'])
      .where(anyOf('financial_asset_key', uniqueKeys))
      .where('date', '<=', through)
      .orderBy('financial_asset_key')
      .orderBy('date', 'desc')
      .execute()) as PriceRow[];
    const overrides = tenantKey === undefined ? [] : await this.latestOverrides(tenantKey, uniqueKeys, through);
    return mergePrices(marketPrices, overrides);
  }

  /** The household's latest live override per requested asset, optionally through a date. */
  private async latestOverrides(tenantKey: number, assetKeys: readonly number[], through?: Date, em: EntityManager = DI.em): Promise<PriceRow[]> {
    // Raw SQL bypasses the tenant filter: the tenant and soft-delete predicates are explicit.
    return (await sqlQuery(em)
      .selectFrom('financial_asset_price_override')
      .distinctOn('financial_asset_key')
      .select(['financial_asset_key', 'date', 'price'])
      .where('tenant_key', '=', tenantKey)
      .where('deleted_at', 'is', null)
      .where(anyOf('financial_asset_key', assetKeys))
      .$if(through !== undefined, (query) => query.where('date', '<=', through))
      .orderBy('financial_asset_key')
      .orderBy('date', 'desc')
      .execute()) as PriceRow[];
  }

  /**
   * Check if asset has recent price data
   * @param financialAsset - Financial asset entity
   * @param daysThreshold - Number of days to look back (default: 5)
   * @returns True if recent price exists
   */
  async hasRecentAssetPrice(financialAsset: FinancialAsset, daysThreshold = 5): Promise<boolean> {
    const recentPrice = await DI.em.findOne(FinancialAssetPrice, {
      date: {
        $gte: subDays(new Date(), daysThreshold),
      },
      financialAssetKey: financialAsset,
    });
    return !!recentPrice;
  }

  /**
   * Return the set of financial asset keys that already have a price within the given window.
   * Used to skip assets that don't need refreshing, in a single query rather than one per asset.
   * @param days - Freshness window in days (default: 1)
   */
  async getRecentlyPricedAssetKeys(days = 1): Promise<Set<number>> {
    const rows = await sqlQuery(DI.em)
      .selectFrom('financial_asset_price')
      .select('financial_asset_key')
      .distinct()
      .where('date', '>=', subDays(new Date(), days))
      .execute();
    return new Set(rows.map((row) => row.financial_asset_key as number));
  }

  /**
   * Fetch the asset's latest price from the market-data registry and save it, with the provider
   * that supplied it as its `source`.
   * Returns null (rather than persisting a NULL price, which violates the not-null constraint)
   * when no provider has a usable price/timestamp for the symbol, or none knows the symbol at all
   * (delisted, renamed, mistyped): the asset keeps its last stored price, and a warning names it.
   * Any other provider failure is thrown, so an outage stays visible.
   *
   * A symbol no provider knows is marked (`symbolNotFoundAt`) and, unless `force` is set (a
   * member's own action on the asset), not asked for again during the back-off
   * (`unknown-symbol-backoff.ts`): this returns null at once. Only an answer moves the mark: a quote
   * clears it and a not-found sets it to now; a failure leaves it as it was.
   * @param financialAsset - Financial asset entity
   * @returns Saved asset price entity, or null when the provider returned no usable price
   */
  async fetchAndSaveAssetPrice(financialAsset: FinancialAsset, options: { force?: boolean } = {}): Promise<FinancialAssetPrice | null> {
    if (options.force !== true && isBackingOffUnknownSymbol(financialAsset)) return null;
    let answer: MarketDataAnswer<MarketQuote>;
    try {
      answer = await marketData().quote(financialAsset.symbol);
    } catch (error) {
      if (!isMarketDataNotFound(error)) throw error;
      logger.warn({ financialAssetKey: financialAsset.financialAssetKey, symbol: financialAsset.symbol }, 'No market-data provider knows this symbol; its last stored price stands');
      await this.writeSymbolNotFound(financialAsset, new Date());
      return null;
    }
    if (financialAsset.symbolNotFoundAt != null) await this.writeSymbolNotFound(financialAsset, null);
    const { provider, value: quote } = answer;
    // A provider can omit or null `close`/`timestamp`/`volume` for thinly-traded or delisted
    // symbols (EODHD's own types claim they are always numbers) — widen to `unknown` so these
    // defensive checks are real guards rather than lint-flagged dead conditions.
    const close: unknown = quote.close;
    const timestamp: unknown = quote.timestamp;
    const volume: unknown = quote.volume;
    const price = Number(close);
    if (close === null || close === undefined || !Number.isFinite(price)) {
      return null;
    }
    const seconds = typeof timestamp === 'number' || (typeof timestamp === 'string' && timestamp.trim() !== '')
      ? Number(timestamp)
      : Number.NaN;
    const date = new Date(seconds * 1000);
    if (!Number.isFinite(date.getTime())) return null;
    return DI.em.upsert(FinancialAssetPrice, {
      date,
      financialAssetKey: financialAsset,
      price,
      source: provider,
      volume: Number.isFinite(Number(volume)) ? Number(volume) : 0,
    });
  }

  /**
   * Ensure asset has recent price, fetching from the market-data providers if needed.
   *
   * `userAction` is for a member's own action on the asset (adding or editing a trade in it, or
   * importing trades in it): a symbol no provider knew is asked for again now, whatever the
   * back-off, so one that is known again is priced at once. Never set it from a read.
   * @param financialAsset - Financial asset entity
   * @param daysThreshold - Number of days to consider "recent"
   */
  async ensureRecentAssetPrice(financialAsset: FinancialAsset, daysThreshold = 5, options: { userAction?: boolean } = {}): Promise<void> {
    if (options.userAction === true && financialAsset.symbolNotFoundAt != null) {
      await this.fetchAndSaveAssetPrice(financialAsset, { force: true });
      return;
    }
    const hasRecent = await this.hasRecentAssetPrice(financialAsset, daysThreshold);
    if (!hasRecent) {
      await this.fetchAndSaveAssetPrice(financialAsset);
    }
  }

  /**
   * Asks again now for each of these assets whose symbol no provider knew (a member imported trades
   * in them), once each. A not-found is an answer, so the next asset is asked; any other provider
   * failure (a rate limit, a timeout, an outage) stops the round there, as the next call would most
   * likely fail the same way. It is logged, and leaves the mark of every asset not asked as it was.
   */
  async reaskUnknownSymbols(financialAssetKeys: readonly number[]): Promise<void> {
    if (financialAssetKeys.length === 0) return;
    const assets = await DI.em.find(FinancialAsset, { financialAssetKey: { $in: [...new Set(financialAssetKeys)] }, symbolNotFoundAt: { $ne: null } }, { orderBy: { financialAssetKey: 'asc' } });
    for (const [index, asset] of assets.entries()) {
      try {
        await this.fetchAndSaveAssetPrice(asset, { force: true });
      } catch (error) {
        logger.warn({ error, financialAssetKey: asset.financialAssetKey, notAsked: assets.length - index - 1, symbol: asset.symbol }, 'Could not ask the market-data providers again for an imported symbol; the rest wait for the weekly retry');
        return;
      }
    }
  }

  /**
   * Writes the asset's not-found mark at once, whatever entity manager holds the asset (the price
   * jobs never flush), and sets it on the asset as that manager's saved copy too. That manager's
   * next flush then sees no change to the mark, so it never writes the value back over a newer
   * one (another household's trade clearing it), and still writes any other change pending on the
   * asset. Reloading the asset instead would throw those changes away.
   */
  private async writeSymbolNotFound(financialAsset: FinancialAsset, at: Date | null): Promise<void> {
    await DI.em.nativeUpdate(FinancialAsset, { financialAssetKey: financialAsset.financialAssetKey }, { symbolNotFoundAt: at });
    financialAsset.symbolNotFoundAt = at;
    const holder = wrap(financialAsset, true).__em;
    const saved = holder?.getUnitOfWork().getOriginalEntityData(financialAsset);
    if (holder && saved) saved.symbolNotFoundAt = holder.getComparator().prepareEntity(financialAsset).symbolNotFoundAt;
  }

  /**
   * Get historical prices for performance calculation
   * @param appuserKey - User identifier
   * @param fromDate - Optional start date filter
   * @returns Array of historical price data
   */
  async getHistoricalPrices(
    appuserKey: string,
    fromDate?: Date,
  ): Promise<
    {
      date: Date;
      financial_asset_key: number;
      price: number;
      quantity: number;
    }[]
  > {
    const rows = await sqlQuery(DI.em)
      .selectFrom('financial_asset_price as fap')
      .innerJoin('financial_transaction as ft', 'fap.financial_asset_key', 'ft.financial_asset_key')
      .select(['fap.financial_asset_key', 'fap.date', 'fap.price', 'ft.quantity'])
      .where('ft.appuser_key', '=', appuserKey)
      .$if(Boolean(fromDate), (query) => query.where('fap.date', '>=', fromDate))
      .orderBy('fap.date', 'asc')
      .execute();
    return rows.map((row) => ({
      date: toDate(row.date as Date | string),
      financial_asset_key: row.financial_asset_key as number,
      price: row.price as number,
      quantity: row.quantity as number,
    }));
  }
  /**
   * Fetch historical prices for an index/benchmark from the market-data providers
   * @param symbol - Index symbol (e.g., '^GSPC' for S&P 500)
   * @param from - Start date (yyyy-MM-dd)
   * @param to - End date (yyyy-MM-dd)
   * @returns Array of date/value pairs
   */
  async getBenchmarkHistoricalPrices(
    symbol: string,
    from: string,
    to: string,
  ): Promise<{ date: string; value: number }[]> {
    try {
      // The caret form (^GSPC) is the registry's index symbol; each provider translates it to
      // its own (EODHD's GSPC.INDX, Stooq's ^spx).
      const { value: rows } = await marketData().dailyHistory(symbol, { from, to });
      return rows
        .filter((row) => typeof row.date === 'string' && typeof row.close === 'number')
        .map((row) => ({ date: row.date, value: row.close }))
        .sort((a, b) => a.date.localeCompare(b.date));
    } catch {
      return [];
    }
  }
}

export default new AssetPriceService();
