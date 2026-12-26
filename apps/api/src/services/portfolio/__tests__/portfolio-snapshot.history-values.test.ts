import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as T } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { DI } from '@app/database/di';
import { ensureCertificadoAforroReferenceData } from '@app/database/seeders/CertificadoAforroReferenceSeeder';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn(), getBenchmarkHistoricalPrices: vi.fn(async () => []) }) };
});

import { NetWorthService } from '@service/net-worth/net-worth.service';
import { getNetWorthHistoryReport } from '@service/reports/netWorthHistory.service';
import { getPortfolioPerformanceReport } from '@service/reports/portfolioPerformance.service';

import { SAVINGS_CERTIFICATE_TYPE_NAME } from '../certificado-aforro-holdings.service';
import portfolioDashboardService from '../portfolio-dashboard.service';
import portfolioHistoryStatusService from '../portfolio-history-status.service';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioMetricsService from '../portfolio-metrics.service';
import { loadLastWholePoints } from '../portfolio-period-performance';
import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

const TODAY = '2026-12-20';
const at = (day: string) => new Date(`${day}T00:00:00Z`);

/*
 * A rebuilt history must say what the nightly update would have written on each day: savings
 * certificates at their accrued value, zero once everything is sold, and no figure at all while
 * what is held has no value.
 */
describe('rebuilt portfolio history', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;
  let certificate: FinancialAsset;
  let eur: Currency;

  async function seed(portfolioCurrency: 'EUR' | 'USD' = 'EUR') {
    vi.useFakeTimers({ now: new Date(`${TODAY}T21:30:00Z`), toFake: ['Date'] });
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(DI.em, household, { portfolioCurrency });
    const { em, usd } = setup;
    await em.getConnection().execute('update "account" set "deleted_at" = now()');
    await em.getConnection().execute('update "portfolio" set "created_at" = ?', [at('2024-01-01')]);
    eur = await em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    const type = em.create(FinancialAssetType, { name: SAVINGS_CERTIFICATE_TYPE_NAME }, { partial: true });
    certificate = em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: 'Certificado de Aforro — Série F', symbol: 'CA-SERIE-F' }, { partial: true });
    await em.flush();
    await ensureCertificadoAforroReferenceData(em);
    await addExchangeRate(em, usd, eur, '2023-01-02', 0.8);
    await addExchangeRate(em, eur, usd, '2023-01-02', 1.25);
  }

  beforeEach(() => seed());

  const trade = (type: number, day: string, quantity: number, unitPrice: number, asset: FinancialAsset = setup.asset) =>
    portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: asset.symbol, financialAsset: asset, financialTransactionTypeId: type, portfolioId: setup.portfolio.portfolioKey,
      quantity, settlementCurrencyId: asset.currencyKey?.currencyKey ?? eur.currencyKey, skipMaintenance: true, transactionDate: day.includes('T') ? new Date(day) : at(day), unitPrice,
    }, setup.em);

  async function rows(): Promise<Map<string, PortfolioSnapshot>> {
    const found = await db.em().find(PortfolioSnapshot, { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey } }, { filters: false, orderBy: { snapshotDate: 'asc' } });
    return new Map(found.map((row) => [row.snapshotDate.toISOString().slice(0, 10), row]));
  }
  const figures = (row?: PortfolioSnapshot) => row && [row.totalValue, row.costBasis, row.appuserCurrencyTotalValue, row.appuserCurrencyCostBasis].map((value) => value ?? null);
  const rebuild = (from?: string) => portfolioSnapshotService.backfillSnapshotsForPortfolio(setup.portfolio.portfolioKey, from ? at(from) : undefined);

  /** What the nightly update writes when it runs on `day`, late in the evening. */
  async function nightlyOn(day: string) {
    vi.setSystemTime(new Date(`${day}T21:30:00Z`));
    const row = await portfolioSnapshotService.updateSnapshotForToday(setup.portfolio.portfolioKey);
    vi.setSystemTime(new Date(`${TODAY}T21:30:00Z`));
    return figures(row);
  }

  /** What the portfolios are worth at each point; `{ known }` where that is not all of it, null when none is. */
  const netWorthPoints = async (members?: Parameters<NetWorthService['getNetWorthHistory']>[1]) => {
    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false });
    const { points } = await new NetWorthService().getNetWorthHistory(appuser, { months: 8, ...members });
    return new Map(points.map((point) => [point.date, point.isComplete ? point.portfoliosTotal : { known: point.portfoliosTotal }]));
  };

  /** The nightly job knows no trade made after its day, so trades are entered as time passes. */
  async function expectRebuiltToMatchNightly(steps: { day: string; run?: () => Promise<unknown> }[]) {
    const nightly: [string, ReturnType<typeof figures>][] = [];
    for (const { day, run } of steps) {
      await run?.();
      nightly.push([day, await nightlyOn(day)]);
    }
    await rebuild();
    const rebuilt = await rows();
    expect(steps.map(({ day }) => [day, figures(rebuilt.get(day))])).toEqual(nightly);
    return rebuilt;
  }

  async function newAsset(symbol: string, currency = setup.usd, typeName?: string) {
    const financialAssetTypeKey = typeName ? setup.em.create(FinancialAssetType, { name: typeName }, { partial: true }) : setup.asset.financialAssetTypeKey;
    const asset = setup.em.create(FinancialAsset, { currencyKey: currency, financialAssetTypeKey, name: symbol, symbol }, { partial: true });
    await setup.em.flush();
    return asset;
  }

  /** A trade settled in a currency no rate leads from, so its cost is unknown but not its units. */
  async function settleInUnconvertible({ transactionKey }: { transactionKey: number }) {
    const aoa = setup.em.create(Currency, { code: 'AOA', num: '973' }, { partial: true });
    await setup.em.flush();
    await db.em().getConnection().execute('update financial_transaction set settlement_currency_key = ?, appuser_settlement_amount = null, appuser_unit_amount = null where transaction_key = ?', [aoa.currencyKey, transactionKey]);
  }

  async function liveValue() {
    const holdings = await portfolioHoldingsService.getPortfolioHoldings(setup.appuser, setup.portfolio.portfolioKey, household.tenant.tenantKey);
    return holdings.reduce((sum, holding) => sum + (holding.currentValue ?? 0), 0);
  }

  describe('savings certificates', () => {
    it('values a portfolio of only certificates each day as the nightly update does', async () => {
      const rebuilt = await expectRebuiltToMatchNightly([
        { day: '2024-01-31', run: () => trade(T.BUY, '2024-01-31', 10_000, 1, certificate) },
        // Interest is credited on 1 May, as April has no 31st, then on 31 July.
        { day: '2024-04-30' }, { day: '2024-05-01' }, { day: '2024-07-30' }, { day: '2024-07-31' }, { day: '2025-02-01' }, { day: '2026-12-19' }, { day: TODAY },
      ]);
      expect(rebuilt.size).toBe((at(TODAY).getTime() - at('2024-01-31').getTime()) / 86_400_000 + 1);
      expect(Number(rebuilt.get('2024-04-30')?.totalValue)).toBe(10_000);
      expect(Number(rebuilt.get('2024-05-01')?.totalValue)).toBeGreaterThan(10_000);
      expect(Number(rebuilt.get(TODAY)?.totalValue)).toBeGreaterThan(10_400);
    });

    it('credits interest on its day whatever the time of day the subscription was recorded at', async () => {
      await expectRebuiltToMatchNightly([
        { day: '2026-01-15', run: () => trade(T.BUY, '2026-01-15T23:00:00Z', 5000, 1, certificate) },
        { day: '2026-04-14' }, { day: '2026-04-15' }, { day: '2026-04-16' },
      ]);
      expect((await rows()).get('2026-04-15')?.totalValue).toBeGreaterThan(5000);
    });

    it.each([PortfolioCostBasisMethod.FIFO, PortfolioCostBasisMethod.AVERAGE])('counts a partial redemption against the oldest lot (%s)', async (costBasisMethod) => {
      await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod });
      const rebuilt = await expectRebuiltToMatchNightly([
        { day: '2024-02-10', run: () => trade(T.BUY, '2024-02-10', 10_000, 1, certificate) },
        { day: '2025-03-05', run: () => trade(T.BUY, '2025-03-05', 2000, 1, certificate) },
        { day: '2025-09-09' },
        { day: '2025-09-10', run: () => trade(T.SELL, '2025-09-10', 4000, 1, certificate) },
        { day: '2026-06-01' },
        { day: '2026-06-02', run: () => trade(T.SELL, '2026-06-02', 8000, 1, certificate) },
        { day: TODAY },
      ]);
      expect(Number(rebuilt.get('2025-09-10')?.costBasis)).toBe(8000);
      expect(figures(rebuilt.get('2026-06-02'))).toEqual([0, 0, 0, 0]);
    });

    it('adds a certificate bought before the first other trade to the shares held later', async () => {
      await addAssetPrice(setup.em, setup.asset, '2025-06-02', 100);
      const rebuilt = await expectRebuiltToMatchNightly([
        { day: '2024-01-15', run: () => trade(T.BUY, '2024-01-15', 10_000, 1, certificate) },
        { day: '2025-06-01' },
        { day: '2025-06-02', run: () => trade(T.BUY, '2025-06-02', 10, 100) },
        { day: TODAY },
      ]);
      // Ten shares at $100 are €800 on top of the certificate.
      expect(Number(rebuilt.get('2025-06-02')?.totalValue)).toBeCloseTo(Number(rebuilt.get('2025-06-01')?.totalValue) + 800, 2);
    });

    it('converts them for an owner and a portfolio in another currency', async () => {
      const usd = setup.usd;
      await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { currencyKey: usd });
      await trade(T.BUY, '2025-01-15', 10_000, 1, certificate);
      await addExchangeRate(setup.em, eur, usd, '2025-06-02', 1.1);
      const expected = await nightlyOn(TODAY);
      await rebuild();
      expect(figures((await rows()).get(TODAY))).toEqual(expected);

      await db.em().getConnection().execute('update appuser set currency_key = ?', [usd.currencyKey]);
      const [, , ownerValue] = await nightlyOn(TODAY) ?? [];
      await rebuild();
      const rebuilt = await rows();
      expect(Number(rebuilt.get(TODAY)?.appuserCurrencyTotalValue)).toBe(ownerValue);
      expect(Number(rebuilt.get('2025-01-15')?.appuserCurrencyTotalValue)).toBe(12_500);
      expect(Number(rebuilt.get('2025-06-02')?.appuserCurrencyCostBasis)).toBe(11_000);
    });

    it('never counts them at face value when no rate leads to the owner\'s currency', async () => {
      await trade(T.BUY, '2025-01-15', 10_000, 1, certificate);
      const aoa = setup.em.create(Currency, { code: 'AOA', num: '973' }, { partial: true });
      await setup.em.flush();
      await db.em().getConnection().execute('update appuser set currency_key = ?', [aoa.currencyKey]);
      await rebuild();
      expect((await rows()).size).toBe(0);
      DI.em.clear();
      const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
      const netWorth = await new NetWorthService().getNetWorth(appuser);
      expect([netWorth.assets.portfolios, netWorth.isComplete]).toEqual([0, false]);
    });

    it('reports the history of a portfolio of certificates as ready', async () => {
      await trade(T.BUY, '2025-01-15', 10_000, 1, certificate);
      await rebuild();
      await expect(portfolioHistoryStatusService.getPortfolioHistoryStatus(setup.appuser, setup.portfolio.portfolioKey, household.tenant.tenantKey)).resolves.toMatchObject({ assetsPending: 0, status: 'ready' });
    });
  });

  it('values cash, which has no price, at one a unit', async () => {
    const cash = await newAsset('EUR', eur, 'Cash');
    await trade(T.BUY, '2026-12-01', 500, 1, cash);
    await rebuild();
    expect(figures((await rows()).get('2026-12-10'))).toEqual([500, 500, 500, 500]);
  });

  describe('after everything is sold', () => {
    async function soldOut() {
      await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
      await trade(T.BUY, '2026-06-01', 10, 100);
      return trade(T.SELL, '2026-08-10', 10, 100);
    }

    it('writes zero from the sale on, and nothing before the first trade', async () => {
      await soldOut();
      await rebuild('2026-05-01');
      const rebuilt = await rows();
      expect([...rebuilt.keys()][0]).toBe('2026-06-01');
      expect(figures(rebuilt.get('2026-08-09'))).toEqual([800, 800, 800, 800]);
      expect(figures(rebuilt.get('2026-08-10'))).toEqual([0, 0, 0, 0]);
      expect([...rebuilt.keys()].at(-1)).toBe(TODAY);
    });

    it('keeps net worth history at zero after a note edit on the last sale, for the household and its owner', async () => {
      const sale = await soldOut();
      await rebuild();
      await portfolioTransactionService.updatePortfolioTransaction(setup.appuser, setup.portfolio.portfolioKey, sale.transactionKey, { notes: 'checked' }, { enqueue: { send: vi.fn(), sendAfter: vi.fn() } }, household.tenant.tenantKey);

      for (const members of [undefined, { appuserKeys: [household.appuser.appuserKey], shared: false }]) {
        const points = await netWorthPoints({ members });
        expect(points.get('2026-07-31')).toBe(800);
        for (const month of ['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30']) expect(points.get(month)).toBe(0);
      }
    });

    it('reads the zero days as no return at all', async () => {
      await soldOut();
      await rebuild();
      const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey);
      expect(metrics).toMatchObject({ annualYield: null, currentValue: 0, maxDrawdown: 0, sharpeRatio: null, volatility: 0 });

      for (const period of ['1M', '6M', 'ALL'] as const) {
        const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, period, household.tenant.tenantKey, { includePeriodReturns: true });
        expect([0, null]).toContain(summary.periodReturn);
        expect([0, null]).toContain(summary.periodReturns?.timeWeighted);
        expect([0, null]).toContain(summary.periodReturns?.moneyWeighted);
        const chart = await portfolioDashboardService.getPerformanceData(setup.appuser, setup.portfolio.portfolioKey, period, household.tenant.tenantKey);
        expect(chart.normalizedDataPoints?.length).toBe(chart.dataPoints.length);
        expect(chart.normalizedDataPoints?.every((point) => point.value === 0)).toBe(true);
        expect(chart.dataPoints.at(-1)?.value).toBe(0);
      }
    });

    it('measures a position bought after the zero days from its own purchase', async () => {
      await soldOut();
      await trade(T.BUY, '2026-11-02', 10, 100);
      await addAssetPrice(setup.em, setup.asset, '2026-11-20', 110);
      await rebuild();
      const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey, { includePeriodReturns: true });
      expect(summary.periodReturns?.timeWeighted).toBeCloseTo(10, 1);
    });
  });

  describe('while nothing held has a value', () => {
    const unlisted = () => newAsset('UNL');

    it('writes no zero before the first price arrives', async () => {
      await trade(T.BUY, '2026-10-01', 10, 100);
      await addAssetPrice(setup.em, setup.asset, '2026-10-05', 100);
      await rebuild();
      expect([...(await rows()).keys()][0]).toBe('2026-10-05');
    });

    it('does not carry the value of a sold holding over the days only an unpriced one is held', async () => {
      await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
      await trade(T.BUY, '2026-06-01', 10, 100);
      await trade(T.BUY, '2026-06-01', 5, 100, await unlisted());
      await trade(T.SELL, '2026-08-10', 10, 100);
      await rebuild();
      const rebuilt = await rows();
      expect(figures(rebuilt.get('2026-08-09'))?.[0]).toBe(800);
      expect(figures(rebuilt.get('2026-08-10'))).toEqual([null, null, null, null]);
      await expect(nightlyOn(TODAY)).resolves.toEqual([null, null, null, null]);

      const points = await netWorthPoints();
      expect([points.get('2026-07-31'), points.get('2026-09-30')]).toEqual([{ known: 800 }, { known: null }]);
      // A rebuild that starts later still knows the days before it.
      await rebuild('2026-10-01');
      expect(figures((await rows()).get('2026-11-01'))).toEqual([null, null, null, null]);
      const chart = await portfolioDashboardService.getPerformanceData(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey);
      expect(chart.dataPoints.at(-1)).toMatchObject({ date: '2026-08-09', value: 800 });
      expect(chart.completeness?.isComplete).toBe(true);
    });

    it('has no annual yield or Sharpe ratio, rather than counting the holding as lost', async () => {
      const asset = await unlisted();
      await addAssetPrice(setup.em, setup.asset, '2025-01-02', 100);
      await addAssetPrice(setup.em, setup.asset, '2026-12-01', 121);
      await trade(T.BUY, '2025-01-02', 10, 100);
      await rebuild();
      const read = async () => (await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey)).metrics;
      const before = await read();
      expect(before.annualYield).toBeCloseTo(10.2, 0);
      expect(before.sharpeRatio).toBeGreaterThan(0);

      await trade(T.BUY, '2025-01-03', 10, 100, asset);
      await expect(read()).resolves.toMatchObject({ annualYield: null, sharpeRatio: null, totalReturn: before.totalReturn, totalReturnIncomplete: true });
    });

    it('says so after a sale too, rather than carrying its zero', async () => {
      await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
      await trade(T.BUY, '2026-06-01', 10, 100);
      await trade(T.SELL, '2026-08-10', 10, 100);
      const rebuilt = await expectRebuiltToMatchNightly([
        { day: '2026-08-10' }, { day: '2026-08-19' },
        { day: '2026-08-20', run: async () => trade(T.BUY, '2026-08-20', 5, 100, await unlisted()) },
        { day: '2026-08-21' }, { day: TODAY },
      ]);
      expect(figures(rebuilt.get('2026-08-19'))).toEqual([0, 0, 0, 0]);
      expect(figures(rebuilt.get('2026-08-20'))).toEqual([null, null, null, null]);
      const points = await netWorthPoints();
      expect([points.get('2026-07-31'), points.get('2026-08-31'), points.get('2026-11-30')]).toEqual([800, { known: null }, { known: null }]);

      await rebuild('2026-10-01');
      expect(figures((await rows()).get('2026-10-01'))).toEqual([null, null, null, null]);
    });

    describe('of a portfolio that never had a value', () => {
      const nothing = [null, null, null, null];
      const buyUnlisted = async () => {
        const asset = await unlisted();
        await trade(T.BUY, '2026-08-20', 5, 100, asset);
        return asset;
      };

      it('writes no figure at night, and no row when rebuilt', async () => {
        await buyUnlisted();
        await expect(nightlyOn('2026-12-18')).resolves.toEqual(nothing);
        await expect(nightlyOn('2026-12-19')).resolves.toEqual(nothing);
        await rebuild();
        expect((await rows()).size).toBe(0);
        // The nightly row does not make the days after it look like a value that was lost.
        await nightlyOn('2026-12-01');
        await rebuild('2026-12-10');
        expect([...(await rows()).keys()]).toEqual(['2026-12-01']);
      });

      it('still writes zero while nothing was ever traded', async () => {
        await expect(nightlyOn('2026-12-18')).resolves.toEqual([0, 0, 0, 0]);
      });

      /** As the nightly update wrote these days before it told no value from no worth; the cost it always kept. */
      const writtenAsZero = (...days: string[]) => db.em().getConnection().execute(`update portfolio_snapshot set total_value = 0, appuser_currency_total_value = 0, cost_basis = 400, appuser_currency_cost_basis = 400 where snapshot_date in (${days.map(() => '?').join(', ')})`, days);

      it('is unknown in net worth, not worth nothing, also on days written as zero', async () => {
        await buyUnlisted();
        for (const day of ['2026-09-30', '2026-10-31', '2026-11-30']) await nightlyOn(day);
        await writtenAsZero('2026-09-30');
        const points = await netWorthPoints();
        expect([points.get('2026-09-30'), points.get('2026-10-31'), points.get('2026-11-30')]).toEqual([{ known: null }, { known: null }, { known: null }]);
        // Neither the row nor the month's total changes: the month is only marked.
        expect(figures((await rows()).get('2026-09-30'))).toEqual([0, 400, 0, 400]);
        const { data } = await getNetWorthHistoryReport({ filters: { fromDate: '2026-09-01T00:00:00Z' }, tenant: household.tenant, user: setup.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
        expect(data[0]).toEqual({ breakdown: { assets: null, liabilities: 0 }, date: '2026-09-01T00:00:00.000Z', isComplete: false, netWorth: 0 });
      });

      describe('in a month that closes on a zero written before', () => {
        const report = async (fromDate: string) => {
          const { data } = await getNetWorthHistoryReport({ filters: { fromDate: `${fromDate}T00:00:00Z` }, tenant: household.tenant, user: setup.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
          return data.map((row) => [row.date.slice(0, 7), row.netWorth, row.isComplete]);
        };
        /** Closes months from the plain history, as the installed mobile apps do. */
        const inApp = async (from: string) => {
          const { points } = await new NetWorthService().getNetWorthHistory(setup.appuser, { months: 8 });
          const byMonth = Map.groupBy(points.filter((point) => point.date >= from), (point) => point.date.slice(0, 7));
          return [...byMonth].map(([month, days]) => [month, (days.findLast((point) => point.isComplete) ?? days.findLast((point) => point.totalNetWorth !== null))?.totalNetWorth, days.at(-1)?.isComplete]);
        };
        const balances = async (...steps: [string, number][]) => {
          await db.em().getConnection().execute('update "account" set deleted_at = null, created_at = ?, opening_balance = 3000, opening_balance_date = ?, appuser_currency_balance = 3000 where account_key = ?', [at('2026-01-01'), at('2026-01-01'), household.account.accountKey]);
          for (const [day, appuserCurrencyBalance] of steps) await addTransaction(db.em(), household, { amount: 10, appuserCurrencyBalance, date: at(day), status: 'BOOKED' });
        };
        const startPortfolio = (day: string) => db.em().getConnection().execute('update "portfolio" set "created_at" = ?', [at(day)]);
        const writeZeros = async (...days: string[]) => {
          for (const day of days) await nightlyOn(day);
          await writtenAsZero(...days);
        };

        it('keeps the closing net worth when the first purchase was in that month', async () => {
          await balances(['2026-09-05', 3000], ['2026-09-25', 5000], ['2026-10-05', 5200]);
          await startPortfolio('2026-09-10');
          await trade(T.BUY, '2026-09-10', 5, 100, await unlisted());
          await writeZeros('2026-09-10', '2026-09-25', '2026-09-30', '2026-10-05', '2026-10-31');
          expect((await report('2026-08-01')).slice(0, 3)).toEqual([['2026-08', 3000, true], ['2026-09', 5000, false], ['2026-10', 5200, false]]);
          expect((await inApp('2026-08-01')).slice(0, 3)).toEqual([['2026-08', 3000, true], ['2026-09', 5000, false], ['2026-10', 5200, false]]);
        });

        it('keeps it when the portfolio was empty until then', async () => {
          await balances(['2026-09-05', 3000], ['2026-09-10', 2600], ['2026-09-25', 5000]);
          for (const day of ['2026-08-31', '2026-09-05']) await nightlyOn(day);
          await trade(T.BUY, '2026-09-10', 5, 100, await unlisted());
          await writeZeros('2026-09-10', '2026-09-25', '2026-09-30');
          for (const months of [await report('2026-08-01'), await inApp('2026-08-01')]) {
            expect(months.slice(0, 2)).toEqual([['2026-08', 3000, true], ['2026-09', 5000, false]]);
          }
        });

        it('keeps it when something else has no value at the end of the month', async () => {
          await balances(['2026-09-05', 3000], ['2026-09-25', 5000], ['2026-09-29', 4000]);
          await startPortfolio('2026-09-10');
          await trade(T.BUY, '2026-09-10', 5, 100, await unlisted());
          await writeZeros('2026-09-10', '2026-09-25', '2026-09-29', '2026-09-30');
          const aoa = setup.em.create(Currency, { code: 'AOA', num: '973' }, { partial: true });
          await setup.em.flush();
          const foreign = await addAccount(db.em(), household, { currency: aoa });
          await db.em().getConnection().execute('update "account" set created_at = ?, opening_balance = 100, opening_balance_date = ?, appuser_currency_balance = null where account_key = ?', [at('2026-09-28'), at('2026-09-28'), foreign.accountKey]);
          for (const months of [await report('2026-09-01'), await inApp('2026-09-01')]) expect(months[0]).toEqual(['2026-09', 5000, false]);
        });

        it('closes on the recorded amount whatever mix of days in the month is not known in full', async () => {
          const days = ['2026-09-05', '2026-09-10', '2026-09-15', '2026-09-20', '2026-09-25', '2026-09-30'];
          const balanceOn = (index: number) => 3000 + 100 * index;
          await balances(...days.map((day, index): [string, number] => [day, balanceOn(index)]));
          const { transactionKey } = await trade(T.BUY, '2026-09-05', 5, 100, await unlisted());
          const other = setup.em.create(Portfolio, { currencyKey: eur, name: 'Other', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
          await setup.em.flush();
          await startPortfolio('2026-01-01');
          const run = (query: string, params: unknown[] = []) => db.em().getConnection().execute(query, params);

          await fc.assert(fc.asyncProperty(
            // The never-priced holding's purchase; no row after it has a real zero.
            fc.integer({ max: days.length, min: 0 }),
            fc.array(fc.record({
              neverPriced: fc.constantFrom(0, null),
              other: fc.constantFrom<[null | number, boolean | null]>([500, false], [500, null], [500, true], [0, true], [null, null]),
            }), { maxLength: days.length, minLength: days.length }),
            async (bought, rowsOn) => {
              await run('update financial_transaction set transaction_date = ? where transaction_key = ?', [at(days[bought] ?? '2026-10-01'), transactionKey]);
              await run('delete from portfolio_snapshot');
              for (const [index, day] of days.entries()) {
                const row = rowsOn[index]!;
                for (const [portfolio, value, mark] of [[setup.portfolio, index < bought ? 0 : row.neverPriced, null], [other, ...row.other]] as const) {
                  await run('insert into portfolio_snapshot (portfolio_key, snapshot_date, currency_key, appuser_currency_key, total_value, appuser_currency_total_value, is_partly_priced, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, now(), now())', [portfolio.portfolioKey, day, eur.currencyKey, eur.currencyKey, value, value, mark]);
                }
              }
              DI.em.clear();

              // As the month closed before anything was marked: only a day with a missing value was a gap.
              const isGap = days.map((_, index) => rowsOn[index]!.other[0] === null || (index >= bought && rowsOn[index]!.neverPriced === null));
              const close = isGap.includes(false) ? isGap.lastIndexOf(false) : days.length - 1;
              const isWhole = bought === days.length && !isGap.at(-1) && rowsOn.at(-1)!.other[1] !== true;
              const expected = ['2026-09', balanceOn(close) + (rowsOn[close]!.other[0] ?? 0), isWhole];
              expect([(await report('2026-09-01'))[0], (await inApp('2026-09-01'))[0]]).toEqual([expected, expected]);
            },
          ), { numRuns: 60 });
        });

        it('closes the month of the first price on the priced total, with no change into it', async () => {
          await balances(['2026-10-05', 5000]);
          const asset = await unlisted();
          await trade(T.BUY, '2026-08-20', 5, 100, asset);
          await writeZeros('2026-09-30', '2026-10-05');
          await addAssetPrice(setup.em, asset, '2026-10-20', 100);
          for (const day of ['2026-10-31', '2026-11-30', '2026-12-19']) await nightlyOn(day);
          for (const months of [await report('2026-09-01'), await inApp('2026-09-01')]) {
            expect(months).toEqual([['2026-09', 3000, false], ['2026-10', 5400, true], ['2026-11', 5400, true], ['2026-12', 3400, true]]);
          }
        });
      });

      it('marks a zero written for units received at no cost', async () => {
        await buyUnlisted();
        await db.em().getConnection().execute('update financial_transaction set settlement_amount = 0, appuser_settlement_amount = 0');
        await nightlyOn('2026-09-30');
        await db.em().getConnection().execute('update portfolio_snapshot set total_value = 0, appuser_currency_total_value = 0, cost_basis = 0, appuser_currency_cost_basis = 0');
        expect((await netWorthPoints()).get('2026-09-30')).toEqual({ known: null });
      });

      it('marks the days written as zero, and none from the first price on', async () => {
        const asset = await buyUnlisted();
        for (const day of ['2026-09-30', '2026-10-31']) await nightlyOn(day);
        await writtenAsZero('2026-09-30', '2026-10-31');
        await addAssetPrice(setup.em, asset, '2026-11-10', 100);
        await nightlyOn('2026-11-30');
        const points = await netWorthPoints();
        expect([points.get('2026-09-30'), points.get('2026-10-31'), points.get('2026-11-30')]).toEqual([{ known: null }, { known: null }, 400]);
      });

      it('does not mark a zero of an empty portfolio, a sold-out one or a holding priced at zero', async () => {
        await nightlyOn('2026-07-31');
        const asset = await buyUnlisted();
        await trade(T.SELL, '2026-09-10', 5, 100, asset);
        await nightlyOn('2026-09-30');
        const worthless = await newAsset('GONE', eur);
        await trade(T.BUY, '2026-10-05', 5, 100, worthless);
        await addAssetPrice(setup.em, worthless, '2026-10-05', 0);
        await nightlyOn('2026-10-31');
        expect(figures((await rows()).get('2026-10-31'))).toEqual([0, 500, 0, 500]);
        const points = await netWorthPoints();
        expect([points.get('2026-07-31'), points.get('2026-09-30'), points.get('2026-10-31')]).toEqual([0, 0, 0]);
      });

      describe('measured from days written as zero', () => {
        const measured = async (period: '1M' | '3M' | 'ALL') => {
          const chart = await portfolioDashboardService.getPerformanceData(setup.appuser, setup.portfolio.portfolioKey, period, household.tenant.tenantKey);
          const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, period, household.tenant.tenantKey, { includePeriodReturns: true });
          return { firstPoint: chart.dataPoints[0]?.date, lastReturn: chart.normalizedDataPoints?.at(-1)?.value, timeWeighted: summary.periodReturns?.timeWeighted, values: chart.dataPoints.map((point) => point.value) };
        };
        const performance = async (fromDate: string, toDate?: string) => (await getPortfolioPerformanceReport({ filters: { fromDate: `${fromDate}T00:00:00Z`, toDate: toDate && `${toDate}T00:00:00Z` }, tenant: household.tenant, user: setup.appuser } as Parameters<typeof getPortfolioPerformanceReport>[0])).data[0];
        const firstPriced = async () => {
          const asset = await buyUnlisted();
          for (const day of ['2026-08-20', '2026-09-30', '2026-11-19', '2026-11-20']) await nightlyOn(day);
          await writtenAsZero('2026-08-20', '2026-09-30', '2026-11-19', '2026-11-20');
          await addAssetPrice(setup.em, asset, '2026-12-10', 100);
          for (const day of ['2026-12-10', TODAY]) await nightlyOn(day);
        };

        it('leaves them out of the chart and the return, which had lost everything on the first one', async () => {
          await firstPriced();
          // Bought at 100 dollars, worth 100 dollars at the first price.
          await expect(measured('ALL')).resolves.toMatchObject({ firstPoint: '2026-12-10', lastReturn: 0, timeWeighted: 0, values: [400, 400] });
          // A rebuilt history has no row before the first price.
          await rebuild();
          await expect(measured('ALL')).resolves.toMatchObject({ firstPoint: '2026-12-10', lastReturn: 0, timeWeighted: 0 });
        });

        it('does so when the portfolio was empty at first', async () => {
          await nightlyOn('2026-08-10');
          await firstPriced();
          await expect(measured('ALL')).resolves.toMatchObject({ lastReturn: 0, timeWeighted: 0, values: [0, 400, 400] });
        });

        it('takes no gain or loss from the first price into the return of every portfolio together', async () => {
          await firstPriced();
          const other = setup.em.create(Portfolio, { currencyKey: eur, name: 'Other', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
          await setup.em.flush();
          await addAssetPrice(setup.em, setup.asset, '2026-08-01', 100);
          await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
            assetSymbol: setup.asset.symbol, financialAsset: setup.asset, financialTransactionTypeId: T.BUY, portfolioId: other.portfolioKey,
            quantity: 10, settlementCurrencyId: setup.usd.currencyKey, skipMaintenance: true, transactionDate: at('2026-08-01'), unitPrice: 100,
          }, setup.em);
          await portfolioSnapshotService.backfillSnapshotsForPortfolio(other.portfolioKey);
          for (const period of ['1M', 'ALL'] as const) {
            const { normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, null, period, household.tenant.tenantKey);
            expect(normalizedDataPoints?.at(-1)?.date).toBe(TODAY);
            expect(new Set(normalizedDataPoints?.map((point) => point.value))).toEqual(new Set([0]));
          }
        });

        it('does not call the first price a gain in a period that opens or closes on one', async () => {
          await firstPriced();
          await expect(performance('2026-10-01')).resolves.toMatchObject({ change: null, endValue: 400, startValue: null });
          await expect(performance('2026-08-01', '2026-10-15')).resolves.toMatchObject({ change: null, endValue: null, startValue: 0 });
          await expect(performance('2026-12-15')).resolves.toMatchObject({ change: 0, startValue: 400 });
        });

        it('leaves them out of the risk metrics', async () => {
          await firstPriced();
          await rebuild();
          const days = Array.from({ length: 40 }, (_, index) => new Date(at('2026-10-20').getTime() + index * 86_400_000).toISOString().slice(0, 10));
          for (const day of days) await nightlyOn(day);
          await writtenAsZero(...days);
          const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey);
          expect(metrics).toMatchObject({ maxDrawdown: null, readiness: { performance: { status: 'insufficient_history' } } });
        });

        it('reads no price another household set for the same holding', async () => {
          await firstPriced();
          const other = await seedHousehold(db.em());
          const { financialAssetKey: assetKey } = await setup.em.findOneOrFail(FinancialAsset, { symbol: 'UNL' });
          const override = 'insert into financial_asset_price_override (tenant_key, financial_asset_key, currency_key, date, price, created_at, updated_at) values (?, ?, ?, ?, 0, now(), now())';
          await db.em().getConnection().execute(override, [other.tenant.tenantKey, assetKey, setup.usd.currencyKey, at('2026-08-20')]);
          expect((await measured('ALL')).firstPoint).toBe('2026-12-10');
          // Their own price of zero makes the stored zeros known.
          await db.em().getConnection().execute(override, [household.tenant.tenantKey, assetKey, setup.usd.currencyKey, at('2026-08-20')]);
          expect((await measured('ALL')).firstPoint).toBe('2026-08-20');
        });

        it('still counts a holding really worth zero as zero', async () => {
          const worthless = await newAsset('GONE', eur);
          await trade(T.BUY, '2026-10-05', 5, 100, worthless);
          await addAssetPrice(setup.em, worthless, '2026-10-05', 0);
          await rebuild();
          await expect(performance('2026-10-01')).resolves.toMatchObject({ change: -500, endValue: 0, startValue: 0, timeWeightedReturn: -100 });
          // Worth nothing throughout, so the report leaves it out; an unknown start would list it.
          await expect(performance('2026-11-01')).resolves.toBeUndefined();
          expect((await measured('ALL')).firstPoint).toBe('2026-10-05');
        });
      });

      it('leaves its unknown days out of the chart, and does not call the first price a gain', async () => {
        const asset = await buyUnlisted();
        for (const day of ['2026-11-19', '2026-11-20', '2026-11-21']) await nightlyOn(day);
        await addAssetPrice(setup.em, asset, '2026-12-10', 100);
        for (const day of ['2026-12-10', TODAY]) await nightlyOn(day);

        const chart = await portfolioDashboardService.getPerformanceData(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey);
        expect(chart.dataPoints.map((point) => [point.date, point.value])).toEqual([['2026-12-10', 400], [TODAY, 400]]);
        const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, '1M', household.tenant.tenantKey, { includePeriodReturns: true });
        expect([summary.periodReturn, summary.periodReturns?.timeWeighted, summary.periodReturns?.moneyWeighted]).toEqual([null, null, null]);
      });
    });
  });

  describe('a portfolio with an unpriced purchase beside another', () => {
    let steady: Portfolio;
    const daysFrom = (from: string, to: string) => Array.from({ length: (at(to).getTime() - at(from).getTime()) / 86_400_000 + 1 }, (_, index) => new Date(at(from).getTime() + index * 86_400_000).toISOString().slice(0, 10));
    const store = (portfolio: Portfolio, days: string[], value: null | number) => db.em().getConnection().execute(`insert into portfolio_snapshot (portfolio_key, snapshot_date, currency_key, appuser_currency_key, total_value, appuser_currency_total_value, created_at, updated_at) values ${days.map(() => '(?, ?, ?, ?, ?, ?, now(), now())').join(', ')}`, days.flatMap((day) => [portfolio.portfolioKey, day, eur.currencyKey, eur.currencyKey, value, value]));

    /** 800 held in the steady portfolio all along; no price ever moves. */
    beforeEach(async () => {
      steady = setup.em.create(Portfolio, { currencyKey: eur, name: 'Steady', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
      await setup.em.flush();
      await addAssetPrice(setup.em, setup.asset, '2026-08-01', 100);
      await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
        assetSymbol: setup.asset.symbol, financialAsset: setup.asset, financialTransactionTypeId: T.BUY, portfolioId: steady.portfolioKey,
        quantity: 10, settlementCurrencyId: setup.usd.currencyKey, skipMaintenance: true, transactionDate: at('2026-08-01'), unitPrice: 100,
      }, setup.em);
      await store(steady, daysFrom('2026-08-01', TODAY), 800);
    });

    const buyUnpriced = async (day: string) => {
      const asset = await newAsset('UNL');
      await trade(T.BUY, day, 5, 100, asset);
      return asset;
    };
    const chartReturns = async () => new Set((await portfolioDashboardService.getPerformanceData(setup.appuser, null, 'ALL', household.tenant.tenantKey)).normalizedDataPoints?.map((point) => point.value));
    const risk = async () => {
      const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey);
      return [metrics.maxDrawdown, metrics.volatility];
    };

    it.each([{ name: 'empty until then', wasEmpty: true }, { name: 'with no history before', wasEmpty: false }])('takes no loss from it while there is no price, $name', async ({ wasEmpty }) => {
      if (wasEmpty) await store(setup.portfolio, daysFrom('2026-08-10', '2026-11-30'), 0);
      await buyUnpriced('2026-12-01');
      await store(setup.portfolio, daysFrom('2026-12-01', TODAY), null);
      expect(await chartReturns()).toEqual(new Set([0]));
      expect(await risk()).toEqual([0, 0]);
    });

    it.each([{ name: 'empty until then', wasEmpty: true }, { name: 'with no history before', wasEmpty: false }])('takes no loss or gain when the price comes, $name', async ({ wasEmpty }) => {
      if (wasEmpty) await store(setup.portfolio, daysFrom('2026-08-10', '2026-11-30'), 0);
      const asset = await buyUnpriced('2026-12-01');
      await store(setup.portfolio, daysFrom('2026-12-01', '2026-12-09'), null);
      await addAssetPrice(setup.em, asset, '2026-12-10', 100);
      await store(setup.portfolio, daysFrom('2026-12-10', TODAY), 400);
      expect(await chartReturns()).toEqual(new Set([0]));
      expect(await risk()).toEqual([0, 0]);
    });

    it('still counts a fall of the prices', async () => {
      await buyUnpriced('2026-12-01');
      await store(setup.portfolio, daysFrom('2026-12-01', TODAY), null);
      await db.em().getConnection().execute('update portfolio_snapshot set total_value = 600, appuser_currency_total_value = 600 where portfolio_key = ? and snapshot_date >= ?', [steady.portfolioKey, '2026-11-01']);
      expect((await risk())[0]).toBeCloseTo(25, 6);
    });

    describe('with a fall of 25% in the other portfolio on 1 November', () => {
      let alone: (null | number)[];
      beforeEach(async () => {
        await db.em().getConnection().execute('update portfolio_snapshot set total_value = 600, appuser_currency_total_value = 600 where portfolio_key = ? and snapshot_date >= ?', [steady.portfolioKey, '2026-11-01']);
        alone = await risk();
      });

      it.each([
        { name: 'empty, then holding something never priced', stored: [['2026-08-01', '2026-10-19', 0], ['2026-10-20', TODAY, null]] },
        { name: 'bought on 20 October, first priced on 10 December', stored: [['2026-08-01', '2026-10-19', 0], ['2026-10-20', '2026-12-09', null], ['2026-12-10', TODAY, 400]] },
        { bought: '2026-08-01', fall: 200 / 1200, name: 'priced, its rows stopping on 19 October', stored: [['2026-08-01', '2026-10-19', 400]] },
        { bought: '2026-08-10', name: 'empty for nine days, then never priced', stored: [['2026-08-01', '2026-08-09', 0], ['2026-08-10', TODAY, null]] },
      ] as { bought?: string; fall?: number; name: string; stored: [string, string, null | number][] }[])('shows it at its weight beside one $name', async ({ bought = '2026-10-20', fall = 0.25, stored }) => {
        await buyUnpriced(bought);
        for (const [from, to, value] of stored) await store(setup.portfolio, daysFrom(from, to), value);

        const [drawdown, volatility] = await risk();
        expect(drawdown).toBeCloseTo(fall * 100, 4);
        expect(volatility).toBeCloseTo((alone[1] ?? Number.NaN) * fall / 0.25, 4);
        const { normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, null, 'ALL', household.tenant.tenantKey);
        expect(normalizedDataPoints?.at(-1)?.date).toBe(TODAY);
        expect(normalizedDataPoints?.at(-1)?.value).toBeCloseTo(-fall * 100, 6);
      });
    });

    it.each([
      { after: 300, bought: false, fall: 100 / 1200, name: 'no trade' },
      { after: 700, bought: true, fall: 100 / 1600, name: 'a purchase of 400' },
      { after: 800, bought: true, fall: 0, name: 'a purchase of 400 and no price change' },
    ])('counts what changed over a gap on the day the value returns, with $name in the gap', async ({ after, bought, fall }) => {
      const asset = await buyUnpriced('2026-08-01');
      await store(setup.portfolio, daysFrom('2026-08-01', '2026-10-19'), 400);
      if (bought) await trade(T.BUY, '2026-11-10', 5, 100, asset);
      await store(setup.portfolio, daysFrom('2026-12-10', TODAY), after);
      expect((await risk())[0]).toBeCloseTo(fall * 100, 4);
    });

    describe('sold after its last recorded value', () => {
      const sellAfterLastValue = async (asset: FinancialAsset, trades: [string, number, number][]) => {
        await store(setup.portfolio, daysFrom('2026-08-01', '2026-10-19'), 400);
        for (const [day, quantity, unitPrice] of trades) await trade(T.SELL, day, quantity, unitPrice, asset);
      };
      /** The chart's last return and the drawdown: a loss of `fall` of the 1,200 shows in both. */
      const lossFigures = async () => {
        const { normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, null, 'ALL', household.tenant.tenantKey);
        return [normalizedDataPoints?.at(-1)?.value, (await risk())[0]].map((value) => Math.round((value ?? Number.NaN) * 1e4) / 1e4);
      };

      it.each([{ hasEmptyRows: true }, { hasEmptyRows: false }])('takes no loss from a partial sale, with empty rows after it: $hasEmptyRows', async ({ hasEmptyRows }) => {
        await sellAfterLastValue(await buyUnpriced('2026-08-01'), [['2026-11-10', 1, 100]]);
        if (hasEmptyRows) await store(setup.portfolio, daysFrom('2026-10-20', TODAY), null);
        expect(await lossFigures()).toEqual([0, 0]);
      });

      it('takes no loss from selling all of one of two holdings', async () => {
        const other = await newAsset('OTHER');
        await trade(T.BUY, '2026-08-01', 1, 100, other);
        await sellAfterLastValue(await buyUnpriced('2026-08-01'), [['2026-11-10', 5, 60]]);
        expect(await lossFigures()).toEqual([expect.any(Number), 0]);
      });

      it.each([
        { name: 'at once', trades: [['2026-11-10', 5, 60]] },
        { name: 'in two parts', trades: [['2026-11-10', 2, 60], ['2026-11-20', 3, 60]] },
        { name: 'down to what rounding leaves', trades: [['2026-11-10', 4.999_999_99, 60]] },
      ] as { name: string; trades: [string, number, number][] }[])('counts the loss when all of it is sold $name', async ({ trades }) => {
        await sellAfterLastValue(await buyUnpriced('2026-08-01'), trades);
        // 400 sold for 240.
        expect(await lossFigures()).toEqual([-13.3333, 13.3333]);
      });

      it('reads the units after a split, and the sale of the last holding of two', async () => {
        const other = await newAsset('OTHER');
        await trade(T.BUY, '2026-08-01', 1, 0.01, other);
        const asset = await buyUnpriced('2026-08-01');
        await db.em().getConnection().execute("insert into financial_asset_stock_adjustment (financial_asset_key, name, adjustment_type, date, numerator, denominator, split_ratio, created_at, updated_at) values (?, 'Split', 'SPLIT', '2026-11-01', 2, 1, 2, now(), now())", [asset.financialAssetKey]);
        await trade(T.SELL, '2026-11-05', 1, 0.01, other);
        await sellAfterLastValue(asset, [['2026-11-10', 5, 30]]);
        const [, partly] = await lossFigures();
        await trade(T.SELL, '2026-11-20', 5, 30, asset);
        expect([partly, (await lossFigures())[1]]).toEqual([0, expect.closeTo(13.3333, 2)]);
      });
    });

    it.each([{ hasToday: true }, { hasToday: false }])('keeps the weight of a large portfolio on a day its row is missing, with a row today: $hasToday', async ({ hasToday }) => {
      await buyUnpriced('2026-08-01');
      await store(setup.portfolio, daysFrom('2026-08-01', TODAY), 100);
      await db.em().getConnection().execute('update portfolio_snapshot set total_value = 80, appuser_currency_total_value = 80 where portfolio_key = ? and snapshot_date >= ?', [setup.portfolio.portfolioKey, '2026-10-10']);
      await db.em().getConnection().execute('update portfolio_snapshot set total_value = 10000, appuser_currency_total_value = 10000 where portfolio_key = ?', [steady.portfolioKey]);
      await db.em().getConnection().execute('delete from portfolio_snapshot where portfolio_key = ? and snapshot_date in (?, ?)', [steady.portfolioKey, '2026-10-10', hasToday ? '2026-10-10' : TODAY]);

      expect((await risk())[0]).toBeCloseTo(20 / 10_100 * 100, 4);
      const { normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, null, 'ALL', household.tenant.tenantKey);
      expect(normalizedDataPoints?.at(-1)?.date).toBe(TODAY);
      // The first day counts from the price paid: 800 and 400 put in for 10,100.
      const opening = 1 + (normalizedDataPoints?.[0]?.value ?? 0) / 100;
      expect(1 + (normalizedDataPoints?.at(-1)?.value ?? 0) / 100).toBeCloseTo(opening * (10_080 / 10_100), 6);
    });

    it('loads the trades of each portfolio once for a period and the all-time Sharpe ratio', async () => {
      // A year of flows, which the yield and with it the Sharpe ratio needs.
      await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
        assetSymbol: setup.asset.symbol, financialAsset: setup.asset, financialTransactionTypeId: T.BUY, portfolioId: steady.portfolioKey,
        quantity: 1, settlementCurrencyId: setup.usd.currencyKey, skipMaintenance: true, transactionDate: at('2025-06-01'), unitPrice: 90,
      }, setup.em);
      await db.em().getConnection().execute('update portfolio_snapshot set total_value = 810, appuser_currency_total_value = 810 where portfolio_key = ? and snapshot_date = ?', [steady.portfolioKey, '2026-08-20']);
      const load = vi.spyOn(portfolioHoldingsService, 'getInvestmentCashFlows');
      const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, at('2026-09-01'), household.tenant.tenantKey);
      expect(metrics).toMatchObject({ sharpeRatio: expect.any(Number), volatility: 0 });
      expect(load.mock.calls.filter(([, , portfolioKey]) => portfolioKey === steady.portfolioKey)).toHaveLength(1);
      load.mockRestore();
    });
  });

  describe('returns over days on which only some holdings had a value', () => {
    let late: FinancialAsset;
    const priceOn = (asset: FinancialAsset, day: string, price: number) => addAssetPrice(setup.em, asset, day, price);
    const run = (sql: string, params: unknown[]) => db.em().getConnection().execute(sql, params);
    const rounded = (value: null | number | undefined) => (value == null ? null : Math.round(value * 1e4) / 1e4);

    /** 800 held from 1 August; on 10 November 500 more is bought of something first priced on the 12th, unless `never`. */
    const hold = async ({ never = false } = {}) => {
      await priceOn(setup.asset, '2026-08-01', 100);
      await trade(T.BUY, '2026-08-01', 10, 100);
      late = await newAsset('LATE');
      await trade(T.BUY, '2026-11-10', 5, 125, late);
      if (!never) await priceOn(late, '2026-11-12', 125);
    };
    const chart = async (period: '1M' | 'ALL' = 'ALL', portfolioId: null | number = setup.portfolio.portfolioKey) => {
      const { dataPoints, normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, portfolioId, period, household.tenant.tenantKey);
      return { line: new Map(normalizedDataPoints?.map(({ date, value }) => [date, rounded(value)])), values: new Map(dataPoints.map(({ date, value }) => [date, value])) };
    };
    const risk = async () => {
      const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey);
      return { drawdown: rounded(metrics.maxDrawdown), volatility: rounded(metrics.volatility) };
    };
    const report = async (fromDate: string, toDate?: string) => {
      const { data } = await getPortfolioPerformanceReport({ filters: { fromDate: `${fromDate}T00:00:00Z`, toDate: toDate && `${toDate}T00:00:00Z` }, tenant: household.tenant, user: setup.appuser } as Parameters<typeof getPortfolioPerformanceReport>[0]);
      return data.find(({ portfolioKey }) => portfolioKey === String(setup.portfolio.portfolioKey));
    };

    it('takes no loss from a purchase priced two days later, and no gain when its price comes', async () => {
      await hold();
      await rebuild();

      const { line, values } = await chart();
      expect([...new Set(line.values())]).toEqual([0]);
      expect(['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'].map((day) => [values.get(day), line.has(day)])).toEqual([[800, true], [800, false], [800, false], [1300, true]]);
      expect(await risk()).toEqual({ drawdown: 0, volatility: 0 });
      expect(await report('2026-10-01', '2026-12-01')).toMatchObject({ change: 0, missingSnapshotDates: ['2026-11-10', '2026-11-11'], moneyWeightedReturn: 0, timeWeightedReturn: 0 });
      const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, '3M', household.tenant.tenantKey, { includePeriodReturns: true });
      expect(summary).toMatchObject({ periodReturn: 0, periodReturns: { moneyWeighted: 0, timeWeighted: 0 } });
    });

    it('knows no return of a period that opens or closes on such a day', async () => {
      await hold();
      await rebuild();
      const unknown = { change: null, changePercent: null, moneyWeightedReturn: null, timeWeightedReturn: null };
      expect(await report('2026-11-10', '2026-12-01')).toMatchObject({ ...unknown, endValue: 1300, startValue: null });
      expect(await report('2026-10-01', '2026-11-11')).toMatchObject({ ...unknown, endValue: null, startValue: 800 });
    });

    it('counts a real change over those days on the next whole one', async () => {
      await hold();
      await priceOn(setup.asset, '2026-11-11', 75);
      await rebuild();

      const { line } = await chart();
      expect([line.get('2026-11-09'), line.get('2026-11-12'), line.get(TODAY)]).toEqual([0, -25, -25]);
      expect(await report('2026-10-01', '2026-12-01')).toMatchObject({ change: -200, timeWeightedReturn: -25 });
      // 200 lost of the 1,300 held once the purchase counts.
      expect(await risk()).toMatchObject({ drawdown: rounded(200 / 1300 * 100) });
    });

    it('has no line while something never priced is held, and one again once it is sold', async () => {
      await hold({ never: true });
      await rebuild();
      expect([...(await chart()).line.keys()].at(-1)).toBe('2026-11-09');
      expect((await chart()).values.get(TODAY)).toBe(800);
      expect((await chart('1M')).line.size).toBe(0);

      await trade(T.SELL, '2026-12-10', 5, 125, late);
      await rebuild();
      const { line } = await chart();
      expect([line.has('2026-12-09'), line.get('2026-12-10'), line.get(TODAY)]).toEqual([false, 0, 0]);
      // A period that opens while it was held starts on the first whole day.
      expect([...(await chart('1M')).line]).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', TODAY].map((day) => [day, 0]));
      expect(await risk()).toEqual({ drawdown: 0, volatility: 0 });
    });

    it('does not call a history ready that has no whole day', async () => {
      await priceOn(setup.asset, '2026-08-01', 100);
      await trade(T.BUY, '2026-08-01', 10, 100);
      await trade(T.BUY, '2026-08-01', 5, 125, await newAsset('LATE'));
      await rebuild();
      const { dataPoints, normalizedDataPoints } = await portfolioDashboardService.getPerformanceData(setup.appuser, setup.portfolio.portfolioKey, 'ALL', household.tenant.tenantKey);
      expect(normalizedDataPoints).toEqual([]);
      expect(dataPoints[0]).toMatchObject({ netContribution: 1300, value: 800 });
      const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, undefined, household.tenant.tenantKey);
      expect(metrics).toMatchObject({ maxDrawdown: null, readiness: { riskMetrics: { status: 'insufficient_history' } }, volatility: null });
    });

    it('reads rows from before the mark as whole', async () => {
      await hold();
      await rebuild();
      await run('update portfolio_snapshot set is_partly_priced = null where portfolio_key = ?', [setup.portfolio.portfolioKey]);
      const { line } = await chart();
      expect(line.get('2026-11-10')).toBe(-62.5);
      expect((await risk()).drawdown).toBe(62.5);
    });

    it('carries it beside another portfolio at its last whole value plus what was bought', async () => {
      const other = setup.em.create(Portfolio, { currencyKey: eur, name: 'Other', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
      await setup.em.flush();
      await hold();
      await rebuild();
      const share = await newAsset('SHARE');
      await priceOn(share, '2026-08-01', 100);
      await portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
        assetSymbol: share.symbol, financialAsset: share, financialTransactionTypeId: T.BUY, portfolioId: other.portfolioKey,
        quantity: 10, settlementCurrencyId: setup.usd.currencyKey, skipMaintenance: true, transactionDate: at('2026-08-01'), unitPrice: 100,
      }, setup.em);
      for (let day = at('2026-08-01'); day <= at(TODAY); day = new Date(day.getTime() + 86_400_000)) {
        // It falls from 800 to 600 while the first one holds the purchase with no price.
        await run('insert into portfolio_snapshot (portfolio_key, snapshot_date, currency_key, appuser_currency_key, total_value, appuser_currency_total_value, is_partly_priced, created_at, updated_at) values (?, ?, ?, ?, ?, ?, false, now(), now())',
          [other.portfolioKey, day, eur.currencyKey, eur.currencyKey, ...(day < at('2026-11-11') ? [800, 800] : [600, 600])]);
      }

      const { line } = await chart('ALL', null);
      const fall = rounded(-200 / 2100 * 100);
      expect(['2026-11-10', '2026-11-11', '2026-11-12', TODAY].map((day) => line.get(day))).toEqual([0, fall, fall, fall]);
      expect(await risk()).toMatchObject({ drawdown: rounded(200 / 2100 * 100) });
    });

    describe('of a large portfolio beside a small one that falls from 100 to 80 on 1 December', () => {
      const storeDays = async (portfolio: Portfolio, from: string, to: string, value: number, isPartlyPriced: boolean) => {
        await run(`insert into portfolio_snapshot (portfolio_key, snapshot_date, currency_key, appuser_currency_key, total_value, appuser_currency_total_value, is_partly_priced, created_at, updated_at)
          select ?, day::date, ?, ?, ?, ?, ?, now(), now() from generate_series(?::date, ?::date, interval '1 day') as day`, [portfolio.portfolioKey, eur.currencyKey, eur.currencyKey, value, value, isPartlyPriced, from, to]);
      };
      const riskFrom = async (day: string) => rounded((await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, at(day), household.tenant.tenantKey)).metrics.maxDrawdown);
      const PERIOD_START = '2026-11-20';
      let small: Portfolio;
      let unpriced: FinancialAsset;

      /** The line and the risk of the last month, and what they are over all time from its first day on. */
      const monthAndAllTime = async () => {
        const all = (await chart('ALL', null)).line;
        const worth = (day: string) => 1 + (all.get(day) ?? Number.NaN) / 100;
        const since = [...all.keys()].filter((day) => day >= PERIOD_START).map((day): [string, unknown] => [day, expect.closeTo((worth(day) / worth(PERIOD_START) - 1) * 100, 3)]);
        const { drawdown } = await risk();
        return {
          allTime: { drawdown: drawdown === null ? null : expect.closeTo(drawdown, 3) as unknown, line: since },
          month: { drawdown: await riskFrom(PERIOD_START), line: [...(await chart('1M', null)).line] },
        };
      };

      beforeEach(async () => {
        small = setup.em.create(Portfolio, { currencyKey: eur, name: 'Small', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
        await setup.em.flush();
        await storeDays(small, '2026-08-01', '2026-11-30', 100, false);
        await storeDays(small, '2026-12-01', TODAY, 80, false);
        // 12,500 dollars are 10,000 euros.
        await priceOn(setup.asset, '2026-08-01', 1250);
        await trade(T.BUY, '2026-08-01', 10, 1250);
        unpriced = await newAsset('NEVER');
      });

      it.each(['2026-10-01', '2026-11-01', '2026-11-11'])('keeps the weight of the large one, partly priced from %s', async (day) => {
        await trade(T.BUY, day, 1, 62.5, unpriced);
        await storeDays(setup.portfolio, '2026-08-01', new Date(at(day).getTime() - 86_400_000).toISOString().slice(0, 10), 10_000, false);
        await storeDays(setup.portfolio, day, TODAY, 10_000, true);

        const fall = rounded(20 / 10_150 * 100) ?? Number.NaN;
        expect((await chart('1M', null)).line.get(TODAY)).toBeCloseTo(-fall, 3);
        expect(await riskFrom('2026-11-01')).toBeCloseTo(fall, 3);
        // The large one's own period still opens on a day without a whole value.
        expect(await report('2026-11-20')).toMatchObject({ change: null, startValue: null, timeWeightedReturn: null });
      });

      it('counts what was sold before the period, and the change since the last whole value once it is whole again', async () => {
        await trade(T.BUY, '2026-10-01', 1, 62.5, unpriced);
        await trade(T.SELL, '2026-10-20', 9, 1250);
        await storeDays(setup.portfolio, '2026-08-01', '2026-09-30', 10_000, false);
        await storeDays(setup.portfolio, '2026-10-01', '2026-12-09', 1000, true);
        await storeDays(setup.portfolio, '2026-12-10', TODAY, 945, false);

        // 10,000 plus 50 less 9,000 is carried; 105 of the 10,050 is gone on 10 December.
        const fall = 1 - (1130 / 1150) * (1 - 105 / (80 + 10_050));
        const { allTime, month } = await monthAndAllTime();
        expect(month).toEqual(allTime);
        expect(month.line.length).toBeGreaterThan(1);
        expect((await chart('1M', null)).line.get(TODAY)).toBeCloseTo(-fall * 100, 3);
        expect(await riskFrom('2026-11-01')).toBeCloseTo(fall * 100, 3);
      });

      it('reads no value of another household', async () => {
        await storeDays(setup.portfolio, '2026-08-01', '2026-09-30', 10_000, false);
        const load = (tenantKey: number) => loadLastWholePoints([setup.portfolio.portfolioKey], at('2026-11-01'), 'EUR', tenantKey);
        expect((await load(household.tenant.tenantKey)).get(setup.portfolio.portfolioKey)).toEqual({ day: '2026-09-30', value: 10_000 });
        expect((await load(household.tenant.tenantKey + 1)).size).toBe(0);
      });

      it('leaves out one that sold everything before the period', async () => {
        await trade(T.BUY, '2026-10-01', 1, 62.5, unpriced);
        await trade(T.SELL, '2026-10-20', 10, 1000);
        await trade(T.SELL, '2026-10-20', 1, 62.5, unpriced);
        await storeDays(setup.portfolio, '2026-08-01', '2026-09-30', 10_000, false);
        await storeDays(setup.portfolio, '2026-10-01', '2026-10-19', 10_000, true);
        expect((await chart('1M', null)).line.get(TODAY)).toBe(-20);
        expect(await riskFrom('2026-11-01')).toBe(20);
      });

      // Older histories have no rows of 0 after a sale.
      it('takes no loss from one that was sold before the period and whose rows stop there', async () => {
        await trade(T.SELL, '2026-10-10', 10, 1125);
        await storeDays(setup.portfolio, '2026-08-01', '2026-10-09', 10_000, false);
        expect((await chart('1M', null)).line.get(TODAY)).toBe(-20);
        expect(await riskFrom('2026-11-01')).toBe(20);
      });

      it('measures a sale above the last value against what it was carried at, as over all time', async () => {
        await trade(T.BUY, '2026-10-01', 1, 62.5, unpriced);
        await trade(T.SELL, '2026-10-20', 9, 1375);
        await storeDays(setup.portfolio, '2026-08-01', '2026-09-30', 10_000, false);
        await storeDays(setup.portfolio, '2026-10-01', '2026-12-09', 1100, true);
        await storeDays(setup.portfolio, '2026-12-10', TODAY, 1150, false);
        const { allTime, month } = await monthAndAllTime();
        expect(month).toEqual(allTime);
        expect(month.line.length).toBeGreaterThan(1);
        // 1,000 gained on 10,050, not on the 150 the sale left of the last value.
        expect((await chart('1M', null)).line.get(TODAY)).toBeLessThan(12);
      });

      it('reads the risk of one with no row in the period, and of no other household', async () => {
        await storeDays(setup.portfolio, '2026-08-01', '2026-10-31', 10_000, false);
        const other = await seedHousehold(db.em());
        const owner = await setup.em.findOneOrFail(Appuser, { appuserKey: other.appuser.appuserKey }, { filters: false });
        const theirs = setup.em.create(Portfolio, { currencyKey: eur, name: 'Theirs', portfolioOwnerAppuserKey: owner, tenantKey: other.tenant }, { partial: true });
        await setup.em.flush();
        await storeDays(theirs, '2026-08-01', '2026-10-31', 50_000, false);
        expect(await riskFrom('2026-11-01')).toBeCloseTo(20 / 10_100 * 100, 3);
        // As the worker reads it, by owner.
        const { metrics } = await portfolioMetricsService.getPortfoliosMetrics(setup.appuser, at('2026-11-01'));
        expect(metrics.maxDrawdown).toBeCloseTo(20 / 10_100 * 100, 3);
      });

      // What the large one is worth or carried at after a trade on 1 October, the day after its last whole value.
      const trades = [
        { after: 10_050, kind: 'a buy', make: () => trade(T.BUY, '2026-10-01', 1, 62.5, unpriced) },
        { after: 5000, kind: 'a part sale', make: () => trade(T.SELL, '2026-10-01', 5, 1250) },
        { after: 0, kind: 'a full sale', make: () => trade(T.SELL, '2026-10-01', 10, 1250) },
        { after: 10_000, kind: 'a dividend', make: () => trade(T.DIVIDEND, '2026-10-01', 1, 625) },
        { after: 10_000, kind: 'a buy with no rate', make: async () => settleInUnconvertible(await trade(T.BUY, '2026-10-01', 1, 62.5, unpriced)) },
      ];
      const tradeAndStore = async ({ after, kind, make, state }: { after: number; kind: string; make: () => Promise<unknown>; state: string }) => {
        await make();
        const returns = state.endsWith('10 December');
        await storeDays(setup.portfolio, '2026-08-01', '2026-09-30', 10_000, false);
        if (state === 'whole') await storeDays(setup.portfolio, '2026-10-01', TODAY, after, false);
        // Once it holds nothing there is nothing left to price.
        if (after === 0) return;
        if (state.startsWith('partly priced')) await storeDays(setup.portfolio, '2026-10-01', returns ? '2026-12-09' : TODAY, after, true);
        if (returns) await storeDays(setup.portfolio, '2026-12-10', TODAY, after - 500, false);
        if (state !== 'sold out') return;
        await trade(T.SELL, '2026-10-20', kind === 'a part sale' ? 5 : 10, 1250);
        if (kind.startsWith('a buy')) await trade(T.SELL, '2026-10-20', 1, 62.5, unpriced);
      };
      const combine = (...states: string[]) => states.flatMap((state) => trades.map((entry) => ({ ...entry, state })));
      // Over all time the line ends at a trade with no amount once the value after it is known.
      const endsOverAllTime = ({ kind, state }: { kind: string; state: string }) => kind === 'a buy with no rate' && (state === 'whole' || state === 'sold out');

      it.each(combine('whole', 'partly priced', 'without rows', 'sold out'))('carries the large one after $kind, $state on the first day', async (entry) => {
        await tradeAndStore(entry);
        const fall = 20 / ((entry.state === 'sold out' ? 0 : entry.after) + 100) * 100;
        expect((await chart('1M', null)).line.get(TODAY)).toBeCloseTo(-fall, 3);
        expect(await riskFrom(PERIOD_START)).toBeCloseTo(fall, 3);
      });

      it.each(combine('whole', 'partly priced', 'without rows', 'sold out', 'partly priced until 10 December', 'without rows until 10 December').filter((entry) => !endsOverAllTime(entry)))('agrees with all time after $kind, $state on the first day', async (entry) => {
        await tradeAndStore(entry);
        const { allTime, month } = await monthAndAllTime();
        expect(month).toEqual(allTime);
        expect(month.line.length).toBeGreaterThan(1);
      });
    });

    it('keeps its weight in a period in which it has no whole day', async () => {
      const other = setup.em.create(Portfolio, { currencyKey: eur, name: 'Other', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
      await setup.em.flush();
      await hold();
      await rebuild();
      await run("update portfolio_snapshot set is_partly_priced = true where portfolio_key = ? and snapshot_date > '2026-11-20'", [setup.portfolio.portfolioKey]);
      for (let day = at('2026-11-01'); day <= at(TODAY); day = new Date(day.getTime() + 86_400_000)) {
        await run('insert into portfolio_snapshot (portfolio_key, snapshot_date, currency_key, appuser_currency_key, total_value, appuser_currency_total_value, is_partly_priced, created_at, updated_at) values (?, ?, ?, ?, ?, ?, false, now(), now())',
          [other.portfolioKey, day, eur.currencyKey, eur.currencyKey, ...(day < at('2026-12-01') ? [100, 100] : [80, 80])]);
      }
      expect((await chart('1M', null)).line.get(TODAY)).toBe(rounded(-20 / 1400 * 100));
    });
  });

  describe('the mark of a day on which only some holdings had a value', () => {
    const marks = async (...days: string[]) => {
      const found = await rows();
      return days.map((day) => found.get(day)?.isPartlyPriced ?? null);
    };
    const priced = async (day = '2026-06-01') => {
      await addAssetPrice(setup.em, setup.asset, day, 100);
      await trade(T.BUY, day, 10, 100);
    };

    it('is written at night and by a rebuild alike, and leaves with the missing price or the holding', async () => {
      await priced();
      const late = await newAsset('LATE', eur);
      await trade(T.BUY, '2026-07-01', 5, 100, late);
      const never = await newAsset('NEVER', eur);
      await trade(T.BUY, '2026-09-01', 1, 100, never);
      await trade(T.SELL, '2026-10-01', 1, 100, never);
      await addAssetPrice(setup.em, late, '2026-08-01', 100);

      const days = ['2026-06-30', '2026-07-01', '2026-07-31', '2026-08-01', '2026-09-01', '2026-09-30', '2026-10-01'];
      const expected = [false, true, true, false, true, true, false];
      await rebuild();
      expect(await marks(...days)).toEqual(expected);
      expect(figures((await rows()).get('2026-07-31'))).toEqual([800, 1300, 800, 1300]);
      await db.em().getConnection().execute('update portfolio_snapshot set is_partly_priced = null');
      // The nightly job knows no trade made after its day; the sale of the never-priced one is left out here.
      for (const day of days.filter((day) => day !== '2026-09-01' && day !== '2026-09-30')) await nightlyOn(day);
      expect(await marks('2026-07-31', '2026-10-01')).toEqual([true, false]);
    });

    it('goes away when the price arrives and the day is written again', async () => {
      await priced();
      const late = await newAsset('LATE', eur);
      await trade(T.BUY, '2026-06-01', 5, 100, late);
      await nightlyOn('2026-11-30');
      await nightlyOn(TODAY);
      expect(await marks('2026-11-30', TODAY)).toEqual([true, true]);

      await addAssetPrice(setup.em, late, '2026-11-01', 100);
      await nightlyOn(TODAY);
      expect(await marks('2026-11-30', TODAY)).toEqual([true, false]);
      await rebuild('2026-11-15');
      expect(await marks('2026-11-30', TODAY)).toEqual([false, false]);
      expect(figures((await rows()).get('2026-11-30'))?.[0]).toBe(1300);
    });

    it('is not caused by a price of zero, nor recorded on a day with no value at all', async () => {
      await priced();
      const worthless = await newAsset('GONE', eur);
      await addAssetPrice(setup.em, worthless, '2026-06-01', 0);
      await trade(T.BUY, '2026-06-01', 5, 100, worthless);
      await nightlyOn('2026-06-30');
      expect(await marks('2026-06-30')).toEqual([false]);

      await trade(T.BUY, '2026-07-01', 5, 100, await newAsset('UNL', eur));
      await trade(T.SELL, '2026-07-02', 10, 100);
      await trade(T.SELL, '2026-07-02', 5, 0.01, worthless);
      await nightlyOn('2026-07-01');
      expect(await marks('2026-07-01')).toEqual([true]);
      await db.em().getConnection().execute('update portfolio_snapshot set snapshot_date = ? where snapshot_date = ?', ['2026-07-02', '2026-07-01']);
      await nightlyOn('2026-07-02');
      expect(figures((await rows()).get('2026-07-02'))).toEqual([null, null, null, null]);
      expect(await marks('2026-07-02')).toEqual([null]);
    });

    it('is caused by a holding no rate converts into the owner\'s currency, not by one only the portfolio\'s currency lacks a rate for', async () => {
      const aoa = setup.em.create(Currency, { code: 'AOA', num: '973' }, { partial: true });
      await setup.em.flush();
      await priced();
      const foreign = await newAsset('KWZ', aoa);
      await addAssetPrice(setup.em, foreign, '2026-06-01', 100);
      await trade(T.BUY, '2026-06-01', 5, 100, foreign);
      await nightlyOn('2026-06-30');
      expect([figures((await rows()).get('2026-06-30'))?.[2], ...await marks('2026-06-30')]).toEqual([800, true]);

      await addExchangeRate(setup.em, aoa, eur, '2026-01-01', 0.01);
      await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { currencyKey: setup.usd });
      await nightlyOn('2026-07-31');
      expect([figures((await rows()).get('2026-07-31'))?.[0], figures((await rows()).get('2026-07-31'))?.[2], ...await marks('2026-07-31')]).toEqual([null, 805, false]);
    });

    it('marks the months that close on such a day, counting what had a value', async () => {
      await priced();
      const late = await newAsset('LATE', eur);
      await trade(T.BUY, '2026-09-10', 5, 100, late);
      await addAssetPrice(setup.em, late, '2026-10-20', 100);
      await rebuild();
      const points = await netWorthPoints();
      expect(['2026-08-31', '2026-09-30', '2026-10-31'].map((day) => points.get(day))).toEqual([800, { known: 800 }, 1300]);
      const { data } = await getNetWorthHistoryReport({ filters: { fromDate: '2026-08-01T00:00:00Z' }, tenant: household.tenant, user: setup.appuser } as Parameters<typeof getNetWorthHistoryReport>[0]);
      expect(data.slice(0, 3).map((row) => [row.breakdown.assets, row.netWorth, row.isComplete])).toEqual([[800, 800, true], [800, 800, false], [1300, 1300, true]]);

      // A row written before the mark was recorded stays as it was.
      await db.em().getConnection().execute('update portfolio_snapshot set is_partly_priced = null');
      DI.em.clear();
      expect((await netWorthPoints()).get('2026-09-30')).toBe(800);
    });
  });

  it('counts units whose cost no rate converts at their market value', async () => {
    await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
    await settleInUnconvertible(await trade(T.BUY, '2026-06-01', 10, 100));
    const only = await expectRebuiltToMatchNightly([{ day: '2026-06-01' }]);
    expect(only.get(TODAY)?.totalValue).toBe(800);

    const both = await expectRebuiltToMatchNightly([{ day: '2026-06-02', run: () => trade(T.BUY, '2026-06-02', 10, 100) }, { day: TODAY }]);
    expect(both.get(TODAY)?.totalValue).toBe(1600);
  });

  describe('agrees with the nightly row and the live holdings to the cent', () => {
    const inDollars = async () => {
      await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { currencyKey: setup.usd });
      await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
      await trade(T.BUY, '2026-06-01', 10, 100);
    };
    // Figures: value and cost in the portfolio's currency, then in the owner's.
    it.each<{ expected: number[]; name: string; run: () => Promise<unknown> }>([
      { expected: [30, 30, 30, 30], name: 'holdings each worth a fraction of a cent', run: async () => {
        for (const [symbol, price] of [['A', 10.004], ['B', 20.004]] as const) {
          const asset = await newAsset(symbol, eur);
          await addAssetPrice(setup.em, asset, '2026-06-01', price);
          await trade(T.BUY, '2026-06-01', 1, Math.floor(price), asset);
        }
      } },
      { expected: [800, 1300, 800, 1300], name: 'a holding with no price beside a priced one', run: async () => {
        await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
        await trade(T.BUY, '2026-06-01', 10, 100);
        await trade(T.BUY, '2026-06-01', 5, 100, await newAsset('UNL', eur));
      } },
      { expected: [1000, 1000, 900, 800], name: 'a rate that moved since the purchase', run: async () => {
        await inDollars();
        await addExchangeRate(setup.em, setup.usd, eur, '2026-07-01', 0.9);
        await addExchangeRate(setup.em, eur, setup.usd, '2026-07-01', 1.1);
      } },
      { expected: [500, 500, 500, 500], name: 'an oversold position beside a valid one', run: async () => {
        await addAssetPrice(setup.em, setup.asset, '2026-06-01', 100);
        await trade(T.BUY, '2026-06-01', 10, 100);
        await trade(T.BUY, '2026-06-01', 500, 1, await newAsset('EUR', eur, 'Cash'));
        const { transactionKey } = await trade(T.SELL, '2026-06-02', 5, 100);
        await db.em().getConnection().execute('update financial_transaction set quantity = -15 where transaction_key = ?', [transactionKey]);
        await trade(T.BUY, '2026-06-03', 5, 100);
      } },
    ])('$name', async ({ expected, run }) => {
      await run();
      const rebuilt = await expectRebuiltToMatchNightly([{ day: TODAY }, { day: '2026-07-15' }]);
      expect(figures(rebuilt.get(TODAY))).toEqual(expected);
      expect(await liveValue()).toBe(expected[2]);
    });
  });

  it('corrects the days before the edited one when certificates are held', async () => {
    await addAssetPrice(setup.em, setup.asset, '2024-01-15', 100);
    await trade(T.BUY, '2024-01-15', 10_000, 1, certificate);
    await trade(T.BUY, '2024-01-15', 1, 100);
    await rebuild();
    // As a rebuild wrote them before certificates counted.
    await db.em().getConnection().execute('update portfolio_snapshot set total_value = 80, appuser_currency_total_value = 80');

    await trade(T.BUY, '2026-12-10', 1, 100);
    await rebuild('2026-12-10');
    expect((await rows()).get('2024-01-15')?.totalValue).toBe(10_080);
    const { summary } = await portfolioDashboardService.getPortfolioDashboard(setup.appuser, setup.portfolio.portfolioKey, '6M', household.tenant.tenantKey, { includePeriodReturns: true });
    expect(summary.periodReturns?.timeWeighted).toBeGreaterThan(0);
    expect(summary.periodReturns?.timeWeighted).toBeLessThan(3);
  });
});
