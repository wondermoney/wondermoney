import { beforeEach, describe, expect, it, vi } from 'vitest';

const eodhdClient = vi.hoisted(() => ({ getQuote: vi.fn() }));

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/market-data/eodhd.service', () => ({ default: eodhdClient, handleEodhdError: (error: unknown) => { throw error; } }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

import { EodhdError } from '@wondermoney/shared';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetPrice } from '@entity/FinancialAssetPrice';
import { FinancialAssetPriceOverride } from '@entity/FinancialAssetPriceOverride';
import { Portfolio } from '@entity/Portfolio';
import { Tenant } from '@entity/Tenant';
import portfolioRoutes from '@route/portfolio';
import { getRef } from '@utils/em-helpers';

import assetPriceRefreshService from '../asset-price-refresh.service';
import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/*
 * A symbol the market-data provider said it does not know is not asked for again for a week: the
 * nightly snapshot and the price refresh job keep its last stored price. A member's own trade in
 * the asset, or a new symbol, asks again; a quote clears the mark. Households see that the price
 * is stale on the holding.
 */
const DAY_MS = 86_400_000;
const UNKNOWN = 'GONE.US';
const ymd = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
const notFound = () => new EodhdError('EODHD API Error (404): Ticker Not Found', 'client_error', 404);
const quote = (close: number) => ({ change: 0, change_p: 0, close, code: 'X', gmtoffset: 0, high: close, low: close, open: close, previousClose: close, timestamp: Math.floor(Date.now() / 1000), volume: 1 });
const askedFor = (symbol: string) => eodhdClient.getQuote.mock.calls.filter(([asked]) => asked === symbol).length;

/** The asset as stored now, outside any entity manager's cache. */
const stored = (financialAssetKey: number) => DI.em.fork().findOneOrFail(FinancialAsset, { financialAssetKey }, { filters: false });
const markNotFound = (financialAssetKey: number, daysAgo: number) => DI.em.fork().nativeUpdate(FinancialAsset, { financialAssetKey }, { symbolNotFoundAt: new Date(Date.now() - daysAgo * DAY_MS) });

describe('a symbol the market-data provider does not know', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const enqueue = { send: vi.fn().mockResolvedValue('queued-job'), sendAfter: vi.fn().mockResolvedValue('queued-job') };
  const http = tenantHttp('/v1/portfolio', portfolioRoutes, { enqueue });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** A euro portfolio: 10 shares of a known stock and 4 of one the provider no longer lists, both last priced days ago in dollars. */
  async function portfolioWithUnknownSymbol() {
    const household = await seedHousehold(db.em());
    const { appuser, asset, em, portfolio, usd } = await seedPortfolio(DI.em, household);
    const eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    const gone = em.create(FinancialAsset, { currencyKey: usd, financialAssetTypeKey: asset.financialAssetTypeKey, name: 'Gone Corp', symbol: UNKNOWN }, { partial: true });
    await em.flush();
    await addExchangeRate(em, usd, eur, ymd(-10), 0.5);
    await addAssetPrice(em, asset, ymd(-5), 100, 'eodhd');
    await addAssetPrice(em, gone, ymd(-5), 40, 'eodhd');
    const trade = { financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: portfolio.portfolioKey, settlementCurrencyId: usd.currencyKey, skipMaintenance: true, transactionDate: new Date(`${ymd(-30)}T00:00:00Z`) };
    await portfolioTransactionService.createPortfolioTransaction(appuser, { ...trade, assetSymbol: asset.symbol, financialAsset: asset, quantity: 10, unitPrice: 90 }, em);
    await portfolioTransactionService.createPortfolioTransaction(appuser, { ...trade, assetSymbol: gone.symbol, financialAsset: gone, quantity: 4, unitPrice: 30 }, em);
    eodhdClient.getQuote.mockImplementation((symbol: string) => (symbol === UNKNOWN ? Promise.reject(notFound()) : Promise.resolve(quote(120))));
    return { appuser, asset, em, gone, household, portfolio, usd };
  }

  describe('back-off', () => {
    it('is marked when the provider says so, and is not asked for again by the snapshot or the refresh job within the week', async () => {
      const { gone, portfolio } = await portfolioWithUnknownSymbol();
      const before = Date.now();

      await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

      expect(askedFor(UNKNOWN)).toBe(1);
      const marked = (await stored(gone.financialAssetKey)).symbolNotFoundAt;
      expect(marked?.getTime()).toBeGreaterThanOrEqual(before - 1000);

      // A later run, reading the asset afresh from the database.
      DI.em.clear();
      eodhdClient.getQuote.mockClear();
      const snapshot = await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);
      const refresh = await assetPriceRefreshService.refreshAllActiveAssets();

      expect(askedFor(UNKNOWN)).toBe(0);
      expect(refresh.failed).toBe(0);
      // 10 × $120 plus 4 × $40, its last stored price, is $1,360: €680 at 0.5.
      expect(Number(snapshot.totalValue)).toBeCloseTo(680, 2);
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt).toEqual(marked);
    });

    it('asks again once the week is over, and a quote clears the mark and prices the holding', async () => {
      const { gone, portfolio } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 8);
      eodhdClient.getQuote.mockResolvedValue(quote(50));

      const snapshot = await portfolioSnapshotService.updateSnapshotForToday(portfolio.portfolioKey);

      expect(askedFor(UNKNOWN)).toBe(1);
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt).toBeNull();
      // 10 × $50 plus 4 × $50 is $700: €350.
      expect(Number(snapshot.totalValue)).toBeCloseTo(350, 2);
    });

    it('marks it again, from now, when it is still unknown after the week', async () => {
      const { gone } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 8);
      const before = Date.now();

      const refresh = await assetPriceRefreshService.refreshAllActiveAssets();

      expect(askedFor(UNKNOWN)).toBe(1);
      expect(refresh.failed).toBe(0);
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
      const prices = await DI.em.fork().find(FinancialAssetPrice, { financialAssetKey: { financialAssetKey: gone.financialAssetKey } });
      expect(prices.map((price) => price.price)).toEqual([40]);
    });
  });

  describe('clearing the mark', () => {
    it('asks again at once when a member adds a trade in the asset, and prices it when the symbol is known again', async () => {
      const { appuser, em, gone, portfolio, usd } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);
      const asset = await em.findOneOrFail(FinancialAsset, { financialAssetKey: gone.financialAssetKey }, { refresh: true });
      eodhdClient.getQuote.mockResolvedValue(quote(55));

      await portfolioTransactionService.createPortfolioTransaction(appuser, {
        assetSymbol: UNKNOWN, financialAsset: asset, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: portfolio.portfolioKey,
        quantity: 1, settlementCurrencyId: usd.currencyKey, transactionDate: new Date(`${ymd(-2)}T00:00:00Z`), unitPrice: 50,
      }, em, { enqueue });

      expect(askedFor(UNKNOWN)).toBe(1);
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt).toBeNull();
      const prices = await DI.em.fork().find(FinancialAssetPrice, { financialAssetKey: { financialAssetKey: gone.financialAssetKey } }, { orderBy: { date: 'asc' } });
      expect(prices.map((price) => price.price)).toEqual([40, 55]);
    });

    it('marks it again from now when a member\'s trade finds the symbol still unknown', async () => {
      const { appuser, em, gone, portfolio, usd } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);
      const asset = await em.findOneOrFail(FinancialAsset, { financialAssetKey: gone.financialAssetKey }, { refresh: true });
      const before = Date.now();

      await portfolioTransactionService.createPortfolioTransaction(appuser, {
        assetSymbol: UNKNOWN, financialAsset: asset, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: portfolio.portfolioKey,
        quantity: 1, settlementCurrencyId: usd.currencyKey, transactionDate: new Date(`${ymd(-2)}T00:00:00Z`), unitPrice: 50,
      }, em, { enqueue });

      expect(askedFor(UNKNOWN)).toBe(1);
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it('clears it when the asset\'s symbol changes, and not when another field does', async () => {
      const { gone } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);
      const em = DI.em.fork();
      const asset = await em.findOneOrFail(FinancialAsset, { financialAssetKey: gone.financialAssetKey });

      asset.name = 'Gone Corporation';
      await em.flush();
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt).not.toBeNull();

      asset.symbol = 'BACK.US';
      await em.flush();
      expect((await stored(gone.financialAssetKey)).symbolNotFoundAt).toBeNull();
    });
  });

  describe('the holdings a household reads', () => {
    interface HoldingBody { financialAssetSymbol: string; priceStale?: boolean }
    const bySymbol = (holdings: HoldingBody[]) => Object.fromEntries(holdings.map((holding) => [holding.financialAssetSymbol, holding]));

    it('say that the unknown symbol\'s price is stale, on one portfolio and across them, and nothing on the others', async () => {
      const { appuser, gone, portfolio } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);

      for (const path of [`/v1/portfolio/${portfolio.portfolioKey}/holdings`, '/v1/portfolio/holdings']) {
        const response = await http.as(appuser).get(path);
        expect(response.status).toBe(200);
        const holdings = bySymbol(response.body.holdings as HoldingBody[]);
        expect(holdings[UNKNOWN]).toMatchObject({ priceStale: true });
        expect(holdings['AAPL']).not.toHaveProperty('priceStale');
      }
    });

    it('say nothing once the household priced it itself after the last market price', async () => {
      const { appuser, gone, household, usd } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);
      const em = DI.em.fork();
      em.create(FinancialAssetPriceOverride, {
        createdByAppuserKey: getRef(em, Appuser, appuser.appuserKey),
        currencyKey: getRef(em, Currency, usd.currencyKey),
        date: new Date(`${ymd(-1)}T00:00:00Z`),
        financialAssetKey: getRef(em, FinancialAsset, gone.financialAssetKey),
        price: 45,
        tenantKey: getRef(em, Tenant, household.tenant.tenantKey),
      }, { partial: true });
      await em.flush();

      const response = await http.as(appuser).get('/v1/portfolio/holdings');

      expect(bySymbol(response.body.holdings as HoldingBody[])[UNKNOWN]).not.toHaveProperty('priceStale');
    });

    it('carry no other household\'s holdings, and the mark only on the assets the household holds', async () => {
      const { gone } = await portfolioWithUnknownSymbol();
      await markNotFound(gone.financialAssetKey, 1);
      // Another household, holding only the known stock.
      const other = await seedHousehold(db.em());
      const em = DI.em.fork();
      const [otherUser, aapl, usd] = await Promise.all([
        em.findOneOrFail(Appuser, { appuserKey: other.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] }),
        em.findOneOrFail(FinancialAsset, { symbol: 'AAPL' }),
        em.findOneOrFail(Currency, { code: 'USD' }),
      ]);
      const otherPortfolio = em.create(Portfolio, { currencyKey: usd, name: 'Other shares', portfolioOwnerAppuserKey: otherUser, tenantKey: other.tenant }, { partial: true });
      await em.flush();
      await portfolioTransactionService.createPortfolioTransaction(otherUser, {
        assetSymbol: 'AAPL', financialAsset: aapl, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, portfolioId: otherPortfolio.portfolioKey,
        quantity: 2, settlementCurrencyId: usd.currencyKey, skipMaintenance: true, transactionDate: new Date(`${ymd(-30)}T00:00:00Z`), unitPrice: 90,
      }, em);

      const response = await http.as(otherUser).get('/v1/portfolio/holdings');

      expect(response.status).toBe(200);
      const holdings = response.body.holdings as HoldingBody[];
      expect(holdings.map((holding) => holding.financialAssetSymbol)).toEqual(['AAPL']);
      expect(holdings[0]).not.toHaveProperty('priceStale');
    });
  });
});
