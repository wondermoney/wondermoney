import type { Job } from 'pg-boss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { em, snapshots } = vi.hoisted(() => ({ em: { find: vi.fn() }, snapshots: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('@app/database/di', () => ({ DI: { em } }));
vi.mock('@service/portfolio/portfolio-snapshot.service', () => ({ default: snapshots }));
vi.mock('@service/operations/background-operation.service', () => ({ default: {} }));

import { BackgroundOperationStatus } from '@entity/BackgroundOperation';
import type backgroundOperationService from '@service/operations/background-operation.service';

import { handleHistoricalAssetPriceBackfillJob } from '../historical-asset-price-backfill.worker';

describe('historical asset price backfill worker', () => {
  beforeEach(() => { vi.stubEnv('EODHD_API_KEY', ''); vi.stubEnv('MARKET_DATA_PROVIDERS', undefined); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('rebuilds the history from the first trade, without asking for prices, when no provider is configured', async () => {
    const operations = { attachQueueJob: vi.fn(), claimJobStart: vi.fn().mockResolvedValue(true), createQueuedOperation: vi.fn(), finishJob: vi.fn().mockResolvedValue(true), heartbeatJob: vi.fn() };
    const job = { data: { correlationId: 'c1', items: [{ earliestTransactionDate: '2026-01-15', financialAssetId: 9, symbol: 'EUR' }], portfolioId: 4 }, id: 'j1' } as unknown as Job<{ portfolioId?: number }>;

    await expect(handleHistoricalAssetPriceBackfillJob(job, { backgroundOperationService: operations as unknown as typeof backgroundOperationService })).resolves.toBe(true);

    expect(snapshots.backfillSnapshotsForPortfolio).toHaveBeenCalledExactlyOnceWith(4, new Date('2026-01-15T00:00:00.000Z'));
    expect(em.find).not.toHaveBeenCalled();
    expect(operations.finishJob).toHaveBeenCalledWith('c1', 'j1', expect.objectContaining({ status: BackgroundOperationStatus.SUCCEEDED }));
  });
});
