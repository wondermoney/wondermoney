import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

const eodhd = vi.hoisted(() => ({ getDividends: vi.fn(), getEndOfDayPrices: vi.fn(), getQuote: vi.fn(), getSplits: vi.fn(), search: vi.fn() }));
vi.mock('@service/market-data/eodhd.service', () => ({
  default: eodhd,
  handleEodhdError: (error: unknown) => {
    throw error;
  },
}));

// Before the routes: their schemas are created at module load and need `.openapi()` to exist.
import '../zod-openapi';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Account } from '@entity/Account';
import { AssetClass } from '@entity/AssetClass';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetExchange } from '@entity/FinancialAssetExchange';
import { FinancialAssetPrice } from '@entity/FinancialAssetPrice';
import { FinancialAssetStockAdjustment } from '@entity/FinancialAssetStockAdjustment';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import portfolioRoutes from '@route/portfolio';
import portfolioTransactionService from '@service/portfolio/portfolio-transaction.service';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const DAY_MS = 86_400_000;
const NOW = new Date('2026-12-16T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** The market-data provider is a stand-in, so what it sends is proven only in shape. */
describe('the portfolio responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const portfolios = tenantHttp('/v1/portfolio', portfolioRoutes);

  beforeAll(() => {
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
    eodhd.getSplits.mockResolvedValue([]);
    eodhd.getQuote.mockRejectedValue(new Error('no quote'));
    eodhd.getEndOfDayPrices.mockImplementation(() => Promise.resolve([5, 4, 3, 2, 1].map((days) => ({ adjusted_close: 200 - days, close: 200 - days, date: isoDay(daysAgo(days)), high: 202, low: 190, open: 200, volume: 1000 }))));
    eodhd.getDividends.mockResolvedValue([{ currency: 'USD', date: isoDay(daysAgo(-30)), declarationDate: '2026-12-01', paymentDate: '2027-01-20', period: 'Quarterly', recordDate: '2027-01-15', unadjustedValue: 0.5, value: 0.5 }]);
  });
  beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());
  afterAll(() => vi.unstubAllEnvs());

  /**
   * A portfolio with a stock in dollars (bought twice, split, partly sold, with a dividend), one
   * that lost value and no provider knows any more, a savings certificate and one sold whole.
   */
  const invest = async (household: Household) => {
    const { appuser, asset, em, portfolio, usd } = await seedPortfolio(db.em(), household);
    const euro = await em.findOneOrFail(Currency, { code: 'EUR' });
    const broker = em.create(FinancialBroker, { displayName: 'Example Broker', name: 'example' }, { partial: true });
    const stock = await em.findOneOrFail(FinancialAssetType, { name: 'Stock' });
    stock.assetClassKey = em.create(AssetClass, { name: 'Stocks', sortOrder: 1 }, { partial: true });
    const certificates = em.create(FinancialAssetType, { name: 'Savings Certificate' }, { partial: true });
    const logoUrl = 'https://example.test/logo.png';
    Object.assign(asset, { esgScore: 50, financialAssetExchangeKey: em.create(FinancialAssetExchange, { acronym: 'NASDAQ', name: 'Nasdaq' }, { partial: true }), logoUrl });
    const lost = em.create(FinancialAsset, { currencyKey: euro, financialAssetTypeKey: stock, logoUrl, name: 'Lost', symbol: 'LOST', symbolNotFoundAt: daysAgo(20) }, { partial: true });
    const closed = em.create(FinancialAsset, { currencyKey: euro, financialAssetTypeKey: stock, logoUrl, name: 'Closed', symbol: 'CLOSED' }, { partial: true });
    const certificate = em.create(FinancialAsset, { currencyKey: euro, financialAssetTypeKey: certificates, name: 'CA-SERIE-F', symbol: 'CA-SERIE-F' }, { partial: true });
    em.create(FinancialAssetStockAdjustment, { adjustmentType: 'SPLIT', date: daysAgo(200), denominator: 1, financialAssetKey: asset, name: 'Split', numerator: 2, splitRatio: 2 }, { partial: true });
    Object.assign(portfolio, {
      accountBalanceMode: PortfolioAccountBalanceMode.INCLUDES_HOLDINGS,
      description: 'For later',
      linkedAccountKey: await em.findOneOrFail(Account, { accountKey: household.account.accountKey }, { filters: false }),
      targetAllocation: { Stocks: 100 },
    });
    await em.flush();
    await ensureCertificadoAforroReferenceData(em);

    const key = portfolio.portfolioKey;
    em.create(PortfolioImportSession, { appuserKey: appuser, correlationId: 'import', financialBrokerKey: broker, portfolioKey: portfolio, s3Bucket: 'bucket', s3Key: 'key', status: PortfolioImportSessionStatus.SUCCEEDED, tenantKey: household.tenant }, { partial: true });
    await addExchangeRate(em, usd, euro, isoDay(daysAgo(400)), 0.8);
    for (const [held, first, last] of [[asset, 50, 75], [lost, 10, 8]] as const) {
      await addAssetPrice(em, held, '2025-12-31', first);
      await addAssetPrice(em, held, isoDay(daysAgo(1)), last, 'eodhd');
    }
    const trade = (held: FinancialAsset, type: keyof typeof FINANCIAL_TRANSACTION_TYPES, quantity: number, unitPrice: number, days: number, more: object = {}) =>
      portfolioTransactionService.createPortfolioTransaction(appuser, { assetSymbol: held.symbol, financialAsset: held, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES[type], portfolioId: key, quantity, settlementCurrencyId: euro.currencyKey, skipMaintenance: true, skipStockSplitSync: true, transactionDate: daysAgo(days), unitPrice, ...more }, em);
    await trade(asset, 'BUY', 5, 90, 300, { brokerId: broker.financialBrokerKey, feeAmount: 2, feeCurrencyId: usd.currencyKey, notes: 'First', originalCurrencyId: usd.currencyKey, originalUnitPrice: 90, settlementCurrencyId: usd.currencyKey });
    await trade(asset, 'BUY', 5, 45, 100);
    await trade(asset, 'SELL', 4, 60, 50);
    await trade(asset, 'DIVIDEND', 1, 3, 40);
    await trade(lost, 'BUY', 10, 10, 90);
    await trade(closed, 'BUY', 3, 10, 90);
    await trade(closed, 'SELL', 3, 12, 30);
    await trade(certificate, 'BUY', 1000, 1, 400);
    for (let days = 130; days > 0; days -= 1) {
      if (days === 12) continue;
      const value = 1500 + (days % 7) * 10 - days;
      em.create(PortfolioSnapshot, { appuserCurrencyKey: euro, appuserCurrencyTotalValue: value, currencyKey: euro, isPartlyPriced: days === 10, portfolioKey: portfolio, snapshotDate: new Date(`${isoDay(daysAgo(days))}T00:00:00Z`), totalValue: value }, { partial: true });
    }
    await em.flush();
    return { appuser, asset, broker, certificate, closed, em, euro, key, lost, portfolio, trade, usd };
  };
  type Invested = Awaited<ReturnType<typeof invest>>;

  /** A currency with no exchange rate. */
  const addKrona = async (em: Invested['em']) => {
    const krona = em.create(Currency, { code: 'SEK', num: '752' }, { partial: true });
    await em.flush();
    return krona;
  };
  /** One day valued in that currency. */
  const addUnconvertedDay = async ({ em, portfolio }: Invested) => {
    const krona = await addKrona(em);
    em.create(PortfolioSnapshot, { appuserCurrencyKey: krona, appuserCurrencyTotalValue: 1, currencyKey: krona, portfolioKey: portfolio, snapshotDate: new Date(`${isoDay(daysAgo(12))}T00:00:00Z`), totalValue: 1 }, { partial: true });
    await em.flush();
  };
  /** Trades paid, or charged a fee, in that currency: what reads them is unknown. */
  const addUnconverted = async ({ em, lost, trade }: Invested) => {
    const krona = await addKrona(em);
    await trade(lost, 'BUY', 1, 10, 20, { feeAmount: 1, feeCurrencyId: krona.currencyKey });
    await trade(lost, 'BUY', 1, 10, 20, { settlementCurrencyId: krona.currencyKey });
    await trade(lost, 'DIVIDEND', 1, 1, 10, { settlementCurrencyId: krona.currencyKey });
    await trade(lost, 'SELL', 11, 9, 5);
  };
  /** The household's own price for one asset, and none at all for the one no provider knows. */
  const overridePrice = async ({ appuser, asset, em, lost }: Invested) => {
    await portfolios.as(appuser).put(`/v1/portfolio/holding/${asset.financialAssetKey}/prices/2026-12-15`).send({ currency: 'USD', note: 'From the broker', price: 80 }).expect(200);
    await em.nativeDelete(FinancialAssetPrice, { financialAssetKey: lost });
  };
  /** A sale of more than was held, as an edit made before sales were checked left it. */
  const oversell = ({ closed, em }: Invested) => em.nativeUpdate(FinancialTransaction, { financialAssetKey: closed, quantity: { $gt: 0 } }, { quantity: 1 }, { filters: false });

  interface Read {
    change?: (invested: Invested) => Promise<unknown>;
    path?: (invested: Invested) => string;
    query?: string;
  }
  /** A read of the invested portfolio; `path` stands in for the route's own where it has parameters. */
  const read = (route: string, { change, path, query = '', ...expected }: Omit<DocumentedCase, 'call' | 'route'> & Read = {}): DocumentedCase => ({
    call: async (household) => {
      const invested = await invest(household);
      await change?.(invested);
      const own = route.replace('/:portfolioId', `/${invested.key}`).replace(':financialAssetKey', String(invested.asset.financialAssetKey));
      return portfolios.as(household.appuser).get(`/v1/portfolio${path ? path(invested) : own}${query}`);
    },
    route: `GET /v1/portfolio${route}`,
    ...expected,
  });

  const everything = '?include=completeness,feeConversion,periodReturns&period=1M&timezone=UTC';
  const cases: DocumentedCase[] = [
    read(''),
    read('/:portfolioId'),
    read('/brokers'),
    read('/transaction-types'),
    read('/metrics', { query: '?fromDate=2026-08-01' }),
    read('/calendar', { emptyLists: ['earnings'] }),
    read('/realized-gains', { change: addUnconverted }),
    read('/realized-gains', { query: '?year=2026', variant: 'one year' }),
    read('/holding/:financialAssetKey/totals'),
    read('/holding/:financialAssetKey/prices', { query: '?from=2025-12-01&to=2026-12-16' }),
    read('/holding/:financialAssetKey/prices/:date', { path: ({ asset }) => `/holding/${asset.financialAssetKey}/prices/2026-12-15` }),
    read('/holding/:financialAssetKey/prices/:date', { change: overridePrice, path: ({ asset }) => `/holding/${asset.financialAssetKey}/prices/2026-12-15`, variant: 'the household’s own price' }),
    read('/:portfolioId/history-status'),
    read('/:portfolioId/holding/:financialAssetKey/lots'),
    read('/:portfolioId/holding/:financialAssetKey/lots', {
      change: ({ em, portfolio }) => em.nativeUpdate(Portfolio, { portfolioKey: portfolio.portfolioKey }, { costBasisMethod: PortfolioCostBasisMethod.AVERAGE }),
      variant: 'average cost',
    }),
    read('/:portfolioId/redemption-estimate', { query: '?assetSymbol=CA-SERIE-F&quantity=100&transactionDate=2026-12-15' }),
    ...['', '/:portfolioId'].flatMap((scope) => [
      read(`${scope}/dashboard`, { query: everything }),
      read(`${scope}/dashboard`, { change: addUnconverted, query: everything, variant: 'payments no rate converts' }),
      read(`${scope}/performance`, { change: addUnconvertedDay, query: '?period=1M' }),
      read(`${scope}/performance`, { change: oversell, emptyLists: ['dataPoints', 'normalizedDataPoints'], query: '?period=1M', variant: 'a holding that does not add up' }),
      read(`${scope}/allocation`),
      read(`${scope}/top-movers`, { query: '?period=YTD' }),
      read(`${scope}/transactions`),
      read(`${scope}/transactions`, { query: '?limit=2', variant: 'a page' }),
      read(`${scope}/holdings`, { query: '?timezone=UTC' }),
      read(`${scope}/holdings`, { change: overridePrice, variant: 'a holding with no price' }),
      read(`${scope}/holdings`, {
        change: async (invested) => {
          await addUnconverted(invested);
          await oversell(invested);
        },
        variant: 'holdings that do not add up',
      }),
      read(`${scope}/dividend-income`, { change: addUnconverted }),
    ]),
  ];

  itAnswersAsDocumented(db, cases);

  it.each(['analyst', 'valuation'])('GET /v1/portfolio/holding/:symbol/%s has nothing to answer with, as its description says', async (kind) => {
    const household = await seedHousehold(db.em());

    const response = await portfolios.as(household.appuser).get(`/v1/portfolio/holding/EXMP.US/${kind}`);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'not_found' });
  });
});
