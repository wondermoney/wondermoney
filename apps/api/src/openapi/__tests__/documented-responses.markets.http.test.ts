import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

const yahoo = vi.hoisted(() => ({ quoteSummary: vi.fn() }));
vi.mock('yahoo-finance2', () => ({ default: class { quoteSummary = yahoo.quoteSummary; } }));

const eodhd = vi.hoisted(() => ({ getDividends: vi.fn(), getEndOfDayPrices: vi.fn(), getQuote: vi.fn(), getSplits: vi.fn(), search: vi.fn() }));
vi.mock('@service/market-data/eodhd.service', () => ({
  default: eodhd,
  handleEodhdError: (error: unknown) => {
    throw error;
  },
}));

// Before the routes: their schemas are created at module load and need `.openapi()` to exist.
import '../zod-openapi';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import marketRoutes from '@route/financial-markets';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

/**
 * The providers are stand-ins that answer with every field the API reads. So these cases prove
 * what the API makes of an answer, and not that a provider sends one: any nullable field may be
 * null on a real server.
 */
describe('the market data responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const markets = tenantHttp('/v1/financial-markets', marketRoutes);

  beforeAll(() => {
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd,yahoo');
    eodhd.search.mockImplementation((query: string) => Promise.resolve([{ Code: query.split('.')[0], Country: 'USA', Currency: 'USD', Exchange: 'US', ISIN: 'US0000000001', Name: 'Example Inc', Type: 'Common Stock' }]));
    eodhd.getQuote.mockImplementation((symbol: string) => Promise.resolve({ change: 1.5, change_p: 0.75, close: 201.5, code: symbol, high: 202, low: 199, open: 200, previousClose: 200, timestamp: 1_798_675_200, volume: 1000 }));
    eodhd.getEndOfDayPrices.mockResolvedValue([{ adjusted_close: 200, close: 200, date: '2026-12-30', high: 202, low: 199, open: 200, volume: 1000 }]);
    eodhd.getDividends.mockResolvedValue([{ date: '2026-12-30', value: 0.5 }]);
    const date = new Date('2026-09-30');
    yahoo.quoteSummary.mockResolvedValue({
      assetProfile: { fullTimeEmployees: 1000, industry: 'Software', longBusinessSummary: 'Example Inc makes software.', sector: 'Technology', website: 'https://example.test' },
      calendarEvents: { earnings: { earningsDate: [new Date('2099-01-28')] } },
      defaultKeyStatistics: { trailingEps: 4.5 },
      earnings: {
        earningsChart: { quarterly: [{ actual: 1.2, estimate: 1.1, periodEndDate: date, reportedDate: new Date('2026-10-30') }] },
        financialCurrency: 'USD',
        financialsChart: { yearly: [{ date: 2025, earnings: 10, revenue: 100 }] },
      },
      summaryDetail: { averageVolume: 1000, beta: 1.1, currency: 'USD', dividendYield: 0.01, fiftyTwoWeekHigh: 220, fiftyTwoWeekLow: 150, marketCap: 1_000_000, trailingPE: 44 },
    });
  });
  afterAll(() => vi.unstubAllEnvs());

  const ticker = (path: string, query = ''): Pick<DocumentedCase, 'call' | 'route'> => ({
    call: (household) => markets.as(household.appuser).get(`/v1/financial-markets/ticker/EXMP.US/${path}${query}`),
    route: `GET /v1/financial-markets/ticker/:ticker/${path}`,
  });

  const cases: DocumentedCase[] = [
    {
      call: async (household) => {
        const { asset, em } = await seedPortfolio(db.em(), household);
        asset.logoUrl = 'https://example.test/logo.png';
        await em.flush();
        for (const symbol of [asset.symbol, 'OTHER']) await markets.as(household.appuser).put(`/v1/financial-markets/watchlist/${symbol}`).expect(204);
        return markets.as(household.appuser).get('/v1/financial-markets/watchlist');
      },
      route: 'GET /v1/financial-markets/watchlist',
    },
    {
      call: (household) => markets.as(household.appuser).get('/v1/financial-markets/ticker/search?searchTerm=EXMP'),
      route: 'GET /v1/financial-markets/ticker/search',
    },
    {
      call: async (household) => {
        const { asset } = await seedPortfolio(db.em(), household);
        return markets.as(household.appuser).get(`/v1/financial-markets/ticker/known?symbol=${asset.symbol}`);
      },
      route: 'GET /v1/financial-markets/ticker/known',
    },
    ticker('info'),
    {
      call: (household) => {
        eodhd.search.mockResolvedValueOnce([]);
        return markets.as(household.appuser).get('/v1/financial-markets/ticker/NONE.US/info');
      },
      route: 'GET /v1/financial-markets/ticker/:ticker/info',
      sends: { companyInformation: null },
      variant: 'unknown symbol',
    },
    ticker('quote'),
    ticker('historical-price', '?includeDividends=true'),
    ticker('historical-dividend'),
    ticker('financials'),
    ticker('earnings'),
    ticker('fundamentals'),
  ];

  itAnswersAsDocumented(db, cases);

  // No provider covers it, which its description says: there is no body to check.
  it('GET /v1/financial-markets/ticker/:ticker/news answers 404', async () => {
    const household = await seedHousehold(db.em());

    const { body, status } = await markets.as(household.appuser).get(`/v1/financial-markets/ticker/EXMP.US/news`);

    expect({ code: (body as { code?: string }).code, status }).toEqual({ code: 'not_found', status: 404 });
  });
});
