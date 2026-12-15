import { expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { withTenantContext } from '@app/database/filters/tenant-filter';
import { Watchlist } from '@entity/Watchlist';

import { addToWatchlist } from '../watchlist';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
useRequestContextEm(db);

it('uppercases a new symbol and repeated adds keep its original entry', async () => {
  const { appuser, tenant } = await seedHousehold(db.em());
  for (const symbol of ['aapl', 'AAPL']) {
    const sendStatus = vi.fn();
    await addToWatchlist(Object.assign(mockReq({ params: { symbol } }), { user: appuser }), mockRes({ sendStatus }));
    expect(sendStatus).toHaveBeenCalledWith(204);
  }
  expect(await db.em().find(Watchlist, { appuserKey: appuser, tenantKey: tenant })).toMatchObject([{ symbol: 'AAPL' }]);
});

it.runIf(process.env['TEST_POSTGRES_URL'])('accepts concurrent adds of the same symbol from separate sessions', async () => {
  const { appuser, tenant } = await seedHousehold(db.em());
  const first = vi.fn();
  const second = vi.fn();

  const add = (symbol: string, sendStatus: ReturnType<typeof vi.fn>) => withTenantContext(
    db.em(),
    { appuserKey: appuser.appuserKey, tenantKey: tenant.tenantKey },
    () => addToWatchlist(Object.assign(mockReq({ params: { symbol } }), { user: appuser }), mockRes({ sendStatus })),
  );
  const inserted = Promise.withResolvers<void>();
  const firstAdd = db.em().transactional(async (em) => {
    em.create(Watchlist, { appuserKey: appuser, symbol: 'AAPL', tenantKey: tenant }, { partial: true });
    await em.flush();
    inserted.resolve();

    // The uncommitted add holds the unique index entry. Wait for the second
    // request to reach its insert before allowing the first one to commit.
    await vi.waitFor(async () => {
      const [waiting] = await em.getConnection().execute<{ blocked: boolean }[]>(
        `select exists (
          select from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and query ilike 'insert into %watchlist%'
        ) as blocked`,
      );
      expect(waiting?.blocked).toBe(true);
    });
  });
  await Promise.all([firstAdd, inserted.promise.then(() => add('aapl', first))]);
  await add('AAPL', second);

  expect(first).toHaveBeenCalledWith(204);
  expect(second).toHaveBeenCalledWith(204);
  expect(await db.em().find(Watchlist, { appuserKey: appuser, tenantKey: tenant })).toMatchObject([{ symbol: 'AAPL' }]);
});
