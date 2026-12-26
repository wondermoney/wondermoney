import { format, startOfYear, subDays, subMonths } from 'date-fns';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { Currency } from '@entity/Currency';

const portfolioHoldingsServiceMock = vi.hoisted(() => ({
  getInvestmentCashFlows: vi.fn().mockResolvedValue([]),
  getPortfolioHoldings: vi.fn(),
  getPortfoliosHoldings: vi.fn(),
  getRealizedGains: vi.fn(),
}));
const assetPriceServiceMock = vi.hoisted(() => ({
  ensureRecentAssetPrice: vi.fn(),
  getBenchmarkHistoricalPrices: vi.fn(),
  getPricesAsOf: vi.fn(),
}));
vi.mock('../financial-asset.service', () => ({ resolveOrCreateFinancialAsset: vi.fn() }));
const snapshotServiceMock = vi.hoisted(() => ({
  backfillSnapshotsForPortfolio: vi.fn(),
  withoutRecordedZeros: vi.fn(async (snapshots: unknown[]) => snapshots),
}));

vi.mock('@app/app', () => ({ DI: { em: {} } }));
// The period measure reads snapshots through the database module: the same mocked `DI`.
vi.mock('@app/database/di', async () => ({ DI: (await import('@app/app')).DI }));
vi.mock('../portfolio-holdings.service', () => ({ default: portfolioHoldingsServiceMock }));
vi.mock('../asset-price.service', () => ({ default: assetPriceServiceMock }));
vi.mock('../portfolio-snapshot.service', () => ({ default: snapshotServiceMock }));

import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';
import { DI } from '@app/app';
import { Appuser } from '@entity/Appuser';

import { getPreferredSnapshotTotalValue } from '../portfolio-currency.utils';
import { type Period, PortfolioDashboardService } from '../portfolio-dashboard.service';
import { calculateCostBasis, getPeriodStartDate } from '../portfolio-dashboard.utils';
import portfolioTransactionService from '../portfolio-transaction.service';

/** `getKysely` for a database that answers every query with `rows`. */
const databaseReturning = (rows: unknown[]) => vi.fn(() => kyselyDouble(() => rows).db);

/** `findOne` that finds the portfolio itself and no period-start snapshot. */
const portfolioWithoutSnapshots = (portfolio: Record<string, unknown>) =>
  vi.fn(async (_entity: unknown, where: { portfolioKey?: unknown }) => (typeof where.portfolioKey === 'number' ? portfolio : null));

describe('portfolio dashboard service', () => {
  const service = new PortfolioDashboardService();
  const appuser = entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) });
  function setupDashboardMocks() {
    Object.assign(DI.em, {
      find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]),
      findOne: vi.fn(),
    });
    portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
      {
        allocation: 100,
        currentValue: 280.42,
        financialAssetSymbol: 'AAPL',
        unrealizedGains: 190.42,
        unrealizedGainsPercentage: 211.58,
      },
    ]);
    portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue([
      {
        currentValue: 280.42,
        financialAssetKey: 1,
        unrealizedGains: 190.42,
      },
    ]);
    portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ totalCostBasisOfSold: 0, totalRealizedGains: 0 });
    assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValue([
      { date: '2024-01-01', value: 100 },
      { date: '2024-01-02', value: 101 },
    ]);
  }

  describe('getPeriodStartDate', () => {
    it('returns 1 month ago for 1M', () => {
      const result = getPeriodStartDate('1M');
      const expected = subMonths(new Date(), 1);
      expect(Math.abs(result.getTime() - expected.getTime())).toBeLessThan(1000);
    });

    it('uses the calendar anniversary for 1Y when the interval includes leap day', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2024, 2, 1, 12));
        expect(getPeriodStartDate('1Y')).toEqual(new Date(2023, 2, 1, 12));
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns start of year for YTD', () => {
      const result = getPeriodStartDate('YTD');
      const expected = startOfYear(new Date());
      expect(result.getTime()).toBe(expected.getTime());
    });

    it('uses firstTransactionDate for ALL when provided', () => {
      const firstDate = new Date('2020-01-01');
      const result = getPeriodStartDate('ALL', firstDate);
      expect(result).toEqual(firstDate);
    });

    it('defaults to 10 years ago for ALL without firstTransactionDate', () => {
      const result = getPeriodStartDate('ALL');
      const tenYearsAgo = subDays(new Date(), 365 * 10);
      expect(Math.abs(result.getTime() - tenYearsAgo.getTime())).toBeLessThan(1000);
    });

    it('defaults to YTD for unknown period', () => {
      const result = getPeriodStartDate('UNKNOWN' as Period);
      const expected = startOfYear(new Date());
      expect(result.getTime()).toBe(expected.getTime());
    });
  });

  describe('calculateCostBasis', () => {
    it('calculates cost basis from holdings', () => {
      const holdings = [
        { averageBuyPrice: 100, quantity: 10 },
        { averageBuyPrice: 50, quantity: 20 },
      ];
      expect(calculateCostBasis(holdings)).toBe(2000); // 1000 + 1000
    });

    it('returns 0 for empty holdings', () => {
      expect(calculateCostBasis([])).toBe(0);
    });
  });

  describe('snapshot currency preference', () => {
    it('prefers appuser snapshot value for aggregate reads', () => {
      expect(
        getPreferredSnapshotTotalValue({
          appuserCurrencyTotalValue: 106,
          totalValue: 100,
        }),
      ).toBe(106);
    });
  });

  describe('period return semantics', () => {
    it('returns null period return when there is value but no baseline snapshot', async () => {
      setupDashboardMocks();
      const findOneMock = vi.fn();
      Object.assign(DI.em, { find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]), findOne: findOneMock });
      findOneMock.mockResolvedValueOnce({ name: 'Main', portfolioKey: 1 });
      findOneMock.mockResolvedValueOnce(null);

      const result = await service.getPortfolioDashboard(appuser, 1, 'YTD');

      expect(result.summary.periodReturn).toBeNull();
    });

    it('returns null aggregate period return when there is value but no baseline snapshot', async () => {
      setupDashboardMocks();
      const findOneMock = vi.fn().mockResolvedValue(null);
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]),
        findOne: findOneMock,
      });

      const result = await service.getAggregateDashboard(appuser, 'YTD');

      expect(result.summary.periodReturn).toBeNull();
    });
  });

  describe('period return excludes money put in during the period', () => {
    const yearStart = getPeriodStartDate('YTD');
    const day = (offset: number) => new Date(yearStart.getTime() + offset * 86_400_000);
    // Three monthly buys of €1,000 into a portfolio worth €10,000 when the year opened.
    const monthlyBuys = [5, 35, 65].map((offset) => ({ amount: -1000, currencyCode: 'EUR', date: day(offset), kind: 'BUY' as const }));
    const holdingWorth = (currentValue: number) => [
      { allocation: 100, currentValue, financialAssetKey: 1, financialAssetSymbol: 'VWCE', unrealizedGains: 0, unrealizedGainsPercentage: 0 },
    ];

    function setupYear(currentValue: number) {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue(holdingWorth(currentValue));
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue(holdingWorth(currentValue));
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockResolvedValue(monthlyBuys);
      const yearOpenSnapshot = { appuserCurrencyKey: { code: 'EUR' }, appuserCurrencyTotalValue: 10000, portfolioKey: { portfolioKey: 7, portfolioOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }, snapshotDate: day(-1), totalValue: 10000 };
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Long-term', portfolioKey: 7 }]),
        findOne: vi.fn(async (_entity: unknown, where: { portfolioKey?: unknown }) =>
          typeof where.portfolioKey === 'number' ? { name: 'Long-term', portfolioKey: 7 } : yearOpenSnapshot),
      });
    }

    it('shows no return on a portfolio whose growth is only new money', async () => {
      setupYear(13000);

      const single = await service.getPortfolioDashboard(appuser, 7, 'YTD');
      const aggregate = await service.getAggregateDashboard(appuser, 'YTD');

      expect(single.summary.periodReturn).toBe(0);
      expect(aggregate.summary.periodReturn).toBe(0);
    });

    it('measures the market move against what was held plus what was put in', async () => {
      setupYear(13650);

      const single = await service.getPortfolioDashboard(appuser, 7, 'YTD');
      const aggregate = await service.getAggregateDashboard(appuser, 'YTD');

      expect(single.summary.periodReturn).toBe(5);
      expect(aggregate.summary.periodReturn).toBe(5);
    });

    describe('with the buys recorded in dollars by a household member', () => {
      // Each $2,000 buy is €1,000 at 0.5, so the euro figures above still hold once converted.
      const dollarBuys = monthlyBuys.map((flow) => ({ ...flow, amount: -2000, currencyCode: 'USD' }));

      function setupDollarYear(currentValue: number, rate: null | number) {
        setupYear(currentValue);
        portfolioHoldingsServiceMock.getInvestmentCashFlows.mockResolvedValue(dollarBuys);
        const { find, findOne } = DI.em as unknown as { find: (...args: unknown[]) => unknown; findOne: (...args: unknown[]) => unknown };
        const isRate = (entity: unknown) => (entity as undefined | { name?: string })?.name === 'ExchangeRate';
        Object.assign(DI.em, {
          find: vi.fn((entity: unknown, ...rest: unknown[]) => (isRate(entity) ? Promise.resolve(rate == null ? [] : [{ date: day(-30), rate }]) : find(entity, ...rest))),
          findOne: vi.fn((entity: unknown, ...rest: unknown[]) => (isRate(entity) ? Promise.resolve(null) : findOne(entity, ...rest))),
        });
      }

      it('converts them into the viewer\'s currency at their dates', async () => {
        setupDollarYear(13650, 0.5);

        const single = await service.getPortfolioDashboard(appuser, 7, 'YTD');

        expect(single.summary.periodReturn).toBe(5);
      });

      it('has no return when no rate converts them, never adding dollars to euros', async () => {
        setupDollarYear(13650, null);

        const single = await service.getPortfolioDashboard(appuser, 7, 'YTD');
        const aggregate = await service.getAggregateDashboard(appuser, 'YTD');

        expect(single.summary.periodReturn).toBeNull();
        expect(aggregate.summary.periodReturn).toBeNull();
      });
    });
  });

  describe('household portfolios', () => {
    it('counts and values every portfolio in the household, the partner\'s included', async () => {
      setupDashboardMocks();
      const find = vi.fn().mockResolvedValue([
        { name: 'Long-term', portfolioKey: 7 },
        { name: 'Tech picks', portfolioKey: 8 },
      ]);
      Object.assign(DI.em, { find, findOne: vi.fn().mockResolvedValue(null) });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockImplementation((_appuser: Appuser, portfolioKey: number) => Promise.resolve(
        portfolioKey === 7
          ? [{ currentValue: 12535.86, financialAssetKey: 1 }]
          : [{ currentValue: 2453.28, financialAssetKey: 2 }],
      ));

      const result = await service.getAggregateDashboard(appuser, 'YTD', 42);

      expect(find.mock.calls[0]?.[1]).toEqual({ deletedAt: undefined, tenantKey: { tenantKey: 42 } });
      expect(result.summary.portfolioCount).toBe(2);
      expect(result.summary.totalValue).toBe(14989.14);
      expect(result.portfolios.map((portfolio) => [portfolio.portfolioKey, portfolio.value])).toEqual([[7, 12535.86], [8, 2453.28]]);
    });

    it('opens a portfolio another household member owns', async () => {
      setupDashboardMocks();
      const findOne = vi.fn().mockResolvedValueOnce({ name: 'Tech picks', portfolioKey: 8 }).mockResolvedValue(null);
      Object.assign(DI.em, { find: vi.fn().mockResolvedValue([]), findOne });

      const result = await service.getPortfolioDashboard(appuser, 8, 'YTD', 42);

      expect(findOne.mock.calls[0]?.[1]).toEqual({ deletedAt: undefined, portfolioKey: 8, tenantKey: { tenantKey: 42 } });
      expect(result.summary.totalValue).toBe(280.42);
    });
  });

  describe('gain/loss composition', () => {
    it('includes realized gains in aggregate totalGainLoss while keeping unrealized gains separate', async () => {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue([
        {
          averageBuyPrice: 100,
          currentValue: 127,
          financialAssetKey: 1,
          quantity: 1,
          unrealizedGains: 27,
        },
      ]);
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ totalCostBasisOfSold: 100, totalRealizedGains: 64 });

      const result = await service.getAggregateDashboard(appuser, 'YTD');

      expect(result.summary.unrealizedGains).toBe(27);
      expect(result.summary.realizedGains).toBe(64);
      expect(result.summary.totalGainLoss).toBe(91);
      expect(result.summary.totalGainLossPercent).toBe(45.5);
    });

    it('includes realized gains in individual totalGainLoss while keeping unrealized gains separate', async () => {
      setupDashboardMocks();
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]),
        findOne: portfolioWithoutSnapshots({ name: 'Main', portfolioKey: 1 }),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        {
          allocation: 100,
          averageBuyPrice: 100,
          currentValue: 127,
          financialAssetSymbol: 'AAPL',
          quantity: 1,
          unrealizedGains: 27,
          unrealizedGainsPercentage: 27,
        },
      ]);
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ totalCostBasisOfSold: 100, totalRealizedGains: 64 });

      const result = await service.getPortfolioDashboard(appuser, 1, 'YTD');

      expect(result.summary.unrealizedGains).toBe(27);
      expect(result.summary.realizedGains).toBe(64);
      expect(result.summary.totalGainLoss).toBe(91);
      expect(result.summary.totalGainLossPercent).toBe(45.5);
    });

    it('reports a non-zero percent for fully sold profitable positions', async () => {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue([
        {
          averageBuyPrice: 0,
          currentValue: 0,
          financialAssetKey: 1,
          quantity: 0,
          unrealizedGains: 0,
        },
      ]);
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ totalCostBasisOfSold: 100, totalRealizedGains: 25 });

      const result = await service.getAggregateDashboard(appuser, 'YTD');

      expect(result.summary.totalGainLoss).toBe(25);
      expect(result.summary.totalGainLossPercent).toBe(25);
    });
  });

  describe('fees left out of gains', () => {
    function setupIndividual() {
      setupDashboardMocks();
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]),
        findOne: portfolioWithoutSnapshots({ name: 'Main', portfolioKey: 1 }),
      });
    }

    it.each([
      { load: () => service.getAggregateDashboard(appuser, 'YTD', undefined, { includeFeeConversion: true }), scope: 'aggregate', setup: setupDashboardMocks },
      { load: () => service.getPortfolioDashboard(appuser, 1, 'YTD', undefined, { includeFeeConversion: true }), scope: 'individual', setup: setupIndividual },
    ])('lists the affected assets on the $scope summary when the client asks for them', async ({ load, setup }) => {
      setup();
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ feeConversionIncompleteAssetKeys: [3, 9], totalCostBasisOfSold: 100, totalRealizedGains: 20 });

      const result = await load();

      expect(result.summary.feeConversionIncompleteAssetKeys).toEqual([3, 9]);
      expect(result.summary.realizedGains).toBe(20);
    });

    it.each([
      { load: () => service.getAggregateDashboard(appuser, 'YTD'), scope: 'aggregate', setup: setupDashboardMocks },
      { load: () => service.getPortfolioDashboard(appuser, 1, 'YTD'), scope: 'individual', setup: setupIndividual },
    ])('leaves the $scope summary shape unchanged for clients that do not ask, so strict older clients still parse it', async ({ load, setup }) => {
      setup();
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ feeConversionIncompleteAssetKeys: [3], totalCostBasisOfSold: 100, totalRealizedGains: 20 });

      const result = await load();

      expect(result.summary).not.toHaveProperty('feeConversionIncompleteAssetKeys');
    });

    it('omits the list when every fee converted', async () => {
      setupDashboardMocks();

      const result = await service.getAggregateDashboard(appuser, 'YTD', undefined, { includeFeeConversion: true });

      expect(result.summary).not.toHaveProperty('feeConversionIncompleteAssetKeys');
    });
  });

  describe('a holding with no current price', () => {
    const yearStart = getPeriodStartDate('YTD');
    const complete = { currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 };
    // €800 of VWCE worth €1,000, and €500 of a fund with no price: the year opened at €1,500.
    const priced = { allocation: 100, averageBuyPrice: 80, completeness: complete, currentValue: 1000, financialAssetKey: 1, financialAssetSymbol: 'VWCE', quantity: 10, unrealizedGains: 200, unrealizedGainsPercentage: 25 };
    const unpriced = { allocation: null, averageBuyPrice: 100, completeness: complete, currentValue: null, financialAssetKey: 2, financialAssetSymbol: 'FUND', quantity: 5, unrealizedGains: null, unrealizedGainsPercentage: null };

    function setupYear(holdings: Record<string, unknown>[]) {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue(holdings);
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue(holdings);
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ completeness: complete, gainsCompleteness: complete, openCompleteness: complete, totalCostBasisOfSold: 0, totalRealizedGains: 0 });
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockResolvedValue([]);
      const yearOpenSnapshot = { appuserCurrencyKey: { code: 'EUR' }, appuserCurrencyTotalValue: 1500, portfolioKey: { portfolioKey: 7, portfolioOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }, snapshotDate: new Date(yearStart.getTime() - 86_400_000), totalValue: 1500 };
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Long-term', portfolioKey: 7 }]),
        findOne: vi.fn((_entity: unknown, where: { portfolioKey?: unknown }) =>
          Promise.resolve(typeof where.portfolioKey === 'number' ? { name: 'Long-term', portfolioKey: 7 } : yearOpenSnapshot)),
        getKysely: databaseReturning([]),
      });
    }

    const options = { includeCompleteness: true, includePeriodReturns: true };
    const loads = [
      { load: () => service.getAggregateDashboard(appuser, 'YTD', undefined, options), scope: 'aggregate' },
      { load: () => service.getPortfolioDashboard(appuser, 7, 'YTD', undefined, options), scope: 'individual' },
    ];

    it.each(loads)('has no $scope period return, never a loss made up of the missing value, and says why', async ({ load }) => {
      setupYear([priced, unpriced]);

      const { summary } = await load();

      expect(summary.periodReturn).toBeNull();
      expect(summary.periodReturns).toMatchObject({ moneyWeighted: null, timeWeighted: null });
      expect(summary).toMatchObject({ completeness: complete, isComplete: false });
    });

    it.each(loads)('measures the $scope gain only on the holdings it can value', async ({ load }) => {
      setupYear([priced, unpriced]);

      const { summary } = await load();

      expect(summary).toMatchObject({ totalGainLoss: 200, totalGainLossPercent: 25, unrealizedGains: 200 });
    });

    it('marks the portfolio\'s breakdown row and keeps its gain to what it can value', async () => {
      setupYear([priced, unpriced]);

      const { portfolios } = await service.getAggregateDashboard(appuser, 'YTD');

      expect(portfolios).toEqual([expect.objectContaining({ gainPercent: 25, isComplete: false, value: 1000 })]);
    });

    it.each(loads)('marks the $scope figures whole when every holding has a price', async ({ load }) => {
      setupYear([priced]);

      const result = await load();

      expect(result.summary).toMatchObject({ completeness: complete, isComplete: true, periodReturn: -33.33 });
    });

    it('marks a breakdown row whose cost misses a rate, with the summary\'s completeness', async () => {
      const missing = { ...complete, isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 };
      setupYear([priced, { ...unpriced, completeness: missing, currentValue: 600, unrealizedGains: null }]);
      portfolioHoldingsServiceMock.getRealizedGains.mockResolvedValue({ completeness: complete, gainsCompleteness: missing, openCompleteness: missing, totalCostBasisOfSold: 0, totalRealizedGains: 0 });

      const { portfolios, summary } = await service.getAggregateDashboard(appuser, 'YTD', undefined, options);

      expect(portfolios).toEqual([expect.objectContaining({ gainPercent: 25, isComplete: false, value: 1600 })]);
      // Only an open position's cost misses the rate: the realized gain stays whole.
      expect(summary).toMatchObject({ completeness: missing, isComplete: true, realizedCompleteness: complete, totalGainLossPercent: 25, unrealizedCompleteness: missing });
    });

    it.each(loads.map(({ scope }) => scope))('leaves the %s summary shape unchanged for clients that do not ask', async (scope) => {
      setupYear([priced, unpriced]);

      const { summary } = scope === 'aggregate' ? await service.getAggregateDashboard(appuser, 'YTD') : await service.getPortfolioDashboard(appuser, 7, 'YTD');

      expect(summary).not.toHaveProperty('isComplete');
      expect(summary).not.toHaveProperty('completeness');
    });
  });

  describe('top movers gating', () => {
    it('returns no top movers for a one-holding portfolio', async () => {
      setupDashboardMocks();

      const result = await service.getTopMovers(appuser, 1, 'YTD');

      expect(result.gainers).toEqual([]);
      expect(result.losers).toEqual([]);
    });

    it('uses each holding historical price when computing top movers', async () => {
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        findOne: portfolioWithoutSnapshots({ portfolioKey: 1 }),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        {
          currentPrice: 150,
          currentValue: 120,
          financialAssetKey: 11,
          financialAssetLogoUrl: undefined,
          financialAssetName: 'Winner',
          financialAssetSymbol: 'WIN',
          portfolioKey: 1,
          quantity: 2,
          unrealizedGains: 20,
          unrealizedGainsPercentage: 20,
        },
        {
          currentPrice: 50,
          currentValue: 80,
          financialAssetKey: 22,
          financialAssetName: 'Loser',
          financialAssetSymbol: 'LOS',
          portfolioKey: 2,
          quantity: 4,
          unrealizedGains: -20,
          unrealizedGainsPercentage: -20,
        },
      ]);
      // One batched lookup returns the start price for every asset at once.
      const startDate = new Date('2023-01-01T00:00:00Z');
      assetPriceServiceMock.getPricesAsOf.mockResolvedValue(new Map([
        [11, { date: startDate, price: 100, source: 'market' }],
        [22, { date: startDate, price: 100, source: 'market' }],
      ]));

      const result = await service.getTopMovers(appuser, 1, '1Y', 5);

      expect(result.period).toBe('1Y');
      expect(result.gainers[0]?.ticker).toBe('WIN');
      expect(result.losers[0]?.ticker).toBe('LOS');
      expect(result.gainers[0]?.change).not.toBe(result.losers[0]?.change);
    });
  });

  describe('top movers currency', () => {
    /** A dollar-listed security in a euro-viewed portfolio: up 10% in dollars while the dollar fell. */
    const dollarHolding = {
      currency: 'EUR',
      // 110 USD at today's 0.90 EUR per USD; at the start, 100 USD was worth 95 EUR.
      currentPrice: 99,
      currentPriceInAssetCurrency: 110,
      currentValue: 990,
      financialAssetCurrencyCode: 'USD',
      financialAssetKey: 31,
      financialAssetName: 'Dollar Corp',
      financialAssetSymbol: 'DLR',
      portfolioKey: 1,
      quantity: 10,
      unrealizedGains: 40,
      unrealizedGainsPercentage: 4.21,
    };
    const euroHolding = {
      currency: 'EUR',
      currentPrice: 45,
      currentPriceInAssetCurrency: 45,
      currentValue: 450,
      financialAssetCurrencyCode: 'EUR',
      financialAssetKey: 32,
      financialAssetName: 'Euro Corp',
      financialAssetSymbol: 'EUR1',
      portfolioKey: 1,
      quantity: 10,
      unrealizedGains: -30,
      unrealizedGainsPercentage: -6.25,
    };

    function setupMovers(holdings: unknown[], startPrices: [number, number][]) {
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        findOne: portfolioWithoutSnapshots({ portfolioKey: 1 }),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue(holdings);
      const startDate = new Date('2024-01-01T00:00:00Z');
      // Start prices are stored in each asset's own currency.
      assetPriceServiceMock.getPricesAsOf.mockResolvedValue(
        new Map(startPrices.map(([assetKey, price]) => [assetKey, { date: startDate, price, source: 'market' }])),
      );
    }

    it("measures a foreign-currency holding's change in its own currency, not the exchange rate", async () => {
      setupMovers([dollarHolding, euroHolding], [[31, 100], [32, 50]]);

      const result = await service.getTopMovers(appuser, 1, 'YTD', 5);

      expect(result.gainers.map((m) => m.ticker)).toEqual(['DLR']);
      expect(result.gainers[0]?.change).toBeCloseTo(10, 6);
      expect(result.losers.map((m) => m.ticker)).toEqual(['EUR1']);
      expect(result.losers[0]?.change).toBeCloseTo(-10, 6);
    });

    it("states a foreign-currency holding's contribution in the viewer's currency", async () => {
      setupMovers([dollarHolding, euroHolding], [[31, 100], [32, 50]]);

      const result = await service.getTopMovers(appuser, 1, 'YTD', 5);

      // The 10% move on today's 990 EUR position: 990 - 990 / 1.1.
      expect(result.gainers[0]?.contribution).toBeCloseTo(90, 6);
      // 450 EUR now against 500 EUR at the start price.
      expect(result.losers[0]?.contribution).toBeCloseTo(-50, 6);
    });

    it('falls back to the unrealized gain for a holding with no start price', async () => {
      setupMovers([dollarHolding, euroHolding], [[32, 50]]);

      const result = await service.getTopMovers(appuser, 1, 'YTD', 5);

      expect(result.gainers[0]).toMatchObject({ change: 4.21, contribution: 40, ticker: 'DLR' });
    });
  });

  describe('performance data statuses', () => {
    it('marks one-point portfolio history as insufficient and waits for benchmark comparison', async () => {
      setupDashboardMocks();
      const snapshotsQuery = databaseReturning([
        { currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' },
      ]);
      const findOneMock = portfolioWithoutSnapshots({ benchmarkSymbol: 'SPY' });
      Object.assign(DI.em, { findOne: findOneMock, getKysely: snapshotsQuery });

      const result = await service.getPerformanceData(appuser, 1, 'YTD');

      expect(result.dataPoints).toHaveLength(1);
      expect(result.portfolioHistoryStatus).toBe('insufficient_history');
      expect(result.benchmarkStatus).toBe('waiting_for_portfolio_history');
      expect(result.readiness).toEqual({
        benchmark: { status: 'waiting_for_portfolio_history' },
        performance: { status: 'insufficient_history' },
      });
    });

    it('marks missing benchmark data when portfolio history is ready', async () => {
      setupDashboardMocks();
      const snapshotsQuery = databaseReturning([
        { currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' },
        { currency_code: 'EUR', snapshot_date: '2024-01-02', value: '110' },
      ]);
      const findOneMock = portfolioWithoutSnapshots({ benchmarkSymbol: 'SPY' });
      Object.assign(DI.em, { findOne: findOneMock, getKysely: snapshotsQuery });
      assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValueOnce([{ date: '2024-01-01', value: 100 }]);

      const result = await service.getPerformanceData(appuser, 1, 'YTD');

      expect(result.portfolioHistoryStatus).toBe('ready');
      expect(result.benchmarkStatus).toBe('missing_benchmark_data');
    });

    it('throws for missing or unowned single portfolios before querying snapshots', async () => {
      setupDashboardMocks();
      const snapshotsQuery = databaseReturning([
        { currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' },
      ]);
      const findOneMock = vi.fn().mockResolvedValue(null);
      Object.assign(DI.em, { findOne: findOneMock, getKysely: snapshotsQuery });

      await expect(service.getPerformanceData(appuser, 1, 'YTD')).rejects.toThrow('Portfolio not found');
      expect(snapshotsQuery).not.toHaveBeenCalled();
    });

    it('marks benchmark ready when both histories are sufficient', async () => {
      setupDashboardMocks();
      const snapshotsQuery = databaseReturning([
        { currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' },
        { currency_code: 'EUR', snapshot_date: '2024-01-02', value: '110' },
      ]);
      const findOneMock = portfolioWithoutSnapshots({ benchmarkSymbol: 'SPY' });
      Object.assign(DI.em, { findOne: findOneMock, getKysely: snapshotsQuery });
      assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValueOnce([
        { date: '2024-01-01', value: 100 },
        { date: '2024-01-02', value: 101 },
      ]);

      const result = await service.getPerformanceData(appuser, 1, 'YTD');

      expect(result.benchmarkStatus).toBe('ready');
      expect(result.readiness.benchmark.status).toBe('ready');
    });

    it('returns null quick stats when allocation or gain percentages are missing', async () => {
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Main', portfolioKey: 1 }]),
        findOne: portfolioWithoutSnapshots({ name: 'Main', portfolioKey: 1 }),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        {
          allocation: null,
          currentValue: 280.42,
          financialAssetSymbol: 'AAPL',
          unrealizedGains: 190.42,
          unrealizedGainsPercentage: null,
        },
      ]);

      const result = await service.getPortfolioDashboard(appuser, 1, 'YTD');

      expect(result.quickStats.biggestPosition).toBeNull();
      expect(result.quickStats.bestPerformer).toBeNull();
      expect(result.quickStats.worstPerformer).toBeNull();
    });

    it('omits allocations when current values are unavailable', async () => {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        {
          allocation: null,
          currentValue: null,
          financialAssetSymbol: 'AAPL',
          financialAssetType: 'Stock',
          unrealizedGains: null,
          unrealizedGainsPercentage: null,
        },
      ]);
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue([
        {
          allocation: null,
          currentValue: null,
          financialAssetKey: 1,
          financialAssetType: 'Stock',
        },
      ]);

      const allocation = await service.getAllocation(appuser, 1);

      expect(allocation).toEqual({
        byAsset: [],
        byAssetClass: [],
        bySector: [],
        byType: [],
        driftRows: undefined,
        guidanceText: undefined,
        unclassifiedHoldings: [],
      });
    });

    it('filters benchmark points before the first portfolio point before normalization', async () => {
      setupDashboardMocks();
      const snapshotsQuery = databaseReturning([
        { currency_code: 'EUR', snapshot_date: '2024-01-10', value: '100' },
        { currency_code: 'EUR', snapshot_date: '2024-01-11', value: '110' },
      ]);
      const findOneMock = portfolioWithoutSnapshots({ benchmarkSymbol: 'SPY' });
      Object.assign(DI.em, { findOne: findOneMock, getKysely: snapshotsQuery });
      assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValueOnce([
        { date: '2024-01-01', value: 90 },
        { date: '2024-01-10', value: 100 },
        { date: '2024-01-11', value: 110 },
        { date: '2024-01-12', value: 120 },
      ]);

      const result = await service.getPerformanceData(appuser, 1, 'YTD');

      expect(result.benchmarkDataPoints).toEqual([
        { date: '2024-01-10', value: 100 },
        { date: '2024-01-11', value: 110 },
      ]);
      expect(result.normalizedBenchmarkDataPoints).toEqual([
        { date: '2024-01-10', value: 0 },
        { date: '2024-01-11', value: 10 },
      ]);
      expect(result.benchmarkStatus).toBe('ready');
    });

    it('marks aggregate performance empty when there are no portfolios', async () => {
      setupDashboardMocks();
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([]),
      });

      const result = await service.getPerformanceData(appuser, null, 'YTD');

      expect(result.dataPoints).toEqual([]);
      expect(result.portfolioHistoryStatus).toBe('empty');
      expect(result.benchmarkStatus).toBe('waiting_for_portfolio_history');
    });

    it('replays from the original transaction date when a BUY is moved later', async () => {
      Object.assign(DI.em, {
        find: vi.fn((entity) => {
          if (entity?.name === 'FinancialTransaction') {
            return [
              {
                financialAssetKey: { financialAssetKey: 1, symbol: 'AAPL' },
                financialTransactionTypeKey: { name: 'BUY' },
                portfolioKey: { portfolioKey: 1 },
                quantity: 1,
                settlementAmount: 100,
                settlementCurrencyKey: { code: 'USD', currencyKey: 1 },
                settlementUnitAmount: 100,
                transactionDate: new Date('2024-01-01T00:00:00Z'),
                transactionKey: 10,
              },
            ];
          }
          return [];
        }),
        findOne: vi.fn((entity) => {
          if (entity?.name === 'FinancialTransaction') {
            return {
              financialAssetKey: { financialAssetKey: 1, symbol: 'AAPL' },
              financialTransactionTypeKey: { name: 'BUY' },
              portfolioKey: { portfolioKey: 1 },
              quantity: 1,
              settlementAmount: 100,
              settlementCurrencyKey: { code: 'USD', currencyKey: 1 },
              settlementUnitAmount: 100,
              transactionDate: new Date('2024-01-01T00:00:00Z'),
              transactionKey: 10,
            };
          }
          if (entity?.name === 'Currency') return { code: 'USD', currencyKey: 1 };
          if (entity?.name === 'FinancialTransactionType') return { financialTransactionTypeKey: 1, name: 'BUY' };
          if (entity?.name === 'Portfolio') return { portfolioKey: 1, portfolioOwnerAppuserKey: { currencyKey: { code: 'USD', currencyKey: 1 } } };
          return null;
        }),
        flush: vi.fn(),
        getConnection: vi.fn().mockReturnValue({ execute: vi.fn().mockResolvedValue(undefined) }),
        getTransactionContext: vi.fn(),
        transactional: vi.fn((callback: (entityManager: typeof DI.em) => Promise<void>) => Promise.resolve(callback(DI.em))),
      });

      await portfolioTransactionService.updatePortfolioTransaction(appuser, 1, 10, {
        transactionDate: new Date('2024-01-10T00:00:00Z'),
      }, { enqueue: { send: vi.fn(), sendAfter: vi.fn() } });

      expect(snapshotServiceMock.backfillSnapshotsForPortfolio).toHaveBeenCalledWith(1, new Date('2024-01-01T00:00:00Z'));
    });

    it('marks aggregate performance insufficient when snapshots have one point', async () => {
      setupDashboardMocks();
      const snapshotRows = [{ currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' }];
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        getKysely: databaseReturning(snapshotRows),
      });

      const result = await service.getPerformanceData(appuser, null, 'YTD');

      expect(result.portfolioHistoryStatus).toBe('insufficient_history');
      expect(result.benchmarkStatus).toBe('waiting_for_portfolio_history');
    });

    it('scopes aggregate snapshot totals to the requested tenant', async () => {
      setupDashboardMocks();
      const database = kyselyDouble(() => [{ currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' }]);
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        getKysely: vi.fn(() => database.db),
      });

      await service.getPerformanceData(appuser, null, 'YTD', 42);

      const [query] = database.queries;
      expect(query?.sql).toContain('inner join "portfolio" as "p" on "ps"."portfolio_key" = "p"."portfolio_key"');
      const [, tenantParameter] = /"p"\."tenant_key" = \$(\d+)/.exec(query?.sql ?? '') ?? [];
      expect(query?.parameters[Number(tenantParameter) - 1]).toBe(42);
    });

    it('marks aggregate benchmark missing when history is ready but benchmark is short', async () => {
      setupDashboardMocks();
      const snapshotRows = [
            { currency_code: 'EUR', snapshot_date: '2024-01-01', value: '100' },
            { currency_code: 'EUR', snapshot_date: '2024-01-02', value: '110' },
          ];
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        getKysely: databaseReturning(snapshotRows),
      });
      assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValueOnce([{ date: '2024-01-01', value: 100 }]);

      const result = await service.getPerformanceData(appuser, null, 'YTD');

      expect(result.portfolioHistoryStatus).toBe('ready');
      expect(result.benchmarkStatus).toBe('missing_benchmark_data');
    });

    it('filters aggregate benchmark points before the first portfolio point before normalization', async () => {
      setupDashboardMocks();
      const snapshotRows = [
            { currency_code: 'EUR', snapshot_date: '2024-01-10', value: '100' },
            { currency_code: 'EUR', snapshot_date: '2024-01-11', value: '110' },
          ];
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ portfolioKey: 1 }]),
        getKysely: databaseReturning(snapshotRows),
      });
      assetPriceServiceMock.getBenchmarkHistoricalPrices.mockResolvedValueOnce([
        { date: '2024-01-01', value: 90 },
        { date: '2024-01-10', value: 100 },
        { date: '2024-01-11', value: 110 },
        { date: '2024-01-12', value: 120 },
      ]);

      const result = await service.getPerformanceData(appuser, null, 'YTD');

      expect(result.benchmarkDataPoints).toEqual([
        { date: '2024-01-10', value: 100 },
        { date: '2024-01-11', value: 110 },
      ]);
      expect(result.normalizedBenchmarkDataPoints).toEqual([
        { date: '2024-01-10', value: 0 },
        { date: '2024-01-11', value: 10 },
      ]);
      expect(result.benchmarkStatus).toBe('ready');
    });
  });

  describe('performance chart on the time-weighted return', () => {
    const row = (portfolioKey: number, date: string, value: number) => ({ currency_code: 'EUR', portfolio_key: portfolioKey, snapshot_date: date, value: String(value) });
    const trade = (kind: 'BUY' | 'SELL', date: string, amount: number, currencyCode: null | string = 'EUR') => ({ amount: kind === 'BUY' ? -amount : amount, currencyCode, date: new Date(`${date}T10:00:00.000Z`), kind });

    function setupHistory(rows: ReturnType<typeof row>[], flowsByPortfolio: Record<number, ReturnType<typeof trade>[]>) {
      setupDashboardMocks();
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue(Object.keys(flowsByPortfolio).map((key) => ({ portfolioKey: Number(key) }))),
        findOne: portfolioWithoutSnapshots({ benchmarkSymbol: 'SPY' }),
        getKysely: databaseReturning(rows),
      });
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockImplementation((_appuser: Appuser, _tenantKey: number, portfolioKey: number) =>
        Promise.resolve(flowsByPortfolio[portfolioKey] ?? []));
    }

    afterEach(() => {
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockReset().mockResolvedValue([]);
    });

    it('stays flat through a large deposit when prices do not move, and marks the deposit day', async () => {
      setupHistory(
        [row(1, '2024-01-01', 1000), row(1, '2024-01-02', 1000), row(1, '2024-01-03', 11_000), row(1, '2024-01-04', 11_000)],
        { 1: [trade('BUY', '2024-01-03', 10_000)] },
      );

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      expect(result.normalizedDataPoints?.map((point) => point.value)).toEqual([0, 0, 0, 0]);
      expect(result.dataPoints.map((point) => point.value)).toEqual([1000, 1000, 11_000, 11_000]);
      expect(result.dataPoints.map((point) => point.netContribution)).toEqual([undefined, undefined, 10_000, undefined]);
    });

    it('stays flat through a withdrawal when prices do not move, and marks it as money taken out', async () => {
      setupHistory(
        [row(1, '2024-01-01', 10_000), row(1, '2024-01-02', 4000), row(1, '2024-01-03', 4000)],
        { 1: [trade('SELL', '2024-01-02', 6000)] },
      );

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      expect(result.normalizedDataPoints?.map((point) => point.value)).toEqual([0, 0, 0]);
      expect(result.dataPoints[1]?.netContribution).toBe(-6000);
    });

    it('is the % change since the first day when nothing was put in or taken out', async () => {
      const values = [1000, 1100, 1050, 1210.5];
      setupHistory(values.map((value, day) => row(1, `2024-01-0${day + 1}`, value)), { 1: [] });

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      const sinceFirst = values.map((value) => ((value - 1000) / 1000) * 100);
      expect(result.normalizedDataPoints).toHaveLength(values.length);
      result.normalizedDataPoints?.forEach((point, index) => { expect(point.value).toBeCloseTo(sinceFirst[index] ?? Number.NaN, 10); });
      expect(result.dataPoints.every((point) => point.netContribution === undefined)).toBe(true);
    });

    it('counts from the purchase: a first day that closes above the price paid is already a gain', async () => {
      setupHistory(
        [row(1, '2024-01-02', 1100), row(1, '2024-01-03', 1210)],
        { 1: [trade('BUY', '2024-01-02', 1000)] },
      );

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      expect(result.normalizedDataPoints?.map((point) => point.date)).toEqual(['2024-01-02', '2024-01-03']);
      expect(result.normalizedDataPoints?.[0]?.value).toBeCloseTo(10, 10);
      expect(result.normalizedDataPoints?.[1]?.value).toBeCloseTo(21, 10);
    });

    it('counts from the first day when something was held before the period and no snapshot says what it was worth', async () => {
      setupHistory(
        [row(1, '2024-01-02', 1100), row(1, '2024-01-03', 1210)],
        { 1: [trade('BUY', '2001-01-02', 1000)] },
      );

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      expect(result.normalizedDataPoints?.[0]?.value).toBe(0);
      expect(result.normalizedDataPoints?.[1]?.value).toBeCloseTo(10, 10);
    });

    // A day counted from the first of the one-year period; negative is before it.
    const periodDay = (days: number) => format(subDays(getPeriodStartDate('1Y'), -days), 'yyyy-MM-dd');
    const opening = (portfolioKey: number, date: string, value: number) => ({ appuserCurrencyKey: { code: 'EUR' }, appuserCurrencyTotalValue: value, portfolioKey: { portfolioKey, portfolioOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }, snapshotDate: new Date(`${date}T00:00:00.000Z`), totalValue: value });

    /** The latest snapshot before the period of each portfolio that has one, and what each is worth now. */
    function setupOpenings(openings: Record<number, ReturnType<typeof opening>>, liveValues: Record<number, number> = {}) {
      Object.assign(DI.em, {
        findOne: vi.fn(async (_entity: unknown, where: { portfolioKey?: number | { portfolioKey: number } }) =>
          (typeof where.portfolioKey === 'object' ? openings[where.portfolioKey.portfolioKey] ?? null : { benchmarkSymbol: 'SPY' })),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockImplementation((_appuser: Appuser, portfolioKey: number) =>
        Promise.resolve([{ allocation: 100, currentValue: liveValues[portfolioKey], financialAssetKey: 1, financialAssetSymbol: 'VWCE', unrealizedGains: 0, unrealizedGainsPercentage: 0 }]));
    }

    it('still draws the return from the first day when the first buy has no amount in the viewer currency', async () => {
      setupHistory([row(1, '2024-01-02', 1000), row(1, '2024-01-03', 1050)], { 1: [trade('BUY', '2024-01-02', 900, null)] });

      const result = await service.getPerformanceData(appuser, 1, 'ALL');

      expect(result.normalizedDataPoints?.map((point) => point.date)).toEqual(['2024-01-02', '2024-01-03']);
      expect(result.normalizedDataPoints?.[0]?.value).toBe(0);
      expect(result.normalizedDataPoints?.[1]?.value).toBeCloseTo(5, 10);
    });

    it('still draws it when a buy between the last value before the period and the first in it has no amount', async () => {
      setupHistory([row(1, periodDay(2), 2000), row(1, periodDay(3), 2200)], { 1: [trade('BUY', periodDay(-4), 900, null)] });
      setupOpenings({ 1: opening(1, periodDay(-14), 1000) });

      const result = await service.getPerformanceData(appuser, 1, '1Y');

      expect(result.normalizedDataPoints?.[0]?.value).toBe(0);
      expect(result.normalizedDataPoints?.[1]?.value).toBeCloseTo(10, 10);
    });

    it('opens at an older value before the period, net of a trade since, and ends where the page does', async () => {
      const today = format(new Date(), 'yyyy-MM-dd');
      setupHistory([row(1, periodDay(2), 1600), row(1, today, 1760)], { 1: [trade('BUY', periodDay(-4), 500)] });
      setupOpenings({ 1: opening(1, periodDay(-14), 1000) }, { 1: 1760 });

      const chart = await service.getPerformanceData(appuser, 1, '1Y');
      const page = await service.getPortfolioDashboard(appuser, 1, '1Y', undefined, { includePeriodReturns: true });

      expect(chart.normalizedDataPoints?.[0]?.value).toBeCloseTo(10, 10);
      expect(chart.normalizedDataPoints?.at(-1)?.value).toBeCloseTo(21, 10);
      expect(page.summary.periodReturns?.timeWeighted).toBe(21);
    });

    it('opens each portfolio of the household at its own value, and ends where the page does', async () => {
      const today = format(new Date(), 'yyyy-MM-dd');
      setupHistory(
        [row(1, periodDay(1), 1100), row(1, today, 1100), row(2, periodDay(1), 3000), row(2, today, 3000), row(3, today, 2400)],
        { 1: [], 2: [], 3: [trade('BUY', today, 2000)] },
      );
      setupOpenings({ 1: opening(1, periodDay(-1), 1000), 2: opening(2, periodDay(-3), 3000) }, { 1: 1100, 2: 3000, 3: 2400 });

      const chart = await service.getPerformanceData(appuser, null, '1Y');
      const page = await service.getAggregateDashboard(appuser, '1Y', undefined, { includePeriodReturns: true });

      expect(chart.normalizedDataPoints?.[0]?.value).toBeCloseTo(2.5, 10);
      const end = chart.normalizedDataPoints?.at(-1)?.value ?? Number.NaN;
      expect(end).toBeCloseTo((1.025 * (4500 / 4100) - 1) * 100, 10);
      expect(page.summary.periodReturns?.timeWeighted).toBeCloseTo(end, 1);
    });

    it('ends on the return the page shows for the same period', async () => {
      const today = format(new Date(), 'yyyy-MM-dd');
      const bought = format(subDays(new Date(), 2), 'yyyy-MM-dd');
      setupHistory(
        [row(1, bought, 1200), row(1, format(subDays(new Date(), 1), 'yyyy-MM-dd'), 1250), row(1, today, 1300)],
        { 1: [trade('BUY', bought, 1000)] },
      );
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([{ allocation: 100, currentValue: 1300, financialAssetKey: 1, financialAssetSymbol: 'VWCE', unrealizedGains: 0, unrealizedGainsPercentage: 0 }]);

      const chart = await service.getPerformanceData(appuser, 1, 'ALL');
      const page = await service.getPortfolioDashboard(appuser, 1, 'ALL', undefined, { includePeriodReturns: true });

      expect(chart.normalizedDataPoints?.at(-1)?.value).toBeCloseTo(30, 10);
      expect(page.summary.periodReturns?.timeWeighted).toBe(30);
    });

    it('measures the household the same way, a second portfolio opened in the period a deposit rather than a gain', async () => {
      setupHistory(
        [
          row(1, '2024-01-01', 1000), row(1, '2024-01-02', 1000), row(1, '2024-01-03', 1000),
          row(2, '2024-01-02', 5000), row(2, '2024-01-03', 5000),
        ],
        { 1: [], 2: [trade('BUY', '2024-01-02', 5000)] },
      );

      const result = await service.getPerformanceData(appuser, null, 'ALL');

      expect(result.dataPoints.map((point) => point.value)).toEqual([1000, 6000, 6000]);
      expect(result.normalizedDataPoints?.map((point) => point.value)).toEqual([0, 0, 0]);
      expect(result.dataPoints[1]?.netContribution).toBe(5000);
    });

    it('keeps the household flat when a portfolio is sold out and has no more snapshots', async () => {
      setupHistory(
        [
          row(1, '2024-01-01', 1000), row(1, '2024-01-02', 1000), row(1, '2024-01-03', 1000),
          row(2, '2024-01-01', 3000), row(2, '2024-01-02', 3000),
        ],
        { 1: [], 2: [trade('SELL', '2024-01-03', 3000)] },
      );

      const result = await service.getPerformanceData(appuser, null, 'ALL');

      expect(result.normalizedDataPoints?.map((point) => point.value)).toEqual([0, 0, 0]);
    });
  });

  describe('period returns on request', () => {
    const now = new Date();
    const dayOffset = (days: number) => format(subDays(now, days), 'yyyy-MM-dd');
    const startDay = format(subDays(getPeriodStartDate('1Y'), 1), 'yyyy-MM-dd');
    const startSnapshot = { appuserCurrencyKey: { code: 'EUR' }, appuserCurrencyTotalValue: 10_000, portfolioKey: { portfolioKey: 7, portfolioOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }, snapshotDate: new Date(`${startDay}T00:00:00.000Z`), totalValue: 10_000 };
    const holdingWorth = (currentValue: number) => [{ allocation: 100, currentValue, financialAssetKey: 1, financialAssetSymbol: 'VWCE', unrealizedGains: 0, unrealizedGainsPercentage: 0 }];

    // €10,000 when the year opened, then €10,000 more 200 days ago, with the price unchanged until
    // the last 100 days, when it rose 10%: the investments did +10%, the investor's money less.
    function setupYear() {
      setupDashboardMocks();
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue(holdingWorth(22_000));
      portfolioHoldingsServiceMock.getPortfoliosHoldings.mockResolvedValue(holdingWorth(22_000));
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockResolvedValue([
        { amount: -10_000, currencyCode: 'EUR', date: new Date(`${dayOffset(200)}T10:00:00.000Z`), kind: 'BUY' },
      ]);
      const rows = [300, 200, 100, 50].map((days) => ({
        currency_code: 'EUR',
        portfolio_key: 7,
        snapshot_date: dayOffset(days),
        value: String(days > 200 ? 10_000 : days === 200 ? 20_000 : days === 100 ? 20_000 : 22_000),
      }));
      Object.assign(DI.em, {
        find: vi.fn().mockResolvedValue([{ name: 'Long-term', portfolioKey: 7 }]),
        findOne: vi.fn((_entity: unknown, where: { portfolioKey?: unknown }) => Promise.resolve(typeof where.portfolioKey === 'number' ? { name: 'Long-term', portfolioKey: 7 } : startSnapshot)),
        getKysely: databaseReturning(rows),
      });
    }

    afterEach(() => {
      portfolioHoldingsServiceMock.getInvestmentCashFlows.mockReset().mockResolvedValue([]);
    });

    it('sends both returns for a portfolio and the household only when asked', async () => {
      setupYear();

      const single = await service.getPortfolioDashboard(appuser, 7, '1Y', undefined, { includePeriodReturns: true });
      const aggregate = await service.getAggregateDashboard(appuser, '1Y', undefined, { includePeriodReturns: true });
      const unasked = await service.getPortfolioDashboard(appuser, 7, '1Y');

      for (const { summary } of [single, aggregate]) {
        expect(summary.periodReturns?.timeWeighted).toBe(10);
        // The rise came when twice the money was in, so the investor did better than the investments.
        expect(summary.periodReturns?.moneyWeighted).toBeGreaterThan(10);
        expect(summary.periodReturns?.missingSnapshotDates.length).toBeGreaterThan(0);
      }
      expect(single.summary.periodReturns?.moneyWeightedAnnualized).toBe(true);
      expect(unasked.summary).not.toHaveProperty('periodReturns');
    });

    it('has no returns when a holding is invalid', async () => {
      setupYear();
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([{ ...holdingWorth(22_000)[0], isInvalid: true }]);

      const single = await service.getPortfolioDashboard(appuser, 7, '1Y', undefined, { includePeriodReturns: true });

      expect(single.summary.periodReturns).toMatchObject({ moneyWeighted: null, timeWeighted: null });
    });
  });

  describe('getAllocation asset-class grouping', () => {
    it('groups holdings by asset class and flags unclassified holdings separately', async () => {
      Object.assign(DI.em, {
        findOne: vi.fn().mockResolvedValue(null),
        getKysely: databaseReturning([
                  { asset_class_name: 'Equities', asset_name: 'Apple Inc.', financial_asset_key: 1 },
                  { asset_class_name: 'Unclassified', asset_name: 'Mystery Asset', financial_asset_key: 2 },
                ]),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        { currentValue: 80, financialAssetKey: 1, financialAssetName: 'Apple Inc.', financialAssetSymbol: 'AAPL', financialAssetType: 'Stock' },
        { currentValue: 20, financialAssetKey: 2, financialAssetName: 'Mystery Asset', financialAssetSymbol: 'MYST', financialAssetType: 'Unclassified' },
      ]);

      const result = await service.getAllocation(entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }), 7, 1);

      expect(result.byAssetClass).toEqual(
        expect.arrayContaining([
          { percentage: 80, type: 'Equities', value: 80 },
          { percentage: 20, type: 'Unclassified', value: 20 },
        ]),
      );
      expect(result.unclassifiedHoldings).toEqual([{ name: 'Mystery Asset', value: 20 }]);
    });

    it('includes driftRows and guidanceText when the portfolio has a target allocation set', async () => {
      Object.assign(DI.em, {
        findOne: vi.fn().mockResolvedValue({ targetAllocation: { Equities: 60, Unclassified: 0 } }),
        getKysely: databaseReturning([{ asset_class_name: 'Equities', asset_name: 'Apple Inc.', financial_asset_key: 1 }]),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([
        { currentValue: 100, financialAssetKey: 1, financialAssetName: 'Apple Inc.', financialAssetSymbol: 'AAPL', financialAssetType: 'Stock' },
      ]);

      const result = await service.getAllocation(entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }), 7, 1);

      expect(result.driftRows).toEqual(
        expect.arrayContaining([expect.objectContaining({ assetClass: 'Equities', currentPct: 100, targetPct: 60 })]),
      );
      expect(result.guidanceText).toBeNull(); // nothing underweight past 5pt in this fixture
    });

    it('omits driftRows and guidanceText when the portfolio has no target allocation', async () => {
      Object.assign(DI.em, {
        findOne: vi.fn().mockResolvedValue({ targetAllocation: null }),
        getKysely: databaseReturning([]),
      });
      portfolioHoldingsServiceMock.getPortfolioHoldings.mockResolvedValue([]);

      const result = await service.getAllocation(entityFixture(Appuser, { appuserKey: 1, currencyKey: entityFixture(Currency, { code: 'EUR' }) }), 7, 1);

      expect(result.driftRows).toBeUndefined();
      expect(result.guidanceText).toBeUndefined();
    });
  });
});
