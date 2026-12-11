import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

import service from '../portfolio-history-status.service';

describe('portfolio history readiness', () => {
  const db = useTestDatabase();
  const weekdays = ['01', '02', '03', '04', '05', '08', '09', '10', '11', '12'].map((day) => `2024-01-${day}`);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2024-01-12'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  async function setup(priceDays: string[], from = '2024-01-01', to = '2024-01-12') {
    const em = db.em();
    const household = await seedHousehold(em);
    const { appuser, asset, portfolio, usd } = await seedPortfolio(em, household);
    const buy = await em.findOneOrFail(FinancialTransactionType, { financialTransactionTypeKey: FINANCIAL_TRANSACTION_TYPES.BUY });
    em.create(FinancialTransaction, {
      appuserKey: appuser,
      financialAssetKey: asset,
      financialTransactionTypeKey: buy,
      internalTransactionId: 'history-readiness-buy',
      portfolioKey: portfolio,
      quantity: 1,
      settlementAmount: 100,
      settlementCurrencyKey: usd,
      settlementUnitAmount: 100,
      tenantKey: household.tenant,
      transactionDate: new Date(from),
    }, { partial: true });
    const snapshots = [from, to].map((day) => em.create(PortfolioSnapshot, {
      currencyKey: household.currency,
      portfolioKey: portfolio,
      snapshotDate: new Date(day),
      totalValue: 100,
    }, { partial: true }));
    await em.flush();
    for (const day of priceDays) await addAssetPrice(em, asset, day, 100);
    return {
      addWeekdayPrice: (day: string) => addAssetPrice(em, asset, day, 100),
      readStatus: () => service.getPortfolioHistoryStatus(appuser, portfolio.portfolioKey, household.tenant.tenantKey),
      snapshots,
    };
  }

  it('only uses snapshots still available to the portfolio history', async () => {
    const { readStatus, snapshots } = await setup(weekdays);
    expect(await readStatus()).toMatchObject({ assetsReady: 1, status: 'ready' });

    await db.em().nativeUpdate(PortfolioSnapshot, { portfolioSnapshotKey: snapshots[1]!.portfolioSnapshotKey }, { deletedAt: new Date('2024-01-12') });
    expect(await readStatus()).toMatchObject({ assetsReady: 1, earliestSnapshotDate: new Date('2024-01-01'), latestSnapshotDate: new Date('2024-01-01'), status: 'partial' });

    await db.em().nativeUpdate(PortfolioSnapshot, { portfolioSnapshotKey: snapshots[0]!.portfolioSnapshotKey }, { deletedAt: new Date('2024-01-12') });
    expect(await readStatus()).toMatchObject({ earliestSnapshotDate: null, latestSnapshotDate: null, status: 'partial' });
  });

  it('does not use a weekend price to cover a missing trading day', async () => {
    const { addWeekdayPrice, readStatus } = await setup([...weekdays.filter((day) => day !== '2024-01-10'), '2024-01-07']);
    expect(await readStatus()).toMatchObject({ assetsPending: 1, assetsReady: 0, status: 'processing' });

    await addWeekdayPrice('2024-01-10');
    expect(await readStatus()).toMatchObject({ assetsPending: 0, assetsReady: 1, status: 'ready' });
  });

  it('counts the full UTC range of trading days when Lisbon enters daylight saving time', async () => {
    vi.stubEnv('TZ', 'Europe/Lisbon');
    vi.setSystemTime(new Date('2024-04-05'));
    const days = ['2024-03-25', '2024-03-26', '2024-03-27', '2024-03-28', '2024-03-29', '2024-04-01', '2024-04-02', '2024-04-04', '2024-04-05'];
    const { addWeekdayPrice, readStatus } = await setup(days, '2024-03-25', '2024-04-05');

    expect(await readStatus()).toMatchObject({ assetsPending: 1, assetsReady: 0, status: 'processing' });
    await addWeekdayPrice('2024-04-03');
    expect(await readStatus()).toMatchObject({ assetsPending: 0, assetsReady: 1, status: 'ready' });
  });
});
