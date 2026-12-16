import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mockEm } from '@app/__tests__/__helpers__/mock-em';

import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';

describe('MikroOrmTenantAggregationRepository', () => {
  const execute = vi.fn();
  const repository = new MikroOrmTenantAggregationRepository(Object.assign(mockEm(), { getConnection: () => ({ execute }) }));

  beforeEach(() => vi.clearAllMocks());

  it('requires the exact active, undeleted membership and active appuser', async () => {
    execute.mockResolvedValue({ present: 1 });
    await expect(repository.hasActiveMembership(7, 11)).resolves.toBe(true);
    const [sql, parameters] = execute.mock.calls[0] as [string, unknown[]];
    expect(parameters).toEqual([7, 11]);
    expect(sql).toContain('membership."record_active" = true and membership."deleted_at" is null');
    expect(sql).toContain('owner."record_active" = true and owner."deleted_at" is null');
  });

  it('normalizes raw timestamp strings and fails closed on invalid timestamps', async () => {
    execute.mockResolvedValueOnce([{ code: 'EUR', currencyKey: 1 }]).mockResolvedValueOnce([
      { transactionDate: '2026-07-01T12:00:00.000Z', transactionKey: 1 },
      { transactionDate: 'invalid', transactionKey: 2 },
    ]);
    const rows = await repository.loadTransactions(7, 11, { end: new Date('2026-08-01T00:00:00Z'), start: new Date('2026-07-01T00:00:00Z') }, 'Europe/Lisbon');
    expect(rows[0]?.transactionDate).toEqual(new Date('2026-07-01T12:00:00.000Z'));
    expect(rows[1]?.transactionDate).toBeNull();
  });
});
