import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/portfolio/stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('@service/portfolio/portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('@service/portfolio/asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { addPartner, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import type { Appuser } from '@entity/Appuser';
import type { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { Portfolio } from '@entity/Portfolio';
import portfolioRoutes from '@route/portfolio';
import portfolioTransactionService from '@service/portfolio/portfolio-transaction.service';

/*
 * GET /v1/portfolio/holding/:financialAssetKey/totals: what a holding's trades add up to (bought,
 * sold, dividends, net invested), summed on the server in the viewer's currency. Each trade is
 * converted at the rate of its own day; one with no rate is left out and counted in
 * `completeness`, never added at face value. Every trade counts, however many there are, and only
 * the caller's household's.
 */
describe('GET /v1/portfolio/holding/:financialAssetKey/totals', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/portfolio', portfolioRoutes);

  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });

  const path = (query = '', assetKey = setup.asset.financialAssetKey) => `/v1/portfolio/holding/${assetKey}/totals${query}`;
  const inPortfolio = () => `?portfolioId=${setup.portfolio.portfolioKey}`;

  const trade = (type: number, day: string, quantity: number, unitPrice: number, currency: Currency = household.currency, target: PortfolioSetup = setup) =>
    portfolioTransactionService.createPortfolioTransaction(target.appuser, {
      assetSymbol: target.asset.symbol,
      financialAsset: target.asset,
      financialTransactionTypeId: type,
      portfolioId: target.portfolio.portfolioKey,
      quantity,
      settlementCurrencyId: currency.currencyKey,
      skipMaintenance: true,
      transactionDate: new Date(`${day}T00:00:00Z`),
      unitPrice,
    }, target.em);

  it('adds up the buys, sales and dividends of the asset in the viewer’s currency', async () => {
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100.1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-02-10', 5, 100.2);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-03-10', 4, 150);
    await trade(FINANCIAL_TRANSACTION_TYPES.DIVIDEND, '2025-04-10', 1, 12.5);

    const response = await http.as(household.appuser).get(path(inPortfolio()));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      completeness: { currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 },
      currencyCode: 'EUR',
      dividendsReceived: 12.5,
      firstTransactionDate: '2025-01-10T00:00:00.000Z',
      lastTransactionDate: '2025-04-10T00:00:00.000Z',
      // 1001 + 501, exact: not 1502.0000000000002.
      netInvested: 902,
      totalBought: 1502,
      totalSold: 600,
      transactionCount: 4,
    });
  });

  it('covers every trade of the asset, well past ten thousand of them', async () => {
    const buy = FINANCIAL_TRANSACTION_TYPES.BUY;
    await DI.em.getConnection().execute(
      `insert into financial_transaction (created_at, updated_at, appuser_key, tenant_key, portfolio_key, financial_asset_key, financial_transaction_type_key,
         transaction_date, quantity, settlement_unit_amount, settlement_amount, settlement_currency_key, internal_transaction_id)
       select now(), now(), ?, ?, ?, ?, ?, timestamptz '2020-01-01 00:00:00+00' + n * interval '1 hour', 1, 1.25, 1.25, ?, 'bulk-' || n
       from generate_series(1, 12000) as n`,
      [setup.appuser.appuserKey, household.tenant.tenantKey, setup.portfolio.portfolioKey, setup.asset.financialAssetKey, buy, household.currency.currencyKey],
    );

    const response = await http.as(household.appuser).get(path(inPortfolio()));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ completeness: { isComplete: true }, totalBought: 15_000, transactionCount: 12_000 });
  });

  describe('in a household whose members keep different currencies', () => {
    let usd: Currency;
    let partner: Appuser;

    beforeEach(async () => {
      usd = setup.usd;
      partner = await addPartner(db.em(), household, { currency: usd });
    });

    it('shows a member with another currency the totals in theirs, each trade at the rate of its day', async () => {
      await addExchangeRate(DI.em, household.currency, usd, '2025-01-10', 1.1);
      await addExchangeRate(DI.em, household.currency, usd, '2025-03-10', 1.2);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2025-03-10', 5, 100);
      // Settled in dollars: the partner reads its dollars as they are, not converted to euros and back.
      await trade(FINANCIAL_TRANSACTION_TYPES.DIVIDEND, '2025-03-11', 1, 7, usd);

      const response = await http.as(partner).get(path(inPortfolio()));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        completeness: { currencyCode: 'USD', isComplete: true },
        currencyCode: 'USD',
        dividendsReceived: 7,
        netInvested: 500,
        totalBought: 1100,
        totalSold: 600,
      });
    });

    it('shows the owner the same trades in euros', async () => {
      await addExchangeRate(DI.em, usd, household.currency, '2025-03-11', 0.5);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.DIVIDEND, '2025-03-11', 1, 8, usd);

      const response = await http.as(household.appuser).get(path(inPortfolio()));

      expect(response.body).toMatchObject({ currencyCode: 'EUR', dividendsReceived: 4, totalBought: 1000 });
    });
  });

  it('reports a trade with no exchange rate as missing and leaves it out of the totals', async () => {
    const gbp = await currencyFor(DI.em, 'GBP');
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-11', 3, 1000, gbp);

    const response = await http.as(household.appuser).get(path(inPortfolio()));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      completeness: { currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 },
      netInvested: 1000,
      totalBought: 1000,
      transactionCount: 2,
    });
  });

  it('counts only the asset asked about, in one portfolio or across them', async () => {
    const otherPortfolio = setup.em.create(Portfolio, { currencyKey: setup.portfolio.currencyKey, name: 'Pension', portfolioOwnerAppuserKey: setup.appuser, tenantKey: household.tenant }, { partial: true });
    const msft = setup.em.create(FinancialAsset, { currencyKey: setup.usd, financialAssetTypeKey: setup.asset.financialAssetTypeKey, name: 'Microsoft', symbol: 'MSFT' }, { partial: true });
    await setup.em.flush();
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 1, 50, household.currency, { ...setup, asset: msft });
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-12', 2, 100, household.currency, { ...setup, portfolio: otherPortfolio });

    const one = await http.as(household.appuser).get(path(inPortfolio()));
    const all = await http.as(household.appuser).get(path());

    expect(one.body).toMatchObject({ totalBought: 1000, transactionCount: 1 });
    expect(all.body).toMatchObject({ totalBought: 1200, transactionCount: 2 });
  });

  it('leaves a portfolio excluded from the aggregate out of the combined totals, but reads it by name', async () => {
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { excluded: true });

    expect((await http.as(household.appuser).get(path())).body).toMatchObject({ totalBought: 0, transactionCount: 0 });
    expect((await http.as(household.appuser).get(path(inPortfolio()))).body).toMatchObject({ totalBought: 1000, transactionCount: 1 });
  });

  describe('with the overview\'s member filter', () => {
    let partner: Appuser;
    let partnersPortfolio: Portfolio;

    beforeEach(async () => {
      partner = await addPartner(db.em(), household);
      partnersPortfolio = setup.em.create(Portfolio, { currencyKey: setup.portfolio.currencyKey, name: 'Partner shares', portfolioOwnerAppuserKey: partner, tenantKey: household.tenant }, { partial: true });
      await setup.em.flush();
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-12', 2, 100, household.currency, { ...setup, appuser: partner, portfolio: partnersPortfolio });
    });

    it('covers only the chosen member\'s portfolios in the combined totals', async () => {
      const owners = await http.as(partner).get(path(`?memberKeys=${household.appuser.appuserKey}`));
      const partners = await http.as(household.appuser).get(path(`?memberKeys=${partner.appuserKey}`));
      const everyone = await http.as(household.appuser).get(path());

      expect(owners.body).toMatchObject({ totalBought: 1000, transactionCount: 1 });
      expect(partners.body).toMatchObject({ totalBought: 200, transactionCount: 1 });
      expect(everyone.body).toMatchObject({ totalBought: 1200, transactionCount: 2 });
    });

    it('narrows a named portfolio too: another member\'s portfolio filtered to you has no trades', async () => {
      const filteredOut = await http.as(household.appuser).get(path(`?portfolioId=${partnersPortfolio.portfolioKey}&memberKeys=${household.appuser.appuserKey}`));
      const kept = await http.as(household.appuser).get(path(`?portfolioId=${partnersPortfolio.portfolioKey}&memberKeys=${partner.appuserKey}`));

      expect(filteredOut.status).toBe(200);
      expect(filteredOut.body).toMatchObject({ totalBought: 0, transactionCount: 0 });
      expect(kept.body).toMatchObject({ totalBought: 200, transactionCount: 1 });
    });
  });

  describe('another household', () => {
    let outsider: Household;

    beforeEach(async () => {
      outsider = await seedHousehold(db.em());
      await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2025-01-10', 10, 100);
    });

    it('is refused this household’s portfolio', async () => {
      const response = await http.as(outsider.appuser).get(path(inPortfolio()));

      expect(response.status).toBe(404);
    });

    it('sees none of this household’s trades in its own totals', async () => {
      const response = await http.as(outsider.appuser).get(path());

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ firstTransactionDate: null, totalBought: 0, transactionCount: 0 });
    });
  });

  it('returns 404 for a deleted portfolio', async () => {
    await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { deletedAt: new Date() });

    const response = await http.as(household.appuser).get(path(inPortfolio()));

    expect(response.status).toBe(404);
  });

  it.each(['?portfolioId=0', '?portfolioId=abc'])('rejects a malformed query %s', async (query) => {
    const response = await http.as(household.appuser).get(path(query));

    expect(response.status).toBe(400);
  });
});
