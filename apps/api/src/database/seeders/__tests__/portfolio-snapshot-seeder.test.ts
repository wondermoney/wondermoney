import type { EntityManager } from '@mikro-orm/core';
import { subDays } from 'date-fns';
import { describe, expect, it, vi } from 'vitest';

import type { PortfolioSnapshot } from '@entity/PortfolioSnapshot';

import { PortfolioSnapshotSeeder } from '../PortfolioSnapshotSeeder';

describe('PortfolioSnapshotSeeder', () => {
  it('says on which days a holding with no price is left out of the value', async () => {
    const day = (ago: number) => subDays(new Date(), ago);
    const portfolio = { currencyKey: { code: 'EUR' }, portfolioKey: 1, portfolioOwnerAppuserKey: { currencyKey: { code: 'EUR' } } };
    const asset = (financialAssetKey: number, symbol: string) => ({ currencyKey: { code: 'EUR' }, financialAssetKey, symbol });
    const assets = [asset(1, 'PRICED'), asset(2, 'LATE')];
    const transactions = assets.map((financialAssetKey) => ({ financialAssetKey, financialTransactionTypeKey: { name: 'BUY' }, portfolioKey: portfolio, quantity: 1, settlementAmount: 10, transactionDate: day(3) }));
    const rows: PortfolioSnapshot[] = [];
    const em = { create: (_entity: unknown, row: PortfolioSnapshot) => rows.push(row), find: vi.fn().mockResolvedValue(transactions) };

    await new PortfolioSnapshotSeeder().run(em as unknown as EntityManager, {
      financialAssetPrices: { LATE: [{ date: day(1), price: 10 }], PRICED: [{ date: day(9), price: 10 }] },
      financialAssets: assets,
      portfolios: [portfolio],
    });

    const marks = rows.map((row) => [row.totalValue, row.isPartlyPriced]);
    expect(marks[0]).toEqual([10, true]);
    expect(marks.at(-1)).toEqual([20, false]);
  });
});
