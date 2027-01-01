import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetExchange } from '@entity/FinancialAssetExchange';
import marketRoutes from '@route/financial-markets';

describe('looking up a typed ticker on a server without market data', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/financial-markets', marketRoutes);
  let household: Household;

  beforeEach(async () => {
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'stooq');
    household = await seedHousehold(db.em());
    const { asset, em } = await seedPortfolio(db.em(), household);
    const exchange = em.create(FinancialAssetExchange, { acronym: 'XPAR', name: 'Euronext Paris' }, { partial: true });
    const add = (symbol: string, name: string, listing: Partial<FinancialAsset> = {}) =>
      em.create(FinancialAsset, { currencyKey: asset.currencyKey, financialAssetTypeKey: asset.financialAssetTypeKey, name, symbol, ...listing }, { partial: true });
    add('AIR', 'AAR Corp.');
    add('AIR.PA', 'Airbus SE', { currencyKey: household.currency, financialAssetExchangeKey: exchange, isin: 'NL0000235190' });
    add('AIRX', 'Another company');
    add('AIR.DE', 'Removed listing', { deletedAt: new Date() });
    add('A_B.PA', 'Underscore');
    add('CURRENCY_EUR', 'Euro');
    await em.flush();
  });

  const known = async (symbol: string) => {
    const response = await http.as(household.appuser).get('/v1/financial-markets/ticker/known').query({ symbol }).expect(200);
    return response.body.results as { name: string; symbol: string }[];
  };

  it('shows a bare ticker and its listings elsewhere, with what tells them apart', async () => {
    expect(await known(' air ')).toEqual([
      expect.objectContaining({ currency: 'USD', exchange: null, isin: null, name: 'AAR Corp.', symbol: 'AIR' }),
      { currency: 'EUR', exchange: 'XPAR', financialAssetId: expect.any(Number), isin: 'NL0000235190', name: 'Airbus SE', symbol: 'AIR.PA', type: expect.any(String) },
    ]);
  });

  it('shows one listing for a ticker with an exchange', async () => {
    expect((await known('AIR.PA')).map(({ symbol }) => symbol)).toEqual(['AIR.PA']);
  });

  it.each(['NOPEX', 'CURRENCY_EUR', 'A-B', 'AxB'])('finds nothing for %s', async (symbol) => {
    expect(await known(symbol)).toEqual([]);
  });

  it('counts towards the market data limit, as the search it stands in for', async () => {
    const limitOf = async (path: string) => (await http.as(household.appuser).get(`/v1/financial-markets/ticker/${path}`)).headers['ratelimit-policy'] as unknown;

    const limit = await limitOf('known?symbol=AIR');
    expect(limit).toEqual(expect.stringContaining('600'));
    expect(limit).toBe(await limitOf('search?searchTerm=AIR'));
  });

  it('refuses what can\'t be a ticker', async () => {
    const response = await http.as(household.appuser).get('/v1/financial-markets/ticker/known').query({ symbol: '%' });
    expect(response.status).toBe(400);
  });
});
