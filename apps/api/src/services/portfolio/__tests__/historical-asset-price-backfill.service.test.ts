import { beforeEach, describe, expect, it, vi } from 'vitest';

const { em, eodhd, snapSvc } = vi.hoisted(() => ({
  em: { find: vi.fn(), getKysely: vi.fn() },
  eodhd: { getEndOfDayPrices: vi.fn() },
  snapSvc: { backfillSnapshotsForPortfolio: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('@app/database/di', () => ({ DI: { em } }));
vi.mock('@service/market-data/eodhd.service', () => ({ default: eodhd }));
vi.mock('../portfolio-snapshot.service', () => ({ default: snapSvc }));

import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';

import service from '../historical-asset-price-backfill.service';


beforeEach(() => { vi.stubEnv('EODHD_API_KEY', 'test'); em.getKysely.mockReturnValue(kyselyDouble().db); em.find.mockReset(); eodhd.getEndOfDayPrices.mockReset(); snapSvc.backfillSnapshotsForPortfolio.mockReset(); });

describe('historical asset price backfill service', () => {
  it('skips when coverage exists', async () => {
    em.find.mockResolvedValueOnce([{ date: new Date('2026-05-20T00:00:00Z') }, { date: new Date('2026-05-21T00:00:00Z') }, { date: new Date('2026-05-22T00:00:00Z') }]);
    const result = await service.backfillHistoricalAssetPrices({ items: [{ financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-20' }], portfolioId: 1 }, { now: new Date('2026-05-23T12:00:00Z') });
    expect(result.failed).toBe(0);
    expect(eodhd.getEndOfDayPrices).not.toHaveBeenCalled();
  });
  it('fetches inserts and snapshots', async () => {
    em.find.mockResolvedValueOnce([]); eodhd.getEndOfDayPrices.mockResolvedValueOnce([{ close: 100, date: '2026-05-20' }]);
    await service.backfillHistoricalAssetPrices({ items: [{ financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-20' }], portfolioId: 1 }, { now: new Date('2026-05-22T12:00:00Z') });
    expect(eodhd.getEndOfDayPrices).toHaveBeenCalledWith('AAPL', { from: '2026-05-20', to: '2026-05-21' });
    expect(snapSvc.backfillSnapshotsForPortfolio).toHaveBeenCalledWith(1, expect.any(Date));
  });
  it('chooses the earliest valid date across item fields and snapshots once', async () => {
    em.find.mockResolvedValue([]);
    eodhd.getEndOfDayPrices.mockResolvedValue([{ close: 100, date: '2026-05-19' }]);

    await service.backfillHistoricalAssetPrices({
      items: [
        { earliestTransactionDate: '2026-05-20', financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-19' },
        { earliestTransactionDate: '2026-05-21', financialAssetId: 8, symbol: 'MSFT', transactionDate: '2026-05-22' },
      ],
      portfolioId: 1,
    }, { now: new Date('2026-05-23T12:00:00Z') });

    expect(eodhd.getEndOfDayPrices).toHaveBeenNthCalledWith(1, 'AAPL', { from: '2026-05-19', to: '2026-05-22' });
    expect(eodhd.getEndOfDayPrices).toHaveBeenNthCalledWith(2, 'MSFT', { from: '2026-05-21', to: '2026-05-22' });
    expect(snapSvc.backfillSnapshotsForPortfolio).toHaveBeenCalledTimes(1);
    expect(snapSvc.backfillSnapshotsForPortfolio).toHaveBeenCalledWith(1, new Date('2026-05-19T00:00:00.000Z'));
  });
  it('skips today and future dates without calling eodhd', async () => {
    const result = await service.backfillHistoricalAssetPrices({ items: [{ financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-21' }], portfolioId: 1 }, { now: new Date('2026-05-21T12:00:00Z') });
    expect(result.skipped).toBe(1);
    expect(eodhd.getEndOfDayPrices).not.toHaveBeenCalled();
  });
  it('reports per-item failures, and still rebuilds the history when no download worked', async () => {
    em.find.mockRejectedValueOnce(new Error('db down'));
    const result = await service.backfillHistoricalAssetPrices({ items: [{ financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-20' }], portfolioId: 1 }, { now: new Date('2026-05-22T12:00:00Z') });
    expect(result.failed).toBe(1);
    expect(snapSvc.backfillSnapshotsForPortfolio).toHaveBeenCalledWith(1, new Date('2026-05-20T00:00:00.000Z'));
  });
  it('rebuilds from the earliest trade, not from the earliest asset with a price', async () => {
    em.find.mockResolvedValue([]);
    eodhd.getEndOfDayPrices.mockImplementation(async (symbol: string) => (symbol === 'AAPL' ? [{ close: 100, date: '2026-06-01' }] : []));
    await service.backfillHistoricalAssetPrices({
      items: [
        { earliestTransactionDate: '2026-01-15', financialAssetId: 9, symbol: 'CA-SERIE-F' },
        { earliestTransactionDate: '2026-06-01', financialAssetId: 7, symbol: 'AAPL' },
      ],
      portfolioId: 1,
    }, { now: new Date('2026-06-05T12:00:00Z') });
    expect(snapSvc.backfillSnapshotsForPortfolio).toHaveBeenCalledExactlyOnceWith(1, new Date('2026-01-15T00:00:00.000Z'));
  });
  it('inserts fetched prices with the provider that supplied them, ignoring a day already stored', async () => {
    const database = kyselyDouble();
    em.getKysely.mockReturnValueOnce(database.db);
    em.find.mockResolvedValueOnce([]);
    eodhd.getEndOfDayPrices.mockResolvedValueOnce([{ close: 100, date: '2026-05-20' }]);

    await service.backfillHistoricalAssetPrices({ items: [{ financialAssetId: 7, symbol: 'AAPL', transactionDate: '2026-05-20' }], portfolioId: 1 }, { now: new Date('2026-05-22T12:00:00Z') });

    expect(database.queries).toHaveLength(1);
    expect(database.queries[0]?.sql).toBe('insert into "financial_asset_price" ("date", "financial_asset_key", "price", "source", "volume") values ($1, $2, $3, $4, $5) on conflict ("financial_asset_key", "date") do nothing');
    expect(database.queries[0]?.parameters).toEqual([new Date('2026-05-20T00:00:00.000Z'), 7, 100, 'eodhd', 0]);
  });
});
