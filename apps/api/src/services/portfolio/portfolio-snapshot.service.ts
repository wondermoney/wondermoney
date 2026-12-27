import type { EntityManager } from '@mikro-orm/postgresql';
import { isAfter } from 'date-fns';
import { sql } from 'kysely';

import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import { DI } from '@app/database/di';
import { anyOf, sqlQuery } from '@app/database/sql';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FinancialAsset } from '@entity/FinancialAsset';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { ECB_CURRENCIES } from '@service/market-data/ecb-reference-rates';
import { firstTradeDay, holdsUnpricedTypes, PortfolioValuation } from '@service/portfolio/portfolio-daily-valuation';
import { MIN_PORTFOLIO_DATE } from '@service/portfolio/portfolio-date-bounds';
import type { PortfolioSnapshotValue } from '@service/portfolio/portfolio-history-currency';
import type { HoldingTimelineItem } from '@service/portfolio/portfolio-holdings.utils';

/**
 * How long the nightly update waits for a portfolio's snapshot lock. A rebuild left holding it in
 * a transaction nobody closes would otherwise stall the job's whole page until the job expires.
 */
const NIGHTLY_SNAPSHOT_LOCK_TIMEOUT_MS = 30_000;

/** Postgres's `lock_not_available`: a lock wait ran past `lock_timeout`. */
const LOCK_NOT_AVAILABLE = '55P03';

/**
 * Rows a rebuild inserts per statement batch. The rows go in with `insertMany`, outside the unit
 * of work, so a long history never sits in the identity map waiting for one flush.
 */
export const SNAPSHOT_WRITE_CHUNK = 1_000;

type SnapshotFigures = Pick<PortfolioSnapshot, 'appuserCurrencyCostBasis' | 'appuserCurrencyTotalValue' | 'costBasis' | 'isPartlyPriced' | 'totalValue'>;

/** A day whose value is unknown: no figure at all, never zero. */
const NO_FIGURES: SnapshotFigures = { appuserCurrencyCostBasis: undefined, appuserCurrencyTotalValue: undefined, costBasis: undefined, isPartlyPriced: undefined, totalValue: undefined };

interface ValuedDay {
  day: Date;
  figures: SnapshotFigures;
  /** Something is held and none of it has a value: no price, or no exchange rate, by that day. */
  isUnknown: boolean;
  /** The rates a holding lacks by that day, and the figure each leaves it out of. */
  missingRates: { figure: 'appuserCurrencyTotalValue' | 'totalValue'; from: string; to: string }[];
}

/**
 * Service for managing portfolio snapshots (daily value records)
 */
class PortfolioSnapshotService {
  /**
   * Rebuilds a portfolio's daily snapshots from `fromDate` (default: its first trade) to `toDate`
   * (default: today). `em` defaults to the request's; code that runs outside one (a seeder under
   * the MikroORM CLI, which sets no `DI.em`) passes its own.
   *
   * Rebuilds of one portfolio take turns: each holds the portfolio's snapshot lock from reading
   * the trades to committing the rows, so one that waited reads every trade committed before it
   * and is the last to write. Without it, a rebuild that read before a trade change committed
   * could write after that change's own rebuild and leave it out of the history. Inside a caller's
   * transaction the lock lasts until that transaction ends; other portfolios never wait.
   *
   * The rebuild reads in a cleared fork, and when its transaction ends MikroORM merges what it read
   * (the portfolio, its owner, trades, assets, currencies) back over the same entities in `em`: a
   * caller flushes its pending changes to those entities before calling, or they are overwritten.
   */
  async backfillSnapshotsForPortfolio(portfolioId: number, fromDate?: Date, toDate?: Date, em: EntityManager = DI.em): Promise<void> {
    // `clear: true`: the fork reads the trades again instead of reusing copies the caller's
    // EntityManager loaded before another change committed.
    await em.transactional(async (tx) => {
      await this.takeSnapshotTurn(tx, portfolioId);
      // A full rebuild replaces the whole history, so it also drops days before the first one a
      // history can have, written before rebuilds started there.
      if (fromDate === undefined) {
        await tx.nativeDelete(PortfolioSnapshot, { portfolioKey: { portfolioKey: portfolioId }, snapshotDate: { $lt: MIN_PORTFOLIO_DATE } });
      }
      const plan = await this.computeSnapshotsForPortfolio(portfolioId, fromDate, toDate, tx);
      if (!plan) return;
      const { endDate, snapshots, startDate } = plan;

      await tx.nativeDelete(PortfolioSnapshot, {
        portfolioKey: { portfolioKey: portfolioId },
        snapshotDate: { $gte: startDate, $lte: endDate },
      });

      for (let index = 0; index < snapshots.length; index += SNAPSHOT_WRITE_CHUNK) {
        await tx.insertMany(snapshots.slice(index, index + SNAPSHOT_WRITE_CHUNK));
      }
    }, { clear: true });
  }

  /**
   * The daily snapshots a backfill would write, without writing them: every day from `fromDate`
   * (default: the first trade) to `toDate` (default: today), none before the first trade.
   *
   * A day on which nothing is held any more is worth zero, and is written so. A day on which
   * something is held but nothing held has a value (no price or exchange rate yet) is unknown,
   * never zero: once the portfolio had a known value, zero included, it gets a row with no value,
   * so readers that carry the latest value forward stop there; before that it gets no row.
   *
   * It throws, so nothing is written, when the rates a stored value needs are gone
   * (`assertRatesLoaded`).
   *
   * A portfolio with savings certificates or cash always starts at its first trade: rebuilds used
   * to leave both out, and rows kept from then would show a false jump at `fromDate`.
   *
   * It never starts before `MIN_PORTFOLIO_DATE`: a trade or price stored before the validators refused earlier
   * dates counts from that day, as if made on it. Reads stored
   * prices and exchange rates only; it never calls the market-data provider. Null when the range
   * is empty. `em` as for `backfillSnapshotsForPortfolio`.
   */
  async computeSnapshotsForPortfolio(portfolioId: number, fromDate?: Date, toDate?: Date, em: EntityManager = DI.em): Promise<null | { endDate: Date; snapshots: PortfolioSnapshot[]; startDate: Date }> {
    const portfolio = await this.getPortfolio(em, portfolioId);
    const today = startOfUtcDay(new Date());
    const endDate = startOfUtcDay(toDate ?? today);

    const timeline = await this.loadTimeline(em, portfolio, portfolio.portfolioOwnerAppuserKey.currencyKey);
    const firstDay = firstTradeDay(timeline);
    const requestedStart = startOfUtcDay(fromDate ?? firstDay ?? today);
    const wholeStart = firstDay && holdsUnpricedTypes(timeline) && isAfter(requestedStart, firstDay) ? firstDay : requestedStart;
    // Trades and prices before it still count: the valuation applies them all on its first day.
    const startDate = isAfter(MIN_PORTFOLIO_DATE, wholeStart) ? new Date(MIN_PORTFOLIO_DATE) : wholeStart;
    if (isAfter(startDate, endDate)) return null;

    const snapshots: PortfolioSnapshot[] = [];
    const firstValued = firstDay && isAfter(firstDay, startDate) ? firstDay : startDate;
    if (!firstDay || isAfter(firstValued, endDate)) return { endDate, snapshots, startDate };

    const days = await this.valueDays(em, portfolio, timeline, firstValued, endDate);
    await this.assertRatesLoaded(em, portfolio, days);
    let known: boolean | undefined;
    for (const { day, figures, isUnknown } of days) {
      if (!isUnknown) known = true;
      else known ??= await this.wasKnownBefore(em, portfolio, timeline, firstValued);
      if (!known) continue;
      snapshots.push(Object.assign(new PortfolioSnapshot(), {
        appuserCurrencyKey: portfolio.portfolioOwnerAppuserKey.currencyKey,
        currencyKey: portfolio.currencyKey,
        portfolioKey: portfolio,
        snapshotDate: day,
        ...(isUnknown ? NO_FIGURES : figures),
      }));
    }
    return { endDate, snapshots, startDate };
  }

  /**
   * Throws, so nothing is written, when `days` lack a rate and would take a stored value away: any
   * missing rate between the portfolio's currency and its owner's, or a rate the ECB publishes of
   * which none is stored at all (the feed has not loaded). Rates that only start later leave the
   * days before them without that holding's value.
   */
  private async assertRatesLoaded(em: EntityManager, portfolio: Portfolio, days: ValuedDay[]): Promise<void> {
    const incomplete = days.filter(({ missingRates }) => missingRates.length > 0);
    if (incomplete.length === 0) return;
    const rows = await em.find(PortfolioSnapshot, { deletedAt: undefined, portfolioKey: { portfolioKey: portfolio.portfolioKey }, snapshotDate: { $gte: incomplete[0]?.day, $lte: incomplete.at(-1)?.day } }, { disableIdentityMap: true });
    const stored = new Map(rows.map((row) => [row.snapshotDate.getTime(), row]));
    const own = new Set([portfolio.currencyKey.code, portfolio.portfolioOwnerAppuserKey.currencyKey.code]);
    const loaded = new Map<string, boolean>();
    for (const { day, figures, missingRates } of incomplete) {
      for (const { figure, from, to } of missingRates) {
        const value = stored.get(day.getTime())?.[figure];
        if (!value) continue;
        const pair = `${from} to ${to}`;
        if (!own.has(from)) {
          if (value === figures[figure] || !ECB_CURRENCIES.has(from) || !ECB_CURRENCIES.has(to)) continue;
          if (!loaded.has(pair)) loaded.set(pair, await em.count(ExchangeRate, { fromCurrency: { code: from }, toCurrency: { code: to } }) > 0);
          if (loaded.get(pair)) continue;
        }
        throw new Error(`Missing exchange rate for ${pair} on ${day.toISOString()}: the stored history of portfolio ${portfolio.portfolioKey} is kept`);
      }
    }
  }

  private async getPortfolio(em: EntityManager, portfolioId: number): Promise<Portfolio> {
    const portfolio = await em.findOne(
      Portfolio,
      { portfolioKey: portfolioId },
      { populate: ['portfolioOwnerAppuserKey.currencyKey', 'currencyKey', 'tenantKey'] },
    );

    if (!portfolio) throw new Error(`Portfolio ${portfolioId} not found`);
    return portfolio;
  }

  private async loadTimeline(em: EntityManager, portfolio: Portfolio, currency: Currency): Promise<HoldingTimelineItem[]> {
    const { default: portfolioHoldingsService } = await import('./portfolio-holdings.service');
    return portfolioHoldingsService.getPortfolioTimeline(portfolio, { code: currency.code, currencyKey: currency.currencyKey }, em);
  }

  private loadValuation(em: EntityManager, portfolio: Portfolio, currency: Currency, timeline: HoldingTimelineItem[], from: Date, to: Date): Promise<PortfolioValuation> {
    return PortfolioValuation.load(em, { currencyCode: currency.code, from, method: portfolio.costBasisMethod, tenantKey: portfolio.tenantKey.tenantKey, timeline, to });
  }

  /** The figures of a snapshot on each day of the range, for the nightly update and the rebuilds alike. */
  private async valueDays(em: EntityManager, portfolio: Portfolio, timeline: HoldingTimelineItem[], from: Date, to: Date): Promise<ValuedDay[]> {
    const ownerCurrency = portfolio.portfolioOwnerAppuserKey.currencyKey;
    const owner = await this.loadValuation(em, portfolio, ownerCurrency, timeline, from, to);
    // Valued in its own currency from the same trades, not converted back from the owner's: two
    // conversions would lose what the rates' round trip loses.
    const own = portfolio.currencyKey.currencyKey === ownerCurrency.currencyKey
      ? null
      : await this.loadValuation(em, portfolio, portfolio.currencyKey, await this.loadTimeline(em, portfolio, portfolio.currencyKey), from, to);

    const days: ValuedDay[] = [];
    for (let day = from; !isAfter(day, to); day = addUtcDays(day, 1)) {
      const ownerWorth = owner.worthOn(day);
      const worth = own?.worthOn(day) ?? ownerWorth;
      // A holding with no rate to the portfolio's currency leaves only that currency's total unknown.
      const isComplete = worth.valued === ownerWorth.valued;
      days.push({
        day,
        figures: {
          appuserCurrencyCostBasis: ownerWorth.costBasis,
          appuserCurrencyTotalValue: ownerWorth.totalValue,
          costBasis: isComplete ? worth.costBasis : undefined,
          // The portfolio's own total, when there is one, leaves out the same holdings.
          isPartlyPriced: ownerWorth.unvalued > 0,
          totalValue: isComplete ? worth.totalValue : undefined,
        },
        isUnknown: ownerWorth.valued === 0 && ownerWorth.unvalued > 0,
        missingRates: [
          ...ownerWorth.missingRates.map((from) => ({ figure: 'appuserCurrencyTotalValue' as const, from, to: ownerCurrency.code })),
          ...(own ? worth.missingRates : []).map((from) => ({ figure: 'totalValue' as const, from, to: portfolio.currencyKey.code })),
        ],
      });
    }
    return days;
  }

  /**
   * Whether the portfolio had a known value, zero included, on some day before `day`. If so, a day
   * on which nothing held has a value gets a row that says so, or readers would carry the last
   * value over it. A rebuild does not mark a portfolio that never had one.
   */
  private async wasKnownBefore(em: EntityManager, portfolio: Portfolio, timeline: HoldingTimelineItem[], day: Date): Promise<boolean> {
    const portfolioKey = { portfolioKey: portfolio.portfolioKey };
    const before = { deletedAt: undefined, portfolioKey, snapshotDate: { $lt: day } };
    const previous = await em.findOne(PortfolioSnapshot, before, { orderBy: { snapshotDate: 'desc' } });
    if (!previous) return false;
    if ((previous.appuserCurrencyTotalValue ?? previous.totalValue ?? 0) !== 0) return true;
    if (await em.count(PortfolioSnapshot, { ...before, $or: [{ appuserCurrencyTotalValue: { $ne: 0 } }, { totalValue: { $ne: 0 } }] }) > 0) return true;

    // The nightly update marks holdings that never had a value too, and used to write them as zero.
    // So a zero or a row with no value is known only when written before the first trade, or when
    // some day since had a value.
    const firstDay = firstTradeDay(timeline);
    if (!firstDay || await em.count(PortfolioSnapshot, { deletedAt: undefined, portfolioKey, snapshotDate: { $lt: firstDay } }) > 0) return true;
    const valuation = await this.loadValuation(em, portfolio, portfolio.portfolioOwnerAppuserKey.currencyKey, timeline, firstDay, day);
    for (let current = firstDay; isAfter(day, current); current = addUtcDays(current, 1)) {
      const { unvalued, valued } = valuation.worthOn(current);
      if (valued > 0 || unvalued === 0) return true;
    }
    return false;
  }

  /**
   * Of each portfolio's days (`yyyy-MM-dd`), those on which its trades and prices don't bear out a
   * value of zero: something was held, and what was held was not priced at nothing. By portfolio key.
   *
   * The portfolios come with their owners' currencies loaded. Those of one household whose owners share
   * a currency are read together.
   */
  async daysWithoutKnownZero(daysByPortfolio: ReadonlyMap<Portfolio, string[]>, em: EntityManager = DI.em): Promise<Map<number, Set<string>>> {
    const unknown = new Map<number, Set<string>>();
    const { default: portfolioHoldingsService } = await import('./portfolio-holdings.service');
    for (const portfolios of Map.groupBy(daysByPortfolio.keys(), (portfolio) => `${portfolio.tenantKey.tenantKey}:${portfolio.portfolioOwnerAppuserKey.currencyKey.currencyKey}`).values()) {
      const [first] = portfolios;
      const days = portfolios.flatMap((portfolio) => daysByPortfolio.get(portfolio) ?? []).toSorted();
      const [from, to] = [days[0], days.at(-1)];
      if (!first || from === undefined || to === undefined) continue;
      const { code, currencyKey } = first.portfolioOwnerAppuserKey.currencyKey;
      const timelines = await portfolioHoldingsService.getPortfolioTimelines(portfolios, { code, currencyKey }, em);
      // One that never traded was empty.
      const traded = portfolios.flatMap((portfolio) => {
        const timeline = timelines.get(portfolio.portfolioKey);
        return timeline ? [{ method: portfolio.costBasisMethod, portfolio, timeline }] : [];
      });
      const valuations = await PortfolioValuation.loadEach(em, { currencyCode: code, from: startOfUtcDay(from), portfolios: traded, tenantKey: first.tenantKey.tenantKey, to: startOfUtcDay(to) });
      for (const [index, { portfolio }] of traded.entries()) {
        unknown.set(portfolio.portfolioKey, new Set((daysByPortfolio.get(portfolio) ?? []).toSorted().filter((day) => {
          const worth = valuations[index]?.worthOn(startOfUtcDay(day));
          return worth && worth.unvalued + worth.valued > 0 && (worth.valued === 0 || worth.totalValue !== 0);
        })));
      }
    }
    return unknown;
  }

  /**
   * `snapshots` without the zeros that versions before 1.38 stored for holdings that never had a price,
   * whose worth is unknown: a rebuilt history has no row on those days either. Such a zero comes before
   * any day with a worth, and the trades and prices don't bear it out ({@link daysWithoutKnownZero}). One
   * whose row says whether it is partly priced is newer, and known.
   */
  async withoutRecordedZeros<T extends PortfolioSnapshotValue & { isPartlyPriced?: boolean | null; portfolioKey: number }>(snapshots: T[], em: EntityManager = DI.em): Promise<T[]> {
    const zeros = Map.groupBy(snapshots.filter((snapshot) => snapshot.value === 0 && snapshot.currencyCode !== null && snapshot.isPartlyPriced == null), (snapshot) => snapshot.portfolioKey);
    if (zeros.size === 0) return snapshots;
    const worths = await sqlQuery(em)
      .selectFrom('portfolio_snapshot')
      .select(['portfolio_key', sql<string>`to_char(min(snapshot_date), 'YYYY-MM-DD')`.as('first_day')])
      .where(anyOf('portfolio_key', [...zeros.keys()]))
      .where('deleted_at', 'is', null)
      .where(sql<boolean>`coalesce(appuser_currency_total_value, total_value) <> 0`)
      .groupBy('portfolio_key')
      .execute() as { first_day: string; portfolio_key: number }[];
    const firstWorth = new Map(worths.map((row) => [row.portfolio_key, row.first_day]));
    const suspects = new Map([...zeros].flatMap(([portfolioKey, rows]) => {
      const firstDay = firstWorth.get(portfolioKey);
      const days = rows.map(({ date }) => date).filter((date) => firstDay === undefined || date < firstDay);
      return days.length > 0 ? [[portfolioKey, days] as const] : [];
    }));
    if (suspects.size === 0) return snapshots;
    const portfolios = await em.find(Portfolio, { portfolioKey: { $in: [...suspects.keys()] } }, { populate: ['portfolioOwnerAppuserKey.currencyKey'] });
    const unknown = await this.daysWithoutKnownZero(new Map(portfolios.map((portfolio) => [portfolio, suspects.get(portfolio.portfolioKey) ?? []])), em);
    return snapshots.filter((snapshot) => !(snapshot.value === 0 && snapshot.isPartlyPriced == null && unknown.get(snapshot.portfolioKey)?.has(snapshot.date)));
  }

  /**
   * Waits for the portfolio's snapshot lock and holds it until `tx`'s transaction ends. Every
   * write of a portfolio's snapshots takes it before reading the trades it values.
   */
  private async takeSnapshotTurn(tx: EntityManager, portfolioId: number): Promise<void> {
    await tx.getConnection().execute(
      'select pg_advisory_xact_lock(?, ?)',
      [ADVISORY_LOCK_NAMESPACE.PORTFOLIO_SNAPSHOTS, portfolioId],
      'run',
      tx.getTransactionContext(),
    );
  }

  /**
   * Ensure all assets in a portfolio have fresh prices
   */
  private async ensureFreshPricesForPortfolio(portfolioId: number): Promise<void> {
    // Get distinct assets in this portfolio
    const assets = (await sqlQuery(DI.em)
      .selectFrom('financial_transaction')
      .select('financial_asset_key')
      .distinct()
      .where('portfolio_key', '=', portfolioId)
      .where('financial_transaction_type_key', 'in', [
        FINANCIAL_TRANSACTION_TYPES.BUY,
        FINANCIAL_TRANSACTION_TYPES.SELL,
      ])
      .execute()) as { financial_asset_key: number }[];

    // Fetch fresh prices for each asset
    for (const { financial_asset_key } of assets) {
      const financialAsset = await DI.em.findOne(FinancialAsset, { financialAssetKey: financial_asset_key });
      if (financialAsset) {
        const { default: assetPriceService } = await import('./asset-price.service');
        await assetPriceService.ensureRecentAssetPrice(financialAsset, 1); // 1 day threshold for snapshots
      }
    }
  }

  /**
   * Writes today's snapshot of a portfolio, valued as a rebuild values it: the nightly job's update.
   *
   * Stale market prices are fetched first, outside any lock, so a slow provider never holds up
   * the portfolio's rebuilds. Then, like `backfillSnapshotsForPortfolio`, it takes the
   * portfolio's snapshot lock and reads the trades, values them and writes the row in one
   * transaction. A rebuild that holds the lock finishes first, and this update reads its trade
   * change; a rebuild that starts meanwhile waits, then rewrites today's row. Without the lock
   * both could write today's row at once: a duplicate-key failure, or a row valued from trades
   * read before a change committed.
   *
   * It waits at most `lockTimeoutMs` for the lock (rebuilds wait as long as it takes), then fails
   * this portfolio alone with an error that says so; the job goes on to the next one.
   *
   * Every read inside goes through the transaction. The cleared fork's reads are merged back into
   * `DI.em` when it commits, as for a rebuild.
   */
  async updateSnapshotForToday(portfolioId: number, lockTimeoutMs = NIGHTLY_SNAPSHOT_LOCK_TIMEOUT_MS): Promise<PortfolioSnapshot> {
    await this.ensureFreshPricesForPortfolio(portfolioId);

    return DI.em.transactional(async (tx) => {
      // For this transaction only: it also bounds the wait for today's row, which only a writer
      // that skipped the lock could hold.
      await tx.getConnection().execute(
        'select set_config(\'lock_timeout\', ?, true)',
        [`${Math.max(1, Math.trunc(lockTimeoutMs))}ms`],
        'run',
        tx.getTransactionContext(),
      );
      try {
        await this.takeSnapshotTurn(tx, portfolioId);
      } catch (error) {
        if ((error as { code?: unknown }).code !== LOCK_NOT_AVAILABLE) throw error;
        throw new Error(
          `Portfolio ${portfolioId}'s snapshot lock was still taken after ${lockTimeoutMs} ms: a rebuild of it is running or stuck, so today's snapshot was left for the next run`,
          { cause: error },
        );
      }
      const today = startOfUtcDay(new Date());
      const portfolio = await this.getPortfolio(tx, portfolioId);

      const timeline = await this.loadTimeline(tx, portfolio, portfolio.portfolioOwnerAppuserKey.currencyKey);
      const [valued] = await this.valueDays(tx, portfolio, timeline, today, today);
      if (valued) await this.assertRatesLoaded(tx, portfolio, [valued]);

      // Read under the lock: a rebuild that went first may have replaced today's row.
      let snapshot = await tx.findOne(PortfolioSnapshot, { portfolioKey: { portfolioKey: portfolioId }, snapshotDate: today });
      if (!snapshot) {
        snapshot = new PortfolioSnapshot();
        snapshot.portfolioKey = portfolio;
        snapshot.snapshotDate = today;
        snapshot.currencyKey = portfolio.currencyKey;
        tx.persist(snapshot);
      }
      snapshot.appuserCurrencyKey = portfolio.portfolioOwnerAppuserKey.currencyKey;
      // A portfolio that never had a value gets the row with no figures too, though a rebuild gives
      // it none: readers would otherwise carry over it a zero an earlier version wrote.
      Object.assign(snapshot, !valued || valued.isUnknown ? NO_FIGURES : valued.figures);

      await tx.flush();
      return snapshot;
    }, { clear: true });
  }

  /**
   * Update snapshots for all portfolios belonging to a user
   */
  async updateAllSnapshotsForUser(appuserKey: number): Promise<void> {
    const portfolios = await DI.em.find(Portfolio, {
      deletedAt: undefined,
      portfolioOwnerAppuserKey: { appuserKey },
    });

    for (const portfolio of portfolios) {
      await this.updateSnapshotForToday(portfolio.portfolioKey);
    }
  }
}

function addUtcDays(date: Date | string, days: number): Date {
  const utcDate = startOfUtcDay(date);
  return new Date(Date.UTC(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate() + days));
}

function startOfUtcDay(date: Date | string): Date {
  const parsedDate = date instanceof Date ? date : new Date(date);
  return new Date(Date.UTC(parsedDate.getUTCFullYear(), parsedDate.getUTCMonth(), parsedDate.getUTCDate()));
}

export default new PortfolioSnapshotService();
