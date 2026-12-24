import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as T } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

const at = (day: string) => new Date(`${day}T00:00:00Z`);

/*
 * A stored day that has a value is not lost because the rates are gone: the rebuild stops before
 * it writes, and runs again once they are back. A holding whose currency has rates, but none yet
 * on a day, only goes without a value there.
 */
describe('rebuilding while exchange rates are missing', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;
  let eur: Currency;
  /** Priced in the owner's euros, so no rate matters to it. */
  let euroShare: FinancialAsset;

  async function seed(portfolioCurrency: 'EUR' | 'USD' = 'EUR') {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(DI.em, household, { portfolioCurrency });
    const { em, usd } = setup;
    eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    euroShare = await newAsset('EUS', eur);
    for (const day of ['2026-05-01', '2026-08-03']) {
      await addExchangeRate(em, usd, eur, day, 0.8);
      await addExchangeRate(em, eur, usd, day, 1.25);
    }
    await addAssetPrice(em, setup.asset, '2026-06-01', 100);
    await addAssetPrice(em, euroShare, '2026-06-01', 50);
  }

  async function newAsset(symbol: string, currency: Currency) {
    const asset = setup.em.create(FinancialAsset, { currencyKey: currency, financialAssetTypeKey: setup.asset.financialAssetTypeKey, name: symbol, symbol }, { partial: true });
    await setup.em.flush();
    return asset;
  }

  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-20T10:00:00Z'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  /** An hour passes, so what follows is later than what is stored. */
  const later = () => vi.setSystemTime(Date.now() + 3_600_000);

  const trade = (type: number, day: string, quantity: number, asset = setup.asset) =>
    portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: asset.symbol, financialAsset: asset, financialTransactionTypeId: type, portfolioId: setup.portfolio.portfolioKey,
      quantity, settlementCurrencyId: asset.currencyKey?.currencyKey ?? eur.currencyKey, skipMaintenance: true, transactionDate: at(day), unitPrice: 100,
    }, setup.em);
  const rebuild = () => portfolioSnapshotService.backfillSnapshotsForPortfolio(setup.portfolio.portfolioKey);
  const editNote = ({ transactionKey }: { transactionKey: number }) =>
    portfolioTransactionService.updatePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, transactionKey, { notes: 'checked' }, { enqueue: { send: vi.fn(), sendAfter: vi.fn() } }, household.tenant.tenantKey);
  const sql = (query: string, parameters: unknown[] = []) => db.em().getConnection().execute(query, parameters);

  async function values() {
    const rows = await db.em().find(PortfolioSnapshot, { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey } }, { filters: false, orderBy: { snapshotDate: 'asc' } });
    return new Map(rows.map((row) => [row.snapshotDate.toISOString().slice(0, 10), [row.totalValue ?? null, row.appuserCurrencyTotalValue ?? null]]));
  }

  describe('stops and keeps every stored row', () => {
    const noRates = () => sql('delete from exchange_rate');
    const ratesFromAugust = () => sql('delete from exchange_rate where date < ?', [at('2026-08-01')]);

    it.each([
      { currency: 'USD', lose: noRates, name: 'no rate at all', withEuroShare: false },
      { currency: 'USD', lose: ratesFromAugust, name: 'no rate before August', withEuroShare: false },
      { currency: 'EUR', lose: noRates, name: 'no rate at all', withEuroShare: false },
      { currency: 'EUR', lose: noRates, name: 'no rate for one of two holdings', withEuroShare: true },
    ] as const)('$currency portfolio, $name', async ({ currency, lose, withEuroShare }) => {
      await seed(currency);
      const buy = await trade(T.BUY, '2026-06-01', 10);
      if (withEuroShare) await trade(T.BUY, '2026-06-01', 10, euroShare);
      later();
      await rebuild();
      const stored = await values();
      expect(stored.size).toBe(203);
      expect(stored.get('2026-07-01')?.[1]).toBe(withEuroShare ? 1300 : 800);

      later();
      await lose();
      await expect(editNote(buy)).rejects.toThrow(/Missing exchange rate/);
      expect(await values()).toEqual(stored);
      await expect(rebuild()).rejects.toThrow(/Missing/);
      expect(await values()).toEqual(stored);
    });

    it('when the rate only leads to the portfolio\'s own currency', async () => {
      await seed('USD');
      await trade(T.BUY, '2026-06-01', 10, euroShare);
      await rebuild();
      const stored = await values();
      expect(stored.get('2026-07-01')).toEqual([625, 500]);
      later();
      await noRates();
      await expect(rebuild()).rejects.toThrow(/Missing exchange rate for EUR to USD/);
      expect(await values()).toEqual(stored);
    });

    it('on the nightly update of a day already written', async () => {
      await seed();
      await trade(T.BUY, '2026-06-01', 10);
      await rebuild();
      later();
      await noRates();
      await expect(portfolioSnapshotService.updateSnapshotForToday(setup.portfolio.portfolioKey)).rejects.toThrow(/Missing exchange rate/);
      expect((await values()).get('2026-12-20')).toEqual([800, 800]);
    });

    it('and rebuilds once the rates are back', async () => {
      await seed('USD');
      await trade(T.BUY, '2026-06-01', 10);
      await rebuild();
      later();
      await noRates();
      await expect(rebuild()).rejects.toThrow();
      await addExchangeRate(DI.em, setup.usd, eur, '2026-05-01', 0.9);
      await rebuild();
      expect((await values()).get('2026-07-01')).toEqual([1000, 900]);
    });
  });

  describe('goes on', () => {
    it('when a trade is added before the first stored rate of its currency', async () => {
      await seed();
      await trade(T.BUY, '2026-04-01', 10, euroShare);
      await addAssetPrice(setup.em, euroShare, '2026-04-01', 50);
      await addAssetPrice(setup.em, setup.asset, '2026-04-01', 100);
      await rebuild();
      later();
      // The first rate is of 1 May: until then the shares have no value, and the edit still works.
      const buy = await trade(T.BUY, '2026-04-10', 10);
      await editNote(buy);
      await editNote(buy);
      const stored = await values();
      expect([stored.get('2026-04-30'), stored.get('2026-05-01')]).toEqual([[500, 500], [1300, 1300]]);
    });

    it('when no rate is stored but no stored value would change', async () => {
      await seed();
      await sql('delete from exchange_rate');
      await trade(T.BUY, '2026-06-01', 10, euroShare);
      await rebuild();
      later();
      await trade(T.BUY, '2026-07-01', 10);
      await rebuild();
      expect((await values()).get('2026-07-01')).toEqual([500, 500]);
    });

    it('when a new holding is in a currency with no published rates', async () => {
      await seed();
      await trade(T.BUY, '2026-06-01', 10, euroShare);
      await rebuild();
      later();
      const angolan = await newAsset('ANG', setup.em.create(Currency, { code: 'AOA', num: '973' }, { partial: true }));
      await addAssetPrice(setup.em, angolan, '2026-06-01', 10);
      await trade(T.BUY, '2026-07-01', 5, angolan);
      await trade(T.BUY, '2026-07-01', 1, euroShare);
      await rebuild();
      expect((await values()).get('2026-07-01')).toEqual([550, 550]);
    });

    it('when everything is removed, rates or not', async () => {
      await seed('USD');
      const buy = await trade(T.BUY, '2026-06-01', 10);
      await rebuild();
      later();
      await sql('delete from exchange_rate');
      await portfolioTransactionService.deletePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, buy.transactionKey, household.tenant.tenantKey);
      expect((await values()).size).toBe(0);
    });
  });
});
