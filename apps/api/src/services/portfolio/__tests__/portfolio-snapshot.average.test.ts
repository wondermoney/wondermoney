import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { addAssetPrice, addExchangeRate, type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { DI } from '@app/database/di';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioSnapshotService from '../portfolio-snapshot.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/*
 * The daily snapshot replays trades itself (it needs a value for every day, not only today).
 * A sale must relieve cost under the portfolio's method there too, or the history would
 * disagree with the holdings and realized gains the same portfolio shows.
 */
describe('portfolio snapshot cost basis method', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    await addExchangeRate(DI.em, setup.usd, household.currency, '2026-07-17', 1);
  });

  const trade = (type: number, day: string, quantity: number, unitPrice: number) =>
    portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      assetSymbol: setup.asset.symbol,
      financialAsset: setup.asset,
      financialTransactionTypeId: type,
      portfolioId: setup.portfolio.portfolioKey,
      quantity,
      settlementCurrencyId: setup.usd.currencyKey,
      skipMaintenance: true,
      transactionDate: new Date(day),
      unitPrice,
    }, setup.em);

  const snapshotOn = async (day: string) => {
    const snapshots = await db.em().find(
      PortfolioSnapshot,
      { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey } },
      { filters: false, orderBy: { snapshotDate: 'ASC' } },
    );
    return snapshots.find((snapshot) => snapshot.snapshotDate.toISOString().slice(0, 10) === day);
  };

  const seedHistory = async () => {
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-07-17', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-07-18', 10, 200);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-07-19', 10, 250);
    for (const [day, price] of [['2026-07-17', 100], ['2026-07-18', 200], ['2026-07-19', 250]] as const) {
      await addAssetPrice(DI.em, setup.asset, day, price);
    }
  };

  it.each(['00:00', '12:00'])('uses shares bought later that day for a sale without a time (%s UTC)', async (time) => {
    const day = '2026-07-17';
    const portfolioKey = setup.portfolio.portfolioKey;
    const tenantKey = household.tenant.tenantKey;
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, `${day}T14:30:00Z`, 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, `${day}T${time}:00Z`, 6, 150);
    await addAssetPrice(DI.em, setup.asset, day, 150);

    const holdings = await portfolioHoldingsService.getPortfolioHoldings(setup.appuser, portfolioKey, tenantKey);
    expect(holdings).toMatchObject([{ quantity: 4, realizedGains: 300 }]);
    const report = await portfolioHoldingsService.getRealizedGainsReport(setup.appuser, { portfolioId: portfolioKey, tenantKey, timeZone: 'Europe/Madrid' });
    expect(report.disposals).toMatchObject([{ costBasis: 600, realizedGain: 300 }]);

    await portfolioSnapshotService.backfillSnapshotsForPortfolio(portfolioKey, new Date(day), new Date(day));
    await expect(snapshotOn(day)).resolves.toMatchObject({ costBasis: 400, totalValue: 600 });
    await expect(trade(FINANCIAL_TRANSACTION_TYPES.SELL, `${day}T${time}:00Z`, 5, 150)).rejects.toThrow('Sell quantity exceeds');
  });

  it.each([
    { bought: '23:00', saleDay: '2026-07-17', sold: '12:00', timeZone: 'Europe/Madrid' },
    { bought: '00:00', saleDay: '2026-07-16', sold: '01:00', timeZone: 'America/New_York' },
  ])('keeps the replay order when the viewer in $timeZone sees the purchase on a later day', async ({ bought, saleDay, sold, timeZone }) => {
    const day = '2026-07-17';
    const portfolioKey = setup.portfolio.portfolioKey;
    const tenantKey = household.tenant.tenantKey;
    await addExchangeRate(DI.em, setup.usd, household.currency, '2026-07-16', 1);
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, `${day}T${bought}:00Z`, 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, `${day}T${sold}:00Z`, 6, 150);
    await addAssetPrice(DI.em, setup.asset, day, 150);

    const holdings = await portfolioHoldingsService.getPortfolioHoldings(setup.appuser, portfolioKey, tenantKey, { timeZone });
    expect(holdings).toMatchObject([{ quantity: 4, realizedGains: 300 }]);
    const report = await portfolioHoldingsService.getRealizedGainsReport(setup.appuser, { portfolioId: portfolioKey, tenantKey, timeZone });
    expect(report.disposals).toMatchObject([{ costBasis: 600, date: `${saleDay}T00:00:00.000Z`, realizedGain: 300 }]);

    await portfolioSnapshotService.backfillSnapshotsForPortfolio(portfolioKey, new Date(day), new Date(day));
    await expect(snapshotOn(day)).resolves.toMatchObject({ costBasis: 400, totalValue: 600 });
  });

  it('refuses a timed sale before a timed purchase, even with an untimed sale on that day', async () => {
    await trade(FINANCIAL_TRANSACTION_TYPES.BUY, '2026-07-17T14:30:00Z', 10, 100);
    await trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-07-17T12:00:00Z', 6, 150);
    await expect(trade(FINANCIAL_TRANSACTION_TYPES.SELL, '2026-07-17T14:00:00Z', 2, 150)).rejects.toThrow('Sell quantity exceeds');
  });

  it('relieves the running average in the daily snapshots under AVERAGE', async () => {
    await DI.em.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { costBasisMethod: PortfolioCostBasisMethod.AVERAGE });
    await seedHistory();

    await portfolioSnapshotService.backfillSnapshotsForPortfolio(
      setup.portfolio.portfolioKey,
      new Date('2026-07-17T00:00:00Z'),
      new Date('2026-07-19T00:00:00Z'),
    );

    // 10 units left at the 150 average: 1,500, not FIFO's 2,000.
    await expect(snapshotOn('2026-07-19')).resolves.toMatchObject({ costBasis: 1500, totalValue: 2500 });
  });

  it('keeps FIFO cost basis in the daily snapshots for a FIFO portfolio', async () => {
    await seedHistory();

    await portfolioSnapshotService.backfillSnapshotsForPortfolio(
      setup.portfolio.portfolioKey,
      new Date('2026-07-17T00:00:00Z'),
      new Date('2026-07-19T00:00:00Z'),
    );

    // The oldest lot is gone; the newer 200 lot remains: 2,000.
    await expect(snapshotOn('2026-07-19')).resolves.toMatchObject({ costBasis: 2000, totalValue: 2500 });
  });
});
