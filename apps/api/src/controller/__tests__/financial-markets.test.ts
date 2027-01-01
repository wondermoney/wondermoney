import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { CompanyReport } from '@entity/CompanyReport';
import { cacheJson, createResponseCache } from '@middleware/response-cache';
import { clearMarketDataMemos, EMPTY_LISTING_TTL_MS, LISTING_TTL_MS, QUOTE_TTL_MS } from '@service/market-data/market-data-memo';
import { BadGatewayError, BadRequestError, GatewayTimeoutError, NotFoundError } from '@utils/errors';

const quoteSummary = vi.hoisted(() => vi.fn());
vi.mock('yahoo-finance2', () => ({
  default: class {
    quoteSummary = quoteSummary;
  },
}));

const eodhdMocks = vi.hoisted(() => ({
  getDividends: vi.fn(),
  getEndOfDayPrices: vi.fn(),
  getQuote: vi.fn(),
  getSplits: vi.fn(),
  search: vi.fn(),
}));

vi.mock('@service/market-data/eodhd.service', () => ({
  default: {
    getDividends: eodhdMocks.getDividends,
    getEndOfDayPrices: eodhdMocks.getEndOfDayPrices,
    getQuote: eodhdMocks.getQuote,
    getSplits: eodhdMocks.getSplits,
    search: eodhdMocks.search,
  },
  handleEodhdError: (error: unknown) => {
    throw error
  },
}));

function fakeRes() {
  const json = vi.fn();
  return { json, res: { json } as unknown as Response };
}

describe('financial-markets controller (stable DTOs)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearMarketDataMemos();
    // Company reports are saved in PostgreSQL: only their own tests have a database.
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('getCompanyInformation', () => {
    // The listing comes from EODHD search and price and changePercentage from a real-time quote,
    // which the first tests here go without. What the company does is tested with its report below.
    it('returns a reduced company-information DTO sourced from an exact EODHD symbol match', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        {
          Code: 'AAPL',
          Country: 'USA',
          Currency: 'USD',
          Exchange: 'US',
          ISIN: 'US0378331005',
          Name: 'Apple Inc',
          previousClose: 185.64,
          previousCloseDate: '2026-01-02',
          Type: 'Common Stock',
        },
      ]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await getCompanyInformation(req, res);

      expect(eodhdMocks.search).toHaveBeenCalledWith('AAPL');
      expect(json).toHaveBeenCalledWith({
        companyInformation: {
          beta: null,
          ceo: null,
          changePercentage: null,
          country: 'USA',
          currency: 'USD',
          description: null,
          employees: null,
          exchange: 'US',
          image: null,
          industry: null,
          name: 'Apple Inc',
          price: null,
          sector: null,
          symbol: 'AAPL',
          website: null,
        },
      });
    });

    it('falls back to the first result when no exact symbol match exists', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        { Code: 'AAP', Country: 'USA', Currency: 'USD', Exchange: 'US', Name: 'Advance Auto Parts', Type: 'Common Stock' },
      ]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await getCompanyInformation(req, res);

      const payload = json.mock.calls[0]?.[0] as { companyInformation: Record<string, unknown> };
      expect(payload.companyInformation['symbol']).toBe('AAP');
      expect(payload.companyInformation['name']).toBe('Advance Auto Parts');
    });

    it('returns {companyInformation: null} when EODHD search finds nothing', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'ZZZZZ' } } as unknown as Request;

      await getCompanyInformation(req, res);

      expect(json).toHaveBeenCalledWith({ companyInformation: null });
    });

    // Explorer (this endpoint) and Watchlist (getQuote below) must derive
    // "current price" from the same call, so this endpoint sources
    // them from the same real-time quote call getQuote uses, rather than
    // leaving them null and letting the frontend fall back to a last-close
    // figure from historical EOD data.
    it('populates price and changePercentage from the same real-time quote getQuote uses', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        { Code: 'TSLA', Country: 'USA', Currency: 'USD', Exchange: 'US', Name: 'Tesla Inc', Type: 'Common Stock' },
      ]);
      eodhdMocks.getQuote.mockResolvedValue({
        change: -6.18,
        change_p: -1.7623,
        close: 344.07,
        code: 'TSLA',
        timestamp: 1767340800,
        volume: 90_000_000,
      });
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'TSLA' } } as unknown as Request;

      await getCompanyInformation(req, res);

      expect(eodhdMocks.getQuote).toHaveBeenCalledWith('TSLA');
      const payload = json.mock.calls[0]?.[0] as { companyInformation: Record<string, unknown> };
      expect(payload.companyInformation['price']).toBe(344.07);
      expect(payload.companyInformation['changePercentage']).toBe(-1.7623);
    });

    it('degrades to a null price/changePercentage (not a thrown error) when the real-time quote call fails', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        { Code: 'TSLA', Country: 'USA', Currency: 'USD', Exchange: 'US', Name: 'Tesla Inc', Type: 'Common Stock' },
      ]);
      eodhdMocks.getQuote.mockRejectedValue(new Error('provider timeout'));
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'TSLA' } } as unknown as Request;

      await getCompanyInformation(req, res);

      const payload = json.mock.calls[0]?.[0] as { companyInformation: Record<string, unknown> };
      expect(payload.companyInformation['name']).toBe('Tesla Inc');
      expect(payload.companyInformation['price']).toBeNull();
      expect(payload.companyInformation['changePercentage']).toBeNull();
    });

    // Given the identical underlying EODHD
    // real-time quote payload, the price-fetch path behind Explorer
    // (getCompanyInformation) and the one behind Watchlist (getQuote) must
    // agree on price and changePercentage. This asserts consistency between
    // the two functions directly, rather than only asserting each in
    // isolation against a hand-picked expected value.
    it('agrees with getQuote on price and changePercentage for the same underlying quote (Explorer vs Watchlist consistency)', async () => {
      const { getCompanyInformation, getQuote } = await import('../financial-markets');
      const rawQuote = {
        change: 1.3,
        change_p: 0.3714,
        close: 350.25,
        code: 'TSLA',
        timestamp: 1767340800,
        volume: 80_000_000,
      };
      eodhdMocks.search.mockResolvedValue([
        { Code: 'TSLA', Country: 'USA', Currency: 'USD', Exchange: 'US', Name: 'Tesla Inc', Type: 'Common Stock' },
      ]);
      eodhdMocks.getQuote.mockResolvedValue(rawQuote);

      const explorerRes = fakeRes();
      await getCompanyInformation({ params: { ticker: 'TSLA' } } as unknown as Request, explorerRes.res);
      const explorerPayload = explorerRes.json.mock.calls[0]?.[0] as { companyInformation: Record<string, unknown> };

      const watchlistRes = fakeRes();
      await getQuote({ params: { ticker: 'TSLA' } } as unknown as Request, watchlistRes.res);
      const watchlistPayload = watchlistRes.json.mock.calls[0]?.[0] as Record<string, unknown>;

      expect(explorerPayload.companyInformation['price']).toBe(watchlistPayload['price']);
      expect(explorerPayload.companyInformation['changePercentage']).toBe(watchlistPayload['changePercent']);
    });
  });

  describe('Yahoo company reports', () => {
    const db = useTestDatabase();
    beforeEach(() => vi.stubEnv('MARKET_DATA_PROVIDERS', undefined));

    it('reuses the saved report after the API restarts', async () => {
      const { getFinancials } = await import('../financial-markets');
      const req = { params: { ticker: 'EXAMPLE' } } as unknown as Request;
      quoteSummary.mockResolvedValueOnce({ earnings: { financialCurrency: 'EUR', financialsChart: { yearly: [{ date: 2025, revenue: 10 }] } } });
      await getFinancials(req, fakeRes().res);
      clearMarketDataMemos();
      const { json, res } = fakeRes();
      await getFinancials(req, res);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ financials: [expect.objectContaining({ revenue: 10 })] }));
      expect(quoteSummary).toHaveBeenCalledTimes(1);
    });

    it('shares a default lookup across both panels and maps the reporting currency, dates, zeroes and missing values', async () => {
      const { getEarnings, getFinancials } = await import('../financial-markets');
      const req = { params: { ticker: 'acme.xetra' } } as unknown as Request;
      const annual = fakeRes();
      const quarterly = fakeRes();
      quoteSummary.mockResolvedValueOnce({
        earnings: {
          earningsChart: { quarterly: [
            { actual: -1, estimate: 0, periodEndDate: new Date('2025-12-31'), reportedDate: new Date('2026-02-01') },
            { actual: 0, estimate: null, periodEndDate: Date.parse('2026-03-31') / 1000 },
            { actual: null, estimate: null, periodEndDate: new Date('2026-06-30') },
          ] },
          extra: 'private',
          financialCurrency: 'EUR',
          financialsChart: { yearly: [{ date: 2024, earnings: -10, revenue: 0 }, { date: 2025, earnings: 42, revenue: 100 }] },
        },
      });
      await Promise.all([getFinancials(req, annual.res), getEarnings(req, quarterly.res)]);
      await getEarnings(req, fakeRes().res);
      expect(quoteSummary).toHaveBeenCalledTimes(1);
      expect(quoteSummary).toHaveBeenCalledWith('ACME.DE', { modules: expect.arrayContaining(['earnings', 'summaryDetail', 'assetProfile']) }, expect.anything());
      const common = { currency: 'EUR', source: { asOf: expect.any(String), provider: 'yahoo' }, symbol: 'ACME.XETRA' };
      expect(annual.json).toHaveBeenCalledWith({ ...common, financials: [
        { grossProfit: null, netIncome: 42, operatingIncome: null, period: '2025', revenue: 100 },
        { grossProfit: null, netIncome: -10, operatingIncome: null, period: '2024', revenue: 0 },
      ] });
      expect(quarterly.json).toHaveBeenCalledWith({ ...common, earnings: [
        { date: null, eps: 0, epsEstimated: null, periodEnd: '2026-03-31', revenue: null, revenueEstimated: null },
        { date: '2026-02-01', eps: -1, epsEstimated: 0, periodEnd: '2025-12-31', revenue: null, revenueEstimated: null },
      ] });
    });

    describe('key figures and profile', () => {
      /** As Yahoo answers for a company it knows, in the parts we read (and one we don't). */
      const summary = (overrides: Record<string, unknown> = {}) => ({
        assetProfile: { companyOfficers: [{ name: 'Example Person' }], fullTimeEmployees: 21_000, industry: 'Grocery Stores', longBusinessSummary: 'Example plc sells groceries.', sector: 'Consumer Defensive', website: 'https://example.test' },
        calendarEvents: { earnings: { earningsDate: [Date.parse('2099-02-25T07:00:00Z') / 1000] } },
        defaultKeyStatistics: { trailingEps: 4.36 },
        summaryDetail: { averageVolume: 3_904_585, beta: 2.413, currency: 'USD', dividendYield: 0.0098, fiftyTwoWeekHigh: 399.9, fiftyTwoWeekLow: 140.3, marketCap: 2_178_442_496, trailingPE: 24.28 },
        ...overrides,
      });
      const at = (ticker: string) => ({ params: { ticker } }) as unknown as Request;
      const figuresOf = async (ticker: string) => {
        const { getFundamentals } = await import('../financial-markets');
        const { json, res } = fakeRes();
        await getFundamentals(at(ticker), res);
        return json.mock.calls[0]?.[0] as Record<string, unknown>;
      };

      it('come from the lookup the charts share', async () => {
        const { getCompanyInformation, getFinancials } = await import('../financial-markets');
        eodhdMocks.search.mockResolvedValue([{ Code: 'ACME', Country: 'USA', Currency: 'USD', Exchange: 'US', Name: 'Acme Inc' }]);
        quoteSummary.mockResolvedValueOnce(summary());
        const info = fakeRes();
        const [figures] = await Promise.all([figuresOf('ACME'), getCompanyInformation(at('ACME'), info.res), getFinancials(at('ACME'), fakeRes().res)]);
        expect(quoteSummary).toHaveBeenCalledTimes(1);
        expect(figures).toEqual({
          avgVolume: 3_904_585, beta: 2.413, dividendYield: 0.0098, earningsPerShare: 4.36, fiftyTwoWeekHigh: 399.9, fiftyTwoWeekLow: 140.3,
          marketCap: 2_178_442_496, nextEarningsDate: '2099-02-25', pegRatio: null, peRatio: 24.28, priceToBook: null, priceToSales: null, roe: null,
          source: { asOf: expect.any(String), provider: 'yahoo' }, symbol: 'ACME',
        });
        expect(info.json).toHaveBeenCalledWith({ companyInformation: expect.objectContaining({
          beta: 2.413, ceo: null, description: null, employees: 21_000, image: null,
          industry: 'Grocery Stores', name: 'Acme Inc', sector: 'Consumer Defensive', website: 'https://example.test',
        }) });
      });

      it('give earnings per share in pence where the price is', async () => {
        quoteSummary.mockResolvedValueOnce(summary({ defaultKeyStatistics: { trailingEps: -0.3 }, summaryDetail: { currency: 'GBp', fiftyTwoWeekLow: 140.3 } }));
        expect(await figuresOf('ACME.LSE')).toMatchObject({ earningsPerShare: -30, fiftyTwoWeekLow: 140.3, peRatio: null });
      });

      it('keep a fund’s yield and leave out what it does not have', async () => {
        quoteSummary.mockResolvedValueOnce({ assetProfile: {}, calendarEvents: {}, summaryDetail: { currency: 'USD', yield: 0.0042 } });
        expect(await figuresOf('FUND')).toMatchObject({ dividendYield: 0.0042, earningsPerShare: null, nextEarningsDate: null });
      });

      it('leave out a figure in an unknown form without losing the others or the charts', async () => {
        quoteSummary.mockResolvedValueOnce(summary({
          assetProfile: { industry: 7, sector: 'Consumer Defensive', website: 'javascript:alert(1)' },
          calendarEvents: { earnings: { earningsDate: 'soon' } },
          earnings: { financialCurrency: 'EUR', financialsChart: { yearly: [{ date: 2025, revenue: 10 }] } },
          summaryDetail: { beta: {}, marketCap: 5 },
        }));
        const { getCompanyInformation, getFinancials } = await import('../financial-markets');
        expect(await figuresOf('ACME')).toMatchObject({ beta: null, marketCap: 5, nextEarningsDate: null });
        const financials = fakeRes();
        await getFinancials(at('ACME'), financials.res);
        expect(financials.json).toHaveBeenCalledWith(expect.objectContaining({ financials: [expect.objectContaining({ revenue: 10 })] }));
        const info = fakeRes();
        eodhdMocks.search.mockResolvedValue([{ Code: 'ACME', Currency: 'USD', Exchange: 'US', Name: 'Acme Inc' }]);
        await getCompanyInformation(at('ACME'), info.res);
        expect(info.json).toHaveBeenCalledWith({ companyInformation: expect.objectContaining({ industry: null, sector: 'Consumer Defensive', website: null }) });
      });

      it('never call an earnings day that has passed the next one', async () => {
        quoteSummary.mockResolvedValueOnce(summary({ calendarEvents: { earnings: { earningsDate: [new Date('2026-01-28')] } } }));
        expect(await figuresOf('ACME')).toMatchObject({ nextEarningsDate: null });
      });

      it('are not covered for a symbol without any, in a report saved before them, or without a provider for them', async () => {
        quoteSummary.mockResolvedValueOnce({});
        await expect(figuresOf('NONE')).rejects.toBeInstanceOf(NotFoundError);
        await expect(figuresOf('TEST.UNKNOWN')).rejects.toBeInstanceOf(NotFoundError);
        const em = db.em();
        em.create(CompanyReport, { answer: { provider: 'yahoo', value: { currency: null, earnings: [], financials: [] } }, fetchedAt: new Date(), symbol: 'SAVED' }, { partial: true });
        await em.flush();
        await expect(figuresOf('SAVED')).rejects.toBeInstanceOf(NotFoundError);
        vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
        await expect(figuresOf('ACME')).rejects.toBeInstanceOf(NotFoundError);
        expect(quoteSummary).toHaveBeenCalledTimes(1);
      });

      /** /info behind the route's cache of an hour. */
      const infoApp = async () => {
        const { getCompanyInformation } = await import('../financial-markets');
        const app = express();
        app.get('/:ticker', cacheJson(createResponseCache('info-test', { maxBytes: 1024 * 1024, maxEntries: 10 }), 3600_000, (req) => String(req.params['ticker'])), getCompanyInformation);
        return () => request(app).get('/ACME');
      };
      const keptFor = ({ headers }: { headers: Record<string, string> }) => Number(/max-age=(\d+)/.exec(headers['cache-control'] ?? '')?.[1]);

      it('never hold back the name and price, and an answer without them is asked for again minutes later', async () => {
        const info = await infoApp();
        eodhdMocks.search.mockResolvedValue([{ Code: 'ACME', Currency: 'USD', Exchange: 'US', Name: 'Acme Inc' }]);
        eodhdMocks.getQuote.mockResolvedValue({ change_p: 1, close: 10 });
        quoteSummary.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
        const first = await info();
        expect(first.body).toEqual({ companyInformation: expect.objectContaining({ employees: null, name: 'Acme Inc', price: 10 }) });
        expect(keptFor(first)).toBe(300);
        await info();
        expect(eodhdMocks.getQuote).toHaveBeenCalledTimes(1);
      });

      it('come from the saved report while its renewal is slow', async () => {
        const info = await infoApp();
        eodhdMocks.search.mockResolvedValue([{ Code: 'ACME', Currency: 'USD', Exchange: 'US', Name: 'Acme Inc' }]);
        quoteSummary.mockResolvedValueOnce(summary());
        await figuresOf('ACME');
        await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { fetchedAt: new Date(Date.now() - 13 * 3600_000) });
        const renewal = Promise.withResolvers<unknown>();
        quoteSummary.mockReturnValueOnce(renewal.promise);
        const late = await info();
        expect(late.body).toEqual({ companyInformation: expect.objectContaining({ beta: 2.413, sector: 'Consumer Defensive' }) });
        expect(keptFor(late)).toBe(300);
        renewal.resolve(summary({ summaryDetail: { beta: 3 } }));
        await vi.waitFor(async () => { expect(await figuresOf('ACME')).toMatchObject({ beta: 3 }); });
      }, 15_000);

      it('say when they were fetched, not when a later reply without them was', async () => {
        const { getFinancials } = await import('../financial-markets');
        const earnings = { financialCurrency: 'EUR', financialsChart: { yearly: [{ date: 2025, revenue: 10 }] } };
        quoteSummary.mockResolvedValueOnce(summary({ earnings })).mockResolvedValueOnce({ earnings });
        await figuresOf('ACME');
        const old = new Date(Date.now() - 13 * 3600_000);
        await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { fetchedAt: old });
        expect(await figuresOf('ACME')).toMatchObject({ beta: 2.413, source: { asOf: old.toISOString() } });
        const financials = fakeRes();
        await getFinancials(at('ACME'), financials.res);
        const { source } = financials.json.mock.calls[0]?.[0] as { source: { asOf: string } };
        expect(Date.parse(source.asOf)).toBeGreaterThan(Date.now() - 60_000);
        expect(quoteSummary).toHaveBeenCalledTimes(2);
      });

      it('rejects a malformed ticker before contacting Yahoo', async () => {
        await expect(figuresOf('')).rejects.toBeInstanceOf(BadRequestError);
        expect(quoteSummary).not.toHaveBeenCalled();
      });
    });

    it('never sends unsupported exchange codes or crypto pairs as US listings', async () => {
      const { getFinancials } = await import('../financial-markets');
      for (const ticker of ['TEST.UNKNOWN', 'BTC-USD.CC', 'BTC-USD', 'TEST.INDX']) {
        const { json, res } = fakeRes();
        await getFinancials({ params: { ticker } } as unknown as Request, res);
        expect(json).toHaveBeenCalledWith(expect.objectContaining({ financials: [] }));
      }
      expect(quoteSummary).not.toHaveBeenCalled();
    });

    it('distinguishes upstream failures from an empty report and retries after failures', async () => {
      const { getEarnings } = await import('../financial-markets');
      const req = { params: { ticker: 'TEST.US' } } as unknown as Request;
      const { json, res } = fakeRes();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { headers: { 'Retry-After': '90' }, status: 429 })));
      quoteSummary.mockImplementationOnce((_symbol: string, _params: unknown, options: { fetch: typeof fetch }) => options.fetch('https://example.test/'))
        .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
        .mockResolvedValueOnce({ earnings: { financialsChart: { yearly: 'invalid' } } })
        .mockResolvedValueOnce({});
      const retryDue = () => db.em().nativeUpdate(CompanyReport, { symbol: 'TEST.US' }, { nextAttemptAt: new Date(0) });
      await expect(getEarnings(req, res)).rejects.toMatchObject({ retryAfter: 90, status: 429 });
      await retryDue();
      await expect(getEarnings(req, res)).rejects.toBeInstanceOf(GatewayTimeoutError);
      await retryDue();
      await expect(getEarnings(req, res)).rejects.toBeInstanceOf(BadGatewayError);
      await retryDue();
      await getEarnings(req, res);
      expect(quoteSummary).toHaveBeenCalledWith('TEST', expect.anything(), expect.anything());
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ earnings: [] }));
    });
  });

  describe('getFinancials', () => {
    it('keeps the coverage response when the operator omits Yahoo', async () => {
      vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
      const { getFinancials } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await expect(getFinancials(req, res)).rejects.toBeInstanceOf(NotFoundError);
      expect(eodhdMocks.search).not.toHaveBeenCalled();
      expect(eodhdMocks.getQuote).not.toHaveBeenCalled();
      expect(eodhdMocks.getEndOfDayPrices).not.toHaveBeenCalled();
      expect(eodhdMocks.getDividends).not.toHaveBeenCalled();
    });

    it('rejects a malformed ticker before contacting Yahoo', async () => {
      const { getFinancials } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: '' } } as unknown as Request;

      await expect(getFinancials(req, res)).rejects.toBeInstanceOf(BadRequestError);
    });
  });

  describe('getQuote', () => {
    it('returns a quote DTO from EODHD realTime data', async () => {
      eodhdMocks.getQuote.mockResolvedValue({
        change: 2.24,
        change_p: 1.2213,
        close: 185.64,
        code: 'AAPL',
        gmtoffset: 0,
        high: 186.0,
        low: 183.5,
        open: 184.0,
        previousClose: 183.4,
        timestamp: 1767340800,
        volume: 50_000_000,
      });
      const { getQuote } = await import('../financial-markets');
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await getQuote(req, res);

      expect(json).toHaveBeenCalledWith({
        change: 2.24,
        changePercent: 1.2213,
        currency: null,
        marketState: null,
        name: null,
        price: 185.64,
        source: { asOf: new Date(1767340800 * 1000).toISOString(), provider: 'eodhd' },
        symbol: 'AAPL',
        timestamp: new Date(1767340800 * 1000).toISOString(),
        volume: 50_000_000,
      });
    });

    const quoteOf = (code: string) => ({ change: 1, change_p: 1, close: 100, code, timestamp: 1767340800, volume: 1000 });
    const listing = (Code: string, Exchange: string, Currency: string) => ({ Code, Country: '', Currency, Exchange, ISIN: '', Name: `${Code} plc`, Type: 'Common Stock' });

    it('uses the quote timestamp for its freshness and keeps the price when that timestamp is unusable', async () => {
      const { getQuote } = await import('../financial-markets');
      const valid = quoteOf('EXMP');
      eodhdMocks.getQuote.mockResolvedValue(valid);
      const { json, res } = fakeRes();
      await getQuote({ params: { ticker: 'EXMP' } } as unknown as Request, res);
      const asOf = new Date(valid.timestamp * 1000).toISOString();
      expect(json.mock.calls[0]?.[0]).toMatchObject({ price: 100, source: { asOf }, timestamp: asOf });

      eodhdMocks.getQuote.mockResolvedValue({ ...valid, code: 'OTHER', timestamp: 1e15 });
      await getQuote({ params: { ticker: 'OTHER' } } as unknown as Request, res);
      expect(json.mock.calls[1]?.[0]).toMatchObject({ price: 100, source: { asOf: null }, timestamp: null });
    });

    it("returns the listing's currency with the quote", async () => {
      eodhdMocks.getQuote.mockResolvedValue(quoteOf('EXMP'));
      eodhdMocks.search.mockResolvedValue([listing('EXMPL', 'US', 'USD'), listing('EXMP', 'XETRA', 'EUR')]);
      const { getQuote } = await import('../financial-markets');
      const { json, res } = fakeRes();

      await getQuote({ params: { ticker: 'EXMP' } } as unknown as Request, res);

      expect(json.mock.calls[0]?.[0]).toMatchObject({ currency: 'EUR', price: 100 });
    });

    it('matches an exchange-qualified ticker to the listing on that exchange', async () => {
      eodhdMocks.getQuote.mockResolvedValue(quoteOf('EXMP'));
      eodhdMocks.search.mockResolvedValue([listing('EXMP', 'US', 'USD'), listing('EXMP', 'LSE', 'GBP')]);
      const { getQuote } = await import('../financial-markets');
      const { json, res } = fakeRes();

      await getQuote({ params: { ticker: 'EXMP.LSE' } } as unknown as Request, res);

      expect(json.mock.calls[0]?.[0]).toMatchObject({ currency: 'GBP' });
    });

    it('leaves the currency unknown when listings of the symbol trade in different currencies', async () => {
      eodhdMocks.getQuote.mockResolvedValue(quoteOf('EXMP'));
      eodhdMocks.search.mockResolvedValue([listing('EXMP', 'US', 'USD'), listing('EXMP', 'LSE', 'GBP')]);
      const { getQuote } = await import('../financial-markets');
      const { json, res } = fakeRes();

      await getQuote({ params: { ticker: 'EXMP' } } as unknown as Request, res);

      expect(json.mock.calls[0]?.[0]).toMatchObject({ currency: null, price: 100 });
    });

    it('still answers the quote, with no currency, when the search fails', async () => {
      eodhdMocks.getQuote.mockResolvedValue(quoteOf('EXMP'));
      eodhdMocks.search.mockRejectedValue(new Error('provider timeout'));
      const { getQuote } = await import('../financial-markets');
      const { json, res } = fakeRes();

      await getQuote({ params: { ticker: 'EXMP' } } as unknown as Request, res);

      expect(json.mock.calls[0]?.[0]).toMatchObject({ currency: null, price: 100 });
    });

    it('propagates a provider error through handleEodhdError when EODHD rejects', async () => {
      eodhdMocks.getQuote.mockRejectedValue(new Error('not found'));
      const { getQuote } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: 'ZZZINVALID' } } as unknown as Request;

      await expect(getQuote(req, res)).rejects.toThrow('not found');
    });
  });

  describe('getHistoricalPrice', () => {
    // This endpoint fetches from EODHD.
    const EODHD_SOURCE = { asOf: null, provider: 'eodhd' } as const;

    it('merges dividends into price history by date and projects to the stable DTO', async () => {
      const { getHistoricalPrice } = await import('../financial-markets');
      eodhdMocks.getEndOfDayPrices.mockResolvedValue([
        { close: 100, date: '2026-01-01' },
        { close: 110, date: '2026-01-02' },
      ]);
      // EODHD's getDividends returns the per-share dividend cash amount in
      // `value` (not an adjusted-close price). The controller merges that
      // value in by date.
      eodhdMocks.getDividends.mockResolvedValue([{ date: '2026-01-02', value: 0.5 }]);
      const { json, res } = fakeRes();
      const req = {
        params: { ticker: 'AAPL' },
        query: { includeDividends: 'true' },
      } as unknown as Request;

      await getHistoricalPrice(req, res);

      expect(json).toHaveBeenCalledWith({
        prices: [
          { adjClose: null, close: 100, date: '2026-01-01', high: null, low: null, open: null, volume: null },
          { adjClose: 0.5, close: 110, date: '2026-01-02', high: null, low: null, open: null, volume: null },
        ],
        source: EODHD_SOURCE,
        symbol: 'AAPL',
      });
    });

    it('returns historical prices with dividend amounts merged in when includeDividends is true', async () => {
      const { getHistoricalPrice } = await import('../financial-markets');
      eodhdMocks.getEndOfDayPrices.mockResolvedValue([
        { adjusted_close: 185.64, close: 185.64, date: '2026-01-02', high: 186.0, low: 183.5, open: 184.0, volume: 50_000_000 },
      ]);
      eodhdMocks.getDividends.mockResolvedValue([{ date: '2026-01-02', value: 0.24 }]);
      const { json, res } = fakeRes();
      const req = {
        params: { ticker: 'AAPL' },
        query: { from: '2026-01-01', includeDividends: 'true', to: '2026-01-31' },
      } as unknown as Request;

      await getHistoricalPrice(req, res);

      expect(eodhdMocks.getEndOfDayPrices).toHaveBeenCalledWith('AAPL', { from: '2026-01-01', to: '2026-01-31' });
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          prices: [expect.objectContaining({ adjClose: 0.24, close: 185.64, date: '2026-01-02' })],
        }),
      );
    });

    it('does not fetch dividends and returns null adjClose when includeDividends is false', async () => {
      const { getHistoricalPrice } = await import('../financial-markets');
      eodhdMocks.getEndOfDayPrices.mockResolvedValue([{ close: 100, date: '2026-01-01' }]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' }, query: {} } as unknown as Request;

      await getHistoricalPrice(req, res);

      expect(eodhdMocks.getDividends).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith({
        prices: [{ adjClose: null, close: 100, date: '2026-01-01', high: null, low: null, open: null, volume: null }],
        source: EODHD_SOURCE,
        symbol: 'AAPL',
      });
    });

    it('drops price rows whose date is unparseable', async () => {
      const { getHistoricalPrice } = await import('../financial-markets');
      eodhdMocks.getEndOfDayPrices.mockResolvedValue([
        { close: 100, date: '2026-01-01' },
        { close: 101, date: 'bad-date' },
        { close: 102, date: '2026-02-29' },
        { close: 103, date: '2026' },
      ]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' }, query: {} } as unknown as Request;

      await getHistoricalPrice(req, res);

      expect(json).toHaveBeenCalledWith({
        prices: [{ adjClose: null, close: 100, date: '2026-01-01', high: null, low: null, open: null, volume: null }],
        source: EODHD_SOURCE,
        symbol: 'AAPL',
      });
    });
  });

  describe('searchTicker', () => {
    // This endpoint fetches from EODHD.
    const EODHD_SOURCE = { asOf: null, provider: 'eodhd' } as const;

    it('returns an empty list with the source metadata for a blank search term', async () => {
      const { searchTicker } = await import('../financial-markets');
      const { json, res } = fakeRes();
      const req = { query: { searchTerm: '  ' } } as unknown as Request;

      await searchTicker(req, res);

      expect(json).toHaveBeenCalledWith({ results: [], source: EODHD_SOURCE });
      expect(eodhdMocks.search).not.toHaveBeenCalled();
    });

    it('returns an empty list when the search term is absent', async () => {
      const { searchTicker } = await import('../financial-markets');
      const { json, res } = fakeRes();
      const req = { query: {} } as unknown as Request;

      await searchTicker(req, res);

      expect(json).toHaveBeenCalledWith({ results: [], source: EODHD_SOURCE });
      expect(eodhdMocks.search).not.toHaveBeenCalled();
    });

    it.each([
      ['XETRA', 'DUAL.XETRA', 'EUR'],
      ['US', 'DUAL', 'USD'],
    ])('opens and prices the selected %s ETF even when another market comes first', async (exchange, symbol, currency) => {
      const { getCompanyInformation, searchTicker } = await import('../financial-markets');
      const listings = [
        { Code: 'DUAL', Currency: 'USD', Exchange: 'US', Name: 'Income ETF', Type: 'ETF' },
        { Code: 'DUAL', Currency: 'EUR', Exchange: 'XETRA', Name: 'World ETF', Type: 'ETF' },
      ];
      eodhdMocks.search.mockResolvedValue(exchange === 'US' ? listings.reverse() : listings);
      eodhdMocks.getQuote.mockResolvedValue({ close: 27 });
      const search = fakeRes();
      await searchTicker({ query: { searchTerm: 'DUAL' } } as unknown as Request, search.res);
      const { results } = search.json.mock.calls[0]?.[0] as { results: { exchange: string; name: string; symbol: string }[] };
      const selected = results.find((row) => row.exchange === exchange);
      expect(selected?.symbol).toBe(symbol);

      const detail = fakeRes();
      await getCompanyInformation({ params: { ticker: selected?.symbol } } as unknown as Request, detail.res);
      expect(detail.json.mock.calls[0]?.[0]).toMatchObject({
        companyInformation: { currency, exchange, name: selected?.name, price: 27, symbol },
      });
      expect(eodhdMocks.getQuote).toHaveBeenCalledWith(symbol);
    });

    it('does not substitute a different exchange when the selected listing disappears', async () => {
      const { getCompanyInformation } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([{ Code: 'DUAL', Currency: 'USD', Exchange: 'US', Name: 'Income ETF', Type: 'ETF' }]);
      const { json, res } = fakeRes();
      await getCompanyInformation({ params: { ticker: 'DUAL.XETRA' } } as unknown as Request, res);
      expect(eodhdMocks.search).toHaveBeenCalledWith('DUAL', { exchange: 'XETRA' });
      expect(json).toHaveBeenCalledWith({ companyInformation: null });
    });

    it('returns mapped results from a single EODHD search call', async () => {
      const { searchTicker } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        {
          Code: 'AAPL',
          Country: 'USA',
          Currency: 'USD',
          Exchange: 'US',
          ISIN: 'US0378331005',
          Name: 'Apple Inc',
          previousClose: 185.64,
          previousCloseDate: '2026-01-02',
          Type: 'Common Stock',
        },
      ]);
      const { json, res } = fakeRes();
      const req = { query: { searchTerm: 'Apple' } } as unknown as Request;

      await searchTicker(req, res);

      expect(eodhdMocks.search).toHaveBeenCalledWith('Apple');
      expect(json).toHaveBeenCalledWith({
        results: [{ currency: 'USD', exchange: 'US', name: 'Apple Inc', symbol: 'AAPL', type: 'Common Stock' }],
        source: EODHD_SOURCE,
      });
    });

    it('accepts an ISIN as the query string in the same single call (no fallback chain)', async () => {
      const { searchTicker } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([
        {
          Code: 'AAPL',
          Country: 'USA',
          Currency: 'USD',
          Exchange: 'US',
          ISIN: 'US0378331005',
          Name: 'Apple Inc',
          previousClose: 185.64,
          previousCloseDate: '2026-01-02',
          Type: 'Common Stock',
        },
      ]);
      const { json, res } = fakeRes();
      const req = { query: { searchTerm: 'US0378331005' } } as unknown as Request;

      await searchTicker(req, res);

      expect(eodhdMocks.search).toHaveBeenCalledWith('US0378331005');
      expect(eodhdMocks.search).toHaveBeenCalledTimes(1);
      expect(json).toHaveBeenCalledWith({
        results: [{ currency: 'USD', exchange: 'US', name: 'Apple Inc', symbol: 'AAPL', type: 'Common Stock' }],
        source: EODHD_SOURCE,
      });
    });

    it('returns an empty list when EODHD finds no matches', async () => {
      const { searchTicker } = await import('../financial-markets');
      eodhdMocks.search.mockResolvedValue([]);
      const { json, res } = fakeRes();
      const req = { query: { searchTerm: 'ZZZNONE' } } as unknown as Request;

      await searchTicker(req, res);

      expect(json).toHaveBeenCalledWith({ results: [], source: EODHD_SOURCE });
    });
  });

  describe('getEarnings', () => {
    it('keeps the coverage response when the operator omits Yahoo', async () => {
      vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
      const { getEarnings } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await expect(getEarnings(req, res)).rejects.toBeInstanceOf(NotFoundError);
      expect(eodhdMocks.search).not.toHaveBeenCalled();
      expect(eodhdMocks.getQuote).not.toHaveBeenCalled();
      expect(eodhdMocks.getEndOfDayPrices).not.toHaveBeenCalled();
      expect(eodhdMocks.getDividends).not.toHaveBeenCalled();
    });

    it('rejects a malformed ticker before contacting Yahoo', async () => {
      const { getEarnings } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: '' } } as unknown as Request;

      await expect(getEarnings(req, res)).rejects.toBeInstanceOf(BadRequestError);
    });
  });

  describe('getNews (stubbed, not covered by the EODHD plan)', () => {
    it('throws NotFoundError without calling any provider', async () => {
      const { getNews } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: 'AAPL' }, query: {} } as unknown as Request;

      await expect(getNews(req, res)).rejects.toBeInstanceOf(NotFoundError);
      expect(eodhdMocks.search).not.toHaveBeenCalled();
      expect(eodhdMocks.getQuote).not.toHaveBeenCalled();
      expect(eodhdMocks.getEndOfDayPrices).not.toHaveBeenCalled();
      expect(eodhdMocks.getDividends).not.toHaveBeenCalled();
    });

    it('still validates the request before stubbing (400 beats 404 on a malformed ticker)', async () => {
      const { getNews } = await import('../financial-markets');
      const { res } = fakeRes();
      const req = { params: { ticker: '' }, query: {} } as unknown as Request;

      await expect(getNews(req, res)).rejects.toBeInstanceOf(BadRequestError);
    });
  });

  describe('getHistoricalDividend', () => {
    // This endpoint fetches from EODHD.
    const EODHD_SOURCE = { asOf: null, provider: 'eodhd' } as const;

    it('projects dividend rows and drops entries whose date is unparseable', async () => {
      const { getHistoricalDividend } = await import('../financial-markets');
      // EODHD's dividend value is already the per-share cash amount; both DTO
      // fields (adjAmount/amount) carry that same value — not a fallback.
      eodhdMocks.getDividends.mockResolvedValue([
        { date: '2026-02-10', value: 0.24 },
        { date: 'bad-date', value: 0.22 },
      ]);
      const { json, res } = fakeRes();
      const req = { params: { ticker: 'AAPL' } } as unknown as Request;

      await getHistoricalDividend(req, res);

      expect(eodhdMocks.getDividends).toHaveBeenCalledWith('AAPL');
      expect(json).toHaveBeenCalledWith({
        dividends: [{ adjAmount: 0.24, amount: 0.24, date: '2026-02-10' }],
        source: EODHD_SOURCE,
        symbol: 'AAPL',
      });
    });
  });
});

/*
 * How many times one quote request asks the market-data provider. A quote needs the price and,
 * for its currency, the symbol's listing; the listing hardly ever changes, so it is asked for
 * once per symbol and kept, and the asset screen's quote and company card share both calls.
 */
describe('provider calls behind a ticker quote', () => {
  const T0 = new Date('2026-11-29T18:50:00.000Z').getTime();
  const quoteOf = (code: string) => ({ change: 1, change_p: 1, close: 100, code, timestamp: 1767340800, volume: 1000 });
  const listing = (Code: string, Exchange: string, Currency: string) => ({ Code, Country: 'USA', Currency, Exchange, ISIN: '', Name: `${Code} Inc`, Type: 'Common Stock' });
  const calls = () => ({ quote: eodhdMocks.getQuote.mock.calls.length, search: eodhdMocks.search.mock.calls.length });

  async function quote(ticker: string) {
    const { getQuote } = await import('../financial-markets');
    const { json, res } = fakeRes();
    await getQuote({ params: { ticker } } as unknown as Request, res);
    return json.mock.calls[0]?.[0] as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearMarketDataMemos();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    // EODHD set up, so it is the server's first search provider and its listings are kept a week.
    vi.stubEnv('EODHD_API_KEY', 'test-key');
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
    eodhdMocks.getQuote.mockImplementation((ticker: string) => Promise.resolve(quoteOf(ticker)));
    eodhdMocks.search.mockResolvedValue([listing('AAPL', 'US', 'USD')]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('asks for the price and the listing once each on a cold request', async () => {
    await expect(quote('AAPL.US')).resolves.toMatchObject({ currency: 'USD', price: 100 });
    expect(calls()).toEqual({ quote: 1, search: 1 });
  });

  it('asks only for the price on a later request for the same symbol, keeping its currency', async () => {
    await quote('AAPL.US');
    vi.setSystemTime(T0 + QUOTE_TTL_MS + 1);

    await expect(quote('AAPL.US')).resolves.toMatchObject({ currency: 'USD', price: 100 });
    expect(calls()).toEqual({ quote: 2, search: 1 });
  });

  it('asks the provider nothing for a request within a minute of the last one', async () => {
    await quote('AAPL.US');
    await quote('AAPL.US');
    expect(calls()).toEqual({ quote: 1, search: 1 });
  });

  it('looks the listing up again after a week', async () => {
    await quote('AAPL.US');
    vi.setSystemTime(T0 + LISTING_TTL_MS + 1);

    await quote('AAPL.US');
    expect(calls()).toEqual({ quote: 2, search: 2 });
  });

  it('keeps a symbol the search does not know for an hour only', async () => {
    eodhdMocks.search.mockResolvedValue([]);
    await expect(quote('NEWCO.US')).resolves.toMatchObject({ currency: null });
    vi.setSystemTime(T0 + QUOTE_TTL_MS + 1);
    await quote('NEWCO.US');
    expect(calls().search).toBe(1);

    eodhdMocks.search.mockResolvedValue([listing('NEWCO', 'US', 'USD')]);
    vi.setSystemTime(T0 + EMPTY_LISTING_TTL_MS + 1);
    await expect(quote('NEWCO.US')).resolves.toMatchObject({ currency: 'USD' });
    expect(calls().search).toBe(2);
  });

  it('shares one price and one listing call between concurrent quote and company requests for a symbol', async () => {
    const { getCompanyInformation } = await import('../financial-markets');
    const company = fakeRes();

    const [quoted] = await Promise.all([
      quote('AAPL.US'),
      quote('AAPL.US'),
      getCompanyInformation({ params: { ticker: 'AAPL.US' } } as unknown as Request, company.res),
    ]);

    expect(quoted).toMatchObject({ currency: 'USD', price: 100 });
    expect(company.json.mock.calls[0]?.[0]).toMatchObject({ companyInformation: { currency: 'USD', name: 'AAPL Inc', price: 100 } });
    expect(calls()).toEqual({ quote: 1, search: 1 });
  });

  it('asks separately for each symbol', async () => {
    await Promise.all([quote('AAPL.US'), quote('NVDA.US'), quote('GOOGL.US')]);
    expect(calls()).toEqual({ quote: 3, search: 3 });
  });

  it('keeps no failed listing search: the next request asks again and gets the currency', async () => {
    eodhdMocks.search.mockRejectedValueOnce(new Error('provider timeout'));
    await expect(quote('AAPL.US')).resolves.toMatchObject({ currency: null, price: 100 });

    vi.setSystemTime(T0 + QUOTE_TTL_MS + 1);
    await expect(quote('AAPL.US')).resolves.toMatchObject({ currency: 'USD', price: 100 });
    expect(calls().search).toBe(2);
  });

  it('keeps no failed or unknown quote: the next request asks the provider again', async () => {
    eodhdMocks.getQuote.mockRejectedValueOnce(new NotFoundError('Market data not found for this request'));
    await expect(quote('AAPL.US')).rejects.toBeInstanceOf(NotFoundError);

    await expect(quote('AAPL.US')).resolves.toMatchObject({ price: 100 });
    expect(calls()).toEqual({ quote: 2, search: 1 });
  });
});
