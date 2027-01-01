import { expect, it, vi } from 'vitest';

import { addAccount, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { handleAccountAutoSyncScheduleJob } from '@app/jobs/account-auto-sync.worker';
import { Appuser } from '@entity/Appuser';
import { BackgroundOperation } from '@entity/BackgroundOperation';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';

import scheduler from '../account-auto-sync-scheduler.service';

const db = useTestDatabase();

it('ignores historical bank connections of deleted owners and refreshes active households', async () => {
  const deleted = await seedHousehold(db.em());
  const active = await seedHousehold(db.em());
  const em = db.em();
  const connections = [];
  for (const household of [deleted, active]) {
    const connection = em.create(BankConnection, {
      accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      appuserKey: household.appuser,
      externalId: `session-${household.appuser.appuserKey}`,
      provider: 'enable_banking',
      status: BankConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    const account = await addAccount(em, household);
    account.bankConnectionKey = connection;
    connections.push(connection);
  }
  // Old account deletions left linked bank records behind after anonymizing their owner.
  const deletedOwner = await em.findOneOrFail(Appuser, { appuserKey: deleted.appuser.appuserKey });
  deletedOwner.deletedAt = new Date();
  deletedOwner.recordActive = false;
  deletedOwner.externalUserId = `deleted:${deletedOwner.appuserKey}`;
  await em.flush();
  const send = vi.fn().mockResolvedValue('healthy-job');

  const result = await scheduler.enqueueDueAccountSyncs({
    backgroundOperationService: { attachQueueJob: () => Promise.resolve(true), createQueuedOperation: () => Promise.resolve(undefined) },
    scheduleRunId: 'historical-deleted-owner',
    send,
  });

  expect(result).toMatchObject({ enqueued: 1, failed: 0, total: 1 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[1]).toMatchObject({ bankConnectionKey: String(connections[1]?.bankConnectionKey) });
});

it('saves why a connection could not be sent without the row the database refused', async () => {
  const household = await seedHousehold(db.em());
  const em = db.em();
  const connection = em.create(BankConnection, {
    accessValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    appuserKey: household.appuser,
    externalId: 'session-refused',
    provider: 'enable_banking',
    status: BankConnectionStatus.LINKED,
    tenantKey: household.tenant,
  }, { partial: true });
  (await addAccount(em, household)).bankConnectionKey = connection;
  await em.flush();
  await em.execute('alter table bank_sync_incident add constraint incident_refused_check check (false)');

  const job = pgBossJob({ correlationId: 'refused-scan' }, { id: '00000000-0000-4000-8000-000000000001', retryCount: 3, retryLimit: 3 });
  await expect(handleAccountAutoSyncScheduleJob(job as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { promoteStandbys: () => Promise.resolve() })).resolves.toBe(false);

  // What the admin route answers with.
  const { progress } = await db.em().findOneOrFail(BackgroundOperation, { correlationId: 'refused-scan' });
  expect(progress).toMatchObject({ failed: 1, failures: [{ error: expect.stringContaining('constraint incident_refused_check') }] });
  expect(JSON.stringify(progress)).not.toMatch(/Failing row|insert into|aaaa|@/u);
});
