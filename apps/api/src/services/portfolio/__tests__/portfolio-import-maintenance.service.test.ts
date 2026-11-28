import { beforeEach, describe, expect, it, vi } from 'vitest';

const historicalBackfillClient = vi.hoisted(() => ({ trigger: vi.fn() }));
const portfolioSnapshotService = vi.hoisted(() => ({ backfillSnapshotsForPortfolio: vi.fn() }));

vi.mock('../historical-asset-price-backfill-client', () => ({
  default: historicalBackfillClient,
}));

vi.mock('../portfolio-snapshot.service', () => ({
  default: portfolioSnapshotService,
}));

import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';

import service from '../portfolio-import-maintenance.service';

type MaintenanceEm = NonNullable<Parameters<typeof service.triggerPostImportMaintenance>[1]['em']>;

describe('portfolio import maintenance service', () => {
  const enqueue = { send: vi.fn(), sendAfter: vi.fn() };
  beforeEach(() => {
    vi.clearAllMocks();
    historicalBackfillClient.trigger.mockResolvedValue(undefined);
    portfolioSnapshotService.backfillSnapshotsForPortfolio.mockResolvedValue(undefined);
  });

  it('triggers historical backfill with earliest buy date for each portfolio asset', async () => {
    const rows = [
        { earliest_buy_date: new Date('2019-11-21T09:05:00.000Z'), financial_asset_key: 7, symbol: 'IWDA.AS' },
        { earliest_buy_date: '2024-01-01T00:00:00.000Z', financial_asset_key: 2, symbol: 'AAPL' },
      ];
    const em = { getKysely: () => kyselyDouble(() => rows).db };

    await service.triggerPostImportMaintenance({ earliestTransactionDate: new Date('2026-01-02T00:00:00.000Z'), portfolioId: 34 }, { em: em as unknown as MaintenanceEm, enqueue });

    expect(historicalBackfillClient.trigger).toHaveBeenCalledWith({
      items: [
        { earliestTransactionDate: '2019-11-21', financialAssetId: 7, symbol: 'IWDA.AS' },
        { earliestTransactionDate: '2024-01-01', financialAssetId: 2, symbol: 'AAPL' },
      ],
      portfolioId: 34,
    }, { enqueue, throwOnFailure: true });
    expect(portfolioSnapshotService.backfillSnapshotsForPortfolio).not.toHaveBeenCalled();
  });

  it('propagates historical backfill enqueue failures so imports can record maintenance errors', async () => {
    const rows = [{ earliest_buy_date: new Date('2019-11-21T09:05:00.000Z'), financial_asset_key: 7, symbol: 'IWDA.AS' }];
    const em = { getKysely: () => kyselyDouble(() => rows).db };
    historicalBackfillClient.trigger.mockRejectedValueOnce(new Error('pgboss unavailable'));

    await expect(service.triggerPostImportMaintenance({ portfolioId: 34 }, { em: em as unknown as MaintenanceEm, enqueue })).rejects.toThrow('pgboss unavailable');
  });

  it('rebuilds snapshots directly when imported rows do not add buy assets', async () => {
    const rows: unknown[] = [];
    const em = { getKysely: () => kyselyDouble(() => rows).db };
    const earliestTransactionDate = new Date('2026-01-02T00:00:00.000Z');

    await service.triggerPostImportMaintenance({ earliestTransactionDate, portfolioId: 35 }, { em: em as unknown as MaintenanceEm, enqueue });

    expect(historicalBackfillClient.trigger).not.toHaveBeenCalled();
    expect(portfolioSnapshotService.backfillSnapshotsForPortfolio).toHaveBeenCalledWith(35, earliestTransactionDate);
  });
});
