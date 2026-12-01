import { EodhdError } from '@wondermoney/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { getCompanyInformation, getEarnings, getFinancials, getFundamentals } from '@controller/financial-markets';

const provider = vi.hoisted(() => ({ fundamentals: vi.fn(), quote: vi.fn(), search: vi.fn() }));
vi.mock('@service/market-data/registry', () => ({ marketData: () => provider }));

// Representative provider shapes: statement amounts are strings; EPS dates are
// reporting dates while `date` is the fiscal quarter the earnings describe.
const raw = {
  Earnings: {
    History: {
      '2026-09-30': { currency: 'USD', date: '2026-09-30', epsActual: 1.7, epsEstimate: 1.6, reportDate: '2026-10-29' },
      '2026-12-31': { currency: 'USD', date: '2026-12-31', epsActual: null, epsEstimate: 2, reportDate: '2027-01-28' },
    },
  },
  'Financials::Income_Statement': {
    currency_symbol: 'EUR',
    quarterly: {},
    yearly: {
      '2025-09-30': {
        date: '2025-09-30',
        grossProfit: null,
        netIncome: '100.00',
        operatingIncome: '120.00',
        totalRevenue: '300.00',
      },
      '2026-09-30': {
        date: '2026-09-30',
        grossProfit: '0.00',
        netIncome: '-25.50',
        operatingIncome: '90.00',
        totalRevenue: '350.00',
      },
    },
  },
  General: { Code: 'AAPL', CurrencyCode: 'USD', UpdatedAt: '2026-11-30' },
  Highlights: {
    DividendYield: 0.004,
    EarningsShare: '6.5',
    MarketCapitalization: 3_000_000_000_000,
    PERatio: 30,
    ReturnOnEquityTTM: 0.4,
  },
  Technicals: { '52WeekHigh': 250, '52WeekLow': 150, Beta: 1.1 },
  Valuation: { PriceBookMRQ: 40, PriceSalesTTM: 8 },
};

beforeEach(() => {
  provider.search
    .mockReset()
    .mockResolvedValue({
      provider: 'eodhd',
      value: [{ Code: 'AAPL', Country: 'US', Currency: 'USD', Exchange: 'US', Name: 'Example Company' }],
    });
  provider.quote.mockReset().mockResolvedValue({ provider: 'eodhd', value: { change_p: 1.5, close: 123 } });
  provider.fundamentals.mockReset().mockResolvedValue({ provider: 'eodhd', value: raw });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('market details from available fundamentals', () => {
  it('enriches the company profile while keeping its price tied to the live quote', async () => {
    provider.fundamentals.mockResolvedValue({
      provider: 'eodhd',
      value: {
        ...raw,
        General: {
          ...raw.General,
          Description: 'Makes example products.',
          FullTimeEmployees: '1000',
          Industry: 'Electronics',
          LogoURL: '/img/logos/US/example.png',
          Name: 'Example Company',
          Officers: { '0': { Name: 'Example Leader', Title: 'CEO' } },
          Sector: 'Technology',
          WebURL: 'https://company.example',
        },
      },
    });
    const json = vi.fn();
    await getCompanyInformation(mockReq({ params: { ticker: 'AAPL' } }), mockRes({ json }));
    expect(json).toHaveBeenCalledWith({
      companyInformation: expect.objectContaining({
        beta: 1.1,
        ceo: 'Example Leader',
        changePercentage: 1.5,
        description: 'Makes example products.',
        employees: 1000,
        image: 'https://eodhd.com/img/logos/US/example.png',
        industry: 'Electronics',
        price: 123,
        sector: 'Technology',
        website: 'https://company.example',
      }),
    });
  });

  it('does not turn absent or invalid numeric metrics into zero', async () => {
    provider.fundamentals.mockResolvedValue({
      provider: 'eodhd',
      value: {
        ...raw,
        Highlights: { DividendYield: 0, EarningsShare: 'n/a', MarketCapitalization: '', PERatio: null },
      },
    });
    const json = vi.fn();
    await getFundamentals(mockReq({ params: { ticker: 'AAPL' } }), mockRes({ json }));
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ dividendYield: 0, earningsPerShare: null, marketCap: null, peRatio: null }),
    );
  });

  it('reports a denied fundamentals entitlement as unavailable data', async () => {
    provider.fundamentals.mockRejectedValue(new EodhdError('denied', 'auth_error', 403));
    await expect(getFundamentals(mockReq({ params: { ticker: 'AAPL' } }), mockRes())).rejects.toMatchObject({
      status: 404,
    });
  });

  it('keeps credential and network failures retryable instead of reporting missing data', async () => {
    provider.fundamentals.mockRejectedValue(new EodhdError('invalid key', 'auth_error', 401));
    await expect(getFundamentals(mockReq({ params: { ticker: 'AAPL' } }), mockRes())).rejects.toMatchObject({
      status: 500,
    });
    provider.fundamentals.mockRejectedValue(new EodhdError('timeout', 'timeout', 504));
    await expect(getEarnings(mockReq({ params: { ticker: 'AAPL' } }), mockRes())).rejects.toMatchObject({
      status: 504,
    });
  });

  it('returns available metrics rather than an unconditional 404', async () => {
    const json = vi.fn();
    await getFundamentals(mockReq({ params: { ticker: 'AAPL' } }), mockRes({ json }));
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        dividendYield: 0.004,
        earningsPerShare: 6.5,
        fiftyTwoWeekHigh: 250,
        marketCap: 3_000_000_000_000,
        nextEarningsDate: '2027-01-28',
        peRatio: 30,
        reportingCurrency: 'USD',
        source: { asOf: '2026-11-30T00:00:00.000Z', provider: 'eodhd' },
        symbol: 'AAPL',
      }),
    );
  });

  it('keeps missing values, zeros, losses and the statement currency distinct', async () => {
    const json = vi.fn();
    await getFinancials(mockReq({ params: { ticker: 'AAPL' } }), mockRes({ json }));
    expect(json).toHaveBeenCalledWith({
      currency: 'EUR',
      financials: [
        { grossProfit: 0, netIncome: -25.5, operatingIncome: 90, period: '2026-09-30', revenue: 350 },
        { grossProfit: null, netIncome: 100, operatingIncome: 120, period: '2025-09-30', revenue: 300 },
      ],
      source: { asOf: '2026-11-30T00:00:00.000Z', provider: 'eodhd' },
      symbol: 'AAPL',
    });
  });

  it('separates reported EPS from future estimates and retains fiscal periods and currencies', async () => {
    const json = vi.fn();
    await getEarnings(mockReq({ params: { ticker: 'AAPL' } }), mockRes({ json }));
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        earnings: [
          {
            currency: 'USD',
            date: '2027-01-28',
            eps: null,
            epsEstimated: 2,
            period: '2026-12-31',
            revenue: null,
            revenueEstimated: null,
          },
          {
            currency: 'USD',
            date: '2026-10-29',
            eps: 1.7,
            epsEstimated: 1.6,
            period: '2026-09-30',
            revenue: null,
            revenueEstimated: null,
          },
        ],
      }),
    );
  });
});
