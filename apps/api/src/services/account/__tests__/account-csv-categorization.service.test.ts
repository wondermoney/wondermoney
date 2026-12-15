import { describe, expect, it, vi } from 'vitest';

import service from '@service/account/account-csv-categorization.service';

type CategorizeEm = Parameters<typeof service.categorizeTransaction>[0];
type CategorizeTransaction = Parameters<typeof service.categorizeTransaction>[2];

interface Signal {
  categoryKey: { categoryKey: number };
  count?: number;
  updatedAt?: Date;
}

/**
 * An entity manager that answers per entity: the row's merchant by name, the person's mappings and
 * votes, and, of the categories asked for, those in `categories` (the ones the household may use).
 */
function mockEm({ categories = [], mappings = [], merchant = null, stats = [] }: { categories?: number[]; mappings?: Signal[]; merchant?: null | { name: string }; stats?: Signal[] }) {
  return {
    find: vi.fn((entity: { name?: string }, where: Record<string, unknown>) => {
      if (entity.name === 'AppuserMerchantCategory') return Promise.resolve(mappings);
      if (entity.name === 'TransactionCategoryStats') return Promise.resolve(stats);
      if (entity.name === 'Category') {
        const keys = (where as { categoryKey?: { $in?: number[] } }).categoryKey?.$in ?? [];
        return Promise.resolve(keys.filter((key) => categories.includes(key)).map((categoryKey) => ({ categoryKey })));
      }
      return Promise.resolve([]);
    }),
    findOne: vi.fn((entity: { name?: string }) => Promise.resolve(entity.name === 'TransactionMerchant' ? merchant : null)),
    flush: vi.fn().mockResolvedValue(undefined),
    persist: vi.fn().mockReturnThis(),
  };
}

const row = (text: string) => ({ descriptionDirty: text, tenantKey: { tenantKey: 3 } }) as unknown as CategorizeTransaction;

describe('account csv categorization service', () => {
  it('prefers merchant mapping over stats and uses deterministic source', async () => {
    const em = mockEm({ categories: [1, 2], mappings: [{ categoryKey: { categoryKey: 1 } }], merchant: { name: 'Shop' }, stats: [{ categoryKey: { categoryKey: 2 }, count: 5 }] });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Shop'))).resolves.toEqual({ assigned: true, reason: 'user_mapping' });
    expect(em.persist).toHaveBeenCalledWith(expect.objectContaining({ categoryKey: { categoryKey: 1 }, source: 'deterministic' }));
  });

  it('falls back to top stats count', async () => {
    const em = mockEm({ categories: [2, 9], merchant: { name: 'Cafe' }, stats: [{ categoryKey: { categoryKey: 2 }, count: 2 }, { categoryKey: { categoryKey: 9 }, count: 1 }] });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Cafe'))).resolves.toEqual({ assigned: true, reason: 'stats_top_count' });
  });

  it('scopes the stats fallback to the requesting user', async () => {
    const appuser = { appuserKey: 7 };
    const em = mockEm({ categories: [2], merchant: { name: 'Cafe' }, stats: [{ categoryKey: { categoryKey: 2 }, count: 2 }] });

    await service.categorizeTransaction(em as unknown as CategorizeEm, appuser, row('Cafe'));

    const statsCall = em.find.mock.calls.find((call) => call[0].name === 'TransactionCategoryStats');
    expect(statsCall?.[1]).toMatchObject({ appuserKey: appuser });
  });

  it('prefers a recent low-count stat over a stale high-count one', async () => {
    const recent = { categoryKey: { categoryKey: 2 }, count: 3, updatedAt: new Date() };
    const stale = { categoryKey: { categoryKey: 1 }, count: 10, updatedAt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) };
    const em = mockEm({ categories: [1, 2], merchant: { name: 'Cafe' }, stats: [stale, recent] });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Cafe'))).resolves.toEqual({ assigned: true, reason: 'stats_top_count' });
    expect(em.persist).toHaveBeenCalledWith(expect.objectContaining({ categoryKey: { categoryKey: 2 } }));
  });

  it('returns merchant_no_mapping when no merchant name can be resolved', async () => {
    const em = mockEm({});

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, {} as unknown as CategorizeTransaction)).resolves.toEqual({ assigned: false, reason: 'merchant_no_mapping' });
    expect(em.find).not.toHaveBeenCalled();
    expect(em.persist).not.toHaveBeenCalled();
  });

  it('returns merchant_no_mapping when the merchant cannot be found', async () => {
    const em = mockEm({});

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Unknown'))).resolves.toEqual({ assigned: false, reason: 'merchant_no_mapping' });
    expect(em.find).not.toHaveBeenCalled();
    expect(em.persist).not.toHaveBeenCalled();
  });

  it('returns category_invalid when the mappings and votes name no category the household may use', async () => {
    const em = mockEm({ mappings: [{ categoryKey: { categoryKey: 1 } }], merchant: { name: 'Gone' }, stats: [{ categoryKey: { categoryKey: 1 }, count: 3 }] });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Gone'))).resolves.toEqual({ assigned: false, reason: 'category_invalid' });
    expect(em.persist).not.toHaveBeenCalled();
  });

  it('returns merchant_no_mapping when there are no stats rows', async () => {
    const em = mockEm({ merchant: { name: 'NoStats' } });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('NoStats'))).resolves.toEqual({ assigned: false, reason: 'merchant_no_mapping' });
    expect(em.persist).not.toHaveBeenCalled();
  });

  it('returns stats_tie when top stats count is not unique', async () => {
    const em = mockEm({ categories: [1, 2], merchant: { name: 'Tie' }, stats: [{ categoryKey: { categoryKey: 1 }, count: 2 }, { categoryKey: { categoryKey: 2 }, count: 2 }] });

    await expect(service.categorizeTransaction(em as unknown as CategorizeEm, { appuserKey: 7 }, row('Tie'))).resolves.toEqual({ assigned: false, reason: 'stats_tie' });
    expect(em.persist).not.toHaveBeenCalled();
  });
});
