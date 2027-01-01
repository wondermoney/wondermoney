import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
// A restore's last step but one, when its rows are all written and none is committed.
vi.mock('@service/transaction/transfer-audience.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@service/transaction/transfer-audience.service')>();
  return { ...actual, recordTransferMatchingAfterAudienceChange: vi.fn(actual.recordTransferMatchingAfterAudienceChange) };
});

import { addPartner, currencyFor, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { emptyHousehold, exportBytes, richHousehold, scopeOf } from '@app/__tests__/__helpers__/restore-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import type { Appuser } from '@entity/Appuser';
import { Budget } from '@entity/Budget';
import budgetRoutes from '@route/budget';
import { lockTenant } from '@service/household/household-membership.service';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';

import { restoreHousehold } from '../household-restore';
import { type ParsedExport, readRestoreArchive } from '../restore-reader';

const TEST_POSTGRES_URL = process.env['TEST_POSTGRES_URL'];

/*
 * A restore writes the household's budgets long before it commits, and another member may add one
 * meanwhile. Whichever is committed first was the household's only one, and goes on counting its goals.
 */
describe.runIf(TEST_POSTGRES_URL)('a budget added while a restore runs', () => {
  const db = useTestDatabase({ postgresUrl: TEST_POSTGRES_URL });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  const create = async (person: Appuser) => {
    const response = await http.as(person).post('/v1/budget').send({ houseHoldSize: 1 });
    return { key: (response.body as { budgetKey: number }).budgetKey, status: response.status };
  };
  const waiting = async (pattern: string) => {
    const [row] = await db.em().getConnection().execute<{ n: number }[]>(
      `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike ?`, [pattern],
    );
    return row?.n ?? 0;
  };

  let parsed: ParsedExport;
  beforeEach(async () => {
    vi.mocked(recordTransferMatchingAfterAudienceChange).mockClear();
    const { owner } = await richHousehold(db.em());
    parsed = await readRestoreArchive(await exportBytes(db.em(), scopeOf(owner)));
  });

  async function emptyForTwo() {
    const em = db.em();
    const target = await emptyHousehold(em);
    const partner = await addPartner(em, target as Household, { currency: await currencyFor(em, 'EUR') });
    const budgets = async () => (await db.em().find(Budget, { deletedAt: null, tenantKey: target.tenant }, { filters: false, orderBy: { budgetKey: 'asc' } })).map(({ budgetKey, countsGoals, name }) => ({ budgetKey, countsGoals, name }));
    return { budgets, partner, target };
  }

  /** A restore that has written everything and goes no further until `finish`. */
  async function restoreStoppedBeforeItsEnd(target: Awaited<ReturnType<typeof emptyForTwo>>['target']) {
    const written = Promise.withResolvers<void>();
    const canFinish = Promise.withResolvers<void>();
    const record = vi.mocked(recordTransferMatchingAfterAudienceChange);
    const actual = record.getMockImplementation()!;
    record.mockImplementationOnce(async (...args) => {
      written.resolve();
      await canFinish.promise;
      return actual(...args);
    });
    const done = restoreHousehold(db.em(), scopeOf(target), parsed, { dryRun: false });
    await Promise.race([written.promise, done]);
    return async () => {
      canFinish.resolve();
      await done;
    };
  }

  it('waits for a restore that is about to commit, and leaves the goals with the restored budget', async () => {
    const { budgets, partner, target } = await emptyForTwo();
    const held = Promise.withResolvers<void>();
    const canRelease = Promise.withResolvers<void>();
    const gate = db.em().transactional(async (em) => {
      await em.getConnection().execute('select pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.GOAL_COUNTING, target.tenant.tenantKey], 'all', em.getTransactionContext());
      held.resolve();
      await canRelease.promise;
    });
    await held.promise;
    // Postgres gives the lock in the order it was asked for: the restore first, then the new budget.
    const restored = restoreHousehold(db.em(), scopeOf(target), parsed, { dryRun: false });
    let added: ReturnType<typeof create>;
    try {
      await vi.waitFor(async () => { expect(await waiting('%pg_advisory_xact_lock%')).toBe(1); }, { timeout: 20_000 });
      added = create(partner);
      await vi.waitFor(async () => { expect(await waiting('%pg_advisory_xact_lock%')).toBe(2); }, { timeout: 20_000 });
    } finally {
      canRelease.resolve();
    }
    await Promise.all([gate, restored]);

    const { key, status } = await added;
    expect(status).toBe(201);
    expect(await budgets()).toEqual([
      expect.objectContaining({ countsGoals: true, name: parsed.rows.budgets[0]!.name }),
      expect.objectContaining({ budgetKey: key, countsGoals: false }),
    ]);
  });

  it('is added without waiting for a restore that is still writing, and keeps the goals, whatever the file says', async () => {
    const { budgets, partner, target } = await emptyForTwo();
    parsed.rows.budgets[0]!.countsGoals = true;
    const finish = await restoreStoppedBeforeItsEnd(target);

    const [first, second] = [await create(partner), await create(partner)];
    await finish();

    expect([first.status, second.status]).toEqual([201, 201]);
    const rows = await budgets();
    expect(rows).toHaveLength(3);
    expect(rows.filter((row) => row.countsGoals).map((row) => row.budgetKey)).toEqual([first.key]);
  });

  it('by the person restoring waits for the restore, without holding up the household meanwhile', async () => {
    const { budgets, target } = await emptyForTwo();
    const finish = await restoreStoppedBeforeItsEnd(target);

    const added = create(target.appuser);
    await vi.waitFor(async () => { expect(await waiting('%appuser%for update%')).toBe(1); }, { timeout: 20_000 });
    await db.em().transactional(async (em) => { await lockTenant(em, target.tenant.tenantKey); });
    await finish();

    const { key, status } = await added;
    expect(status).toBe(201);
    expect((await budgets()).map((row) => [row.budgetKey === key, row.countsGoals])).toEqual([[false, true], [true, false]]);
  });
});
