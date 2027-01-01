import { sql } from '@mikro-orm/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { AppuserTenant } from '@entity/AppuserTenant';
import { CompanyReport } from '@entity/CompanyReport';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { Watchlist } from '@entity/Watchlist';

import { loadCompanyReport, partFetchedAt, queueTrackedReports, refreshPendingReports } from '../company-reports';
import { MarketDataProviderError } from '../errors';
import type { CompanyReports } from '../providers/types';
import { marketData } from '../registry';

const answer = (revenue: number) => ({
  provider: 'yahoo' as const,
  value: { currency: 'USD', earnings: [], financials: [{ netIncome: null, period: '2025', revenue }] },
});

describe('shared company reports', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  /** Freezes this process's clock, as a server whose clock differs from the database's. */
  const appClock = (now: Date | number) => vi.useFakeTimers({ now, toFake: ['Date'] });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('keeps the previous answer through an outage and updates both panels on the background retry', async () => {
    const reports = vi.spyOn(marketData(), 'reports').mockResolvedValueOnce(answer(10))
      .mockRejectedValueOnce(new MarketDataProviderError('yahoo', 'rate_limit', 'Busy', 429, 3600))
      .mockResolvedValueOnce(answer(20));
    await loadCompanyReport('ACME');
    const old = new Date(Date.now() - 13 * 3600_000);
    await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { fetchedAt: old });
    expect(await loadCompanyReport('ACME')).toMatchObject({ ...answer(10), fetchedAt: old });
    expect(await loadCompanyReport('ACME')).toMatchObject(answer(10));
    await refreshPendingReports();
    expect(reports).toHaveBeenCalledTimes(2);
    const saved = await db.em().findOneOrFail(CompanyReport, { symbol: 'ACME' });
    expect(saved.nextAttemptAt?.getTime()).toBeGreaterThan(Date.now() + 3500_000);
    await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { nextAttemptAt: new Date(0) });
    await refreshPendingReports();
    expect(await loadCompanyReport('ACME')).toMatchObject(answer(20));
    expect(reports).toHaveBeenCalledTimes(3);
  });

  it('shares a cold lookup even between callers without a shared process memo', async () => {
    const reports = vi.spyOn(marketData(), 'reports').mockResolvedValue(answer(7));
    const [first, second] = await Promise.all([loadCompanyReport('ACME'), loadCompanyReport('ACME')]);
    expect(first).toMatchObject(answer(7));
    expect(second).toEqual(first);
    expect(reports).toHaveBeenCalledTimes(1);
  });

  it('lets a retry replace an expired claim without the slow response overwriting it', async () => {
    const started = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<ReturnType<typeof answer>>();
    vi.spyOn(marketData(), 'reports').mockImplementationOnce(() => {
      started.resolve();
      return delayed.promise;
    }).mockResolvedValueOnce(answer(70));
    const first = loadCompanyReport('ACME');
    await started.promise;
    await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { nextAttemptAt: new Date(0) });
    await refreshPendingReports();
    delayed.resolve(answer(30));
    expect(await first).toMatchObject(answer(70));
    expect(await loadCompanyReport('ACME')).toMatchObject(answer(70));
  });

  it('keeps a good report through empty replies and stops retrying after three automatic attempts', async () => {
    const reports = vi.spyOn(marketData(), 'reports').mockResolvedValueOnce(answer(10))
      .mockResolvedValue({ provider: 'yahoo', value: { currency: null, earnings: [], financials: [] } });
    await loadCompanyReport('ACME');
    await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { fetchedAt: new Date(0) });
    expect(await loadCompanyReport('ACME')).toMatchObject(answer(10));
    for (let i = 0; i < 3; i++) {
      await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { nextAttemptAt: new Date(0) });
      await refreshPendingReports();
    }
    const row = await db.em().findOneOrFail(CompanyReport, { symbol: 'ACME' });
    expect(row.answer).toEqual(answer(10));
    expect(row.nextAttemptAt).toBeNull();
    reports.mockResolvedValue(answer(50));
    expect(await loadCompanyReport('ACME')).toMatchObject(answer(50));
  });

  const figures = { avgVolume: 5, beta: null, dividendYield: 0.0042, earningsPerShare: null, fiftyTwoWeekHigh: 9, fiftyTwoWeekLow: 7, marketCap: null, nextEarningsDate: null, peRatio: null };
  const nothing = { currency: null, earnings: [], financials: [] };

  describe('takes the parts a reply has and keeps the saved ones it lacks', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 11, n));
    const profile = { employees: 5, industry: null, sector: 'Technology', website: null };
    const quarters = (eps: number) => [{ date: null, eps, epsEstimated: null, periodEnd: '2026-09-30' }];
    /** Saves `first` as fetched on `day(1)` and renews it with the rest, each on its own day. */
    const renew = async (...replies: CompanyReports[]) => {
      const reports = vi.spyOn(marketData(), 'reports');
      for (const value of replies) reports.mockResolvedValueOnce({ provider: 'yahoo', value });
      let report = await loadCompanyReport('ACME');
      for (let n = 1; n < replies.length; n++) {
        await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { fetchedAt: day(n) });
        report = await loadCompanyReport('ACME');
      }
      expect(reports).toHaveBeenCalledTimes(replies.length);
      return report;
    };

    it('figures without statements', async () => {
      const report = await renew({ ...answer(10).value }, { ...nothing, figures });
      expect(report.value).toMatchObject({ currency: 'USD', figures, financials: answer(10).value.financials });
      expect(partFetchedAt(report, 'financials')).toBe(day(1).toISOString());
      expect(partFetchedAt(report, 'figures')).toBe(report.fetchedAt.toISOString());
    });

    it('statements without figures or profile, and the kept ones keep their first date', async () => {
      const report = await renew({ ...answer(10).value, figures, profile }, { ...answer(20).value, figures: null, profile: null }, answer(30).value);
      expect(report.value).toMatchObject({ figures, financials: answer(30).value.financials, profile });
      expect(partFetchedAt(report, 'figures')).toBe(day(1).toISOString());
      expect(partFetchedAt(report, 'profile')).toBe(day(1).toISOString());
      expect(partFetchedAt(report, 'financials')).toBe(report.fetchedAt.toISOString());
    });

    it('and dates a part by its own reply again once one brings it', async () => {
      const report = await renew({ ...answer(10).value, figures }, answer(20).value, { ...answer(30).value, figures: { ...figures, avgVolume: 6 } });
      expect(report.value).toEqual({ ...answer(30).value, figures: { ...figures, avgVolume: 6 } });
    });

    it.each([
      ['one statement beside the other in the same currency', 'USD', quarters(1)],
      ['but never under another currency', 'EUR', []],
    ])('%s', async (_name, currency, earnings) => {
      const report = await renew({ ...answer(10).value, earnings: quarters(1) }, { ...answer(20).value, currency });
      expect(report.value).toMatchObject({ currency, earnings, financials: answer(20).value.financials });
    });
  });

  it('keeps the key figures of a fund, which has no statements, through an empty reply', async () => {
    vi.spyOn(marketData(), 'reports').mockResolvedValueOnce({ provider: 'yahoo', value: { ...nothing, figures } })
      .mockResolvedValueOnce({ provider: 'yahoo', value: nothing });
    await loadCompanyReport('FUND');
    await db.em().nativeUpdate(CompanyReport, { symbol: 'FUND' }, { fetchedAt: new Date(0) });
    expect((await loadCompanyReport('FUND')).value.figures).toEqual(figures);
  });

  it('recovers a failed first lookup without waiting for another visitor', async () => {
    vi.spyOn(marketData(), 'reports').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answer(30));
    await expect(loadCompanyReport('ACME')).rejects.toThrow('offline');
    await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { nextAttemptAt: new Date(0) });
    await refreshPendingReports();
    expect((await db.em().findOneOrFail(CompanyReport, { symbol: 'ACME' })).answer).toEqual(answer(30));
  });

  // Only a server has a clock of its own, in microseconds. PGlite reads this process's, faked or not.
  describe.runIf(process.env['TEST_POSTGRES_URL'])('when the app and the database read different clocks', () => {
    it.each([
      ['in the same millisecond', 0],
      ['by a database whose clock runs a second ahead', 1000],
    ])('refreshes a symbol queued %s', async (_when, behind) => {
      const em = db.em();
      const { appuser, tenant } = await seedHousehold(em);
      em.create(Watchlist, { appuserKey: appuser, symbol: 'WATCH', tenantKey: tenant }, { partial: true });
      await em.flush();
      const reports = vi.spyOn(marketData(), 'reports').mockResolvedValue(answer(1));
      await queueTrackedReports();
      const queued = await db.em().findOneOrFail(CompanyReport, { symbol: 'WATCH' });
      appClock(Number(queued.nextAttemptAt) - behind);
      await refreshPendingReports();
      expect(reports.mock.calls.flat()).toEqual(['WATCH']);
    });

    it('waits out a retry and then takes it, whatever the clock of the server that asks', async () => {
      const reports = vi.spyOn(marketData(), 'reports').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer(30));
      appClock(Date.now() - 3600_000);
      await expect(loadCompanyReport('ACME')).rejects.toThrow('offline');
      vi.useRealTimers();
      await refreshPendingReports();
      await expect(loadCompanyReport('ACME')).rejects.toThrow('retry pending');
      expect(reports).toHaveBeenCalledTimes(1);
      await db.em().nativeUpdate(CompanyReport, { symbol: 'ACME' }, { nextAttemptAt: sql<Date>`now()` });
      appClock(Date.now() - 3600_000);
      expect(await loadCompanyReport('ACME')).toMatchObject(answer(30));
    });
  });

  it('loads traded and watched symbols once, excluding deleted entries and unrelated lookups', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const other = await seedHousehold(em);
    const { asset, portfolio, usd } = await seedPortfolio(em, home);
    em.create(FinancialTransaction, {
      financialAssetKey: asset, financialTransactionTypeKey: { financialTransactionTypeKey: FINANCIAL_TRANSACTION_TYPES.BUY },
      internalTransactionId: 'purchase', portfolioKey: portfolio, quantity: 1, settlementAmount: 10,
      settlementCurrencyKey: usd, settlementUnitAmount: 10, tenantKey: home.tenant,
    }, { partial: true });
    for (const { appuser, tenant } of [home, other]) {
      em.create(Watchlist, { appuserKey: appuser, symbol: 'WATCH', tenantKey: tenant }, { partial: true });
    }
    em.create(Watchlist, { appuserKey: home.appuser, deletedAt: new Date(), symbol: 'GONE', tenantKey: home.tenant }, { partial: true });
    await em.flush();
    const reports = vi.spyOn(marketData(), 'reports').mockResolvedValue(answer(1));
    await loadCompanyReport('UNRELATED');
    await em.nativeUpdate(CompanyReport, { symbol: 'UNRELATED' }, { fetchedAt: new Date(0) });
    reports.mockClear();
    await queueTrackedReports();
    await refreshPendingReports();
    await queueTrackedReports();
    await refreshPendingReports();
    expect(reports.mock.calls.flat().sort()).toEqual(['AAPL', 'WATCH']);
    await em.nativeUpdate(AppuserTenant, { tenantKey: other.tenant }, { recordActive: false });
    em.create(Watchlist, { appuserKey: other.appuser, symbol: 'LEFT', tenantKey: other.tenant }, { partial: true });
    await em.flush();
    await em.nativeUpdate(CompanyReport, { symbol: 'WATCH' }, { fetchedAt: new Date(0) });
    reports.mockClear();
    await queueTrackedReports();
    await refreshPendingReports();
    expect(reports.mock.calls.flat()).toEqual(['WATCH']);
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
    await em.nativeUpdate(CompanyReport, { symbol: 'WATCH' }, { nextAttemptAt: new Date(0) });
    await refreshPendingReports();
    expect((await db.em().findOneOrFail(CompanyReport, { symbol: 'WATCH' })).failures).toBe(0);
  });
});
