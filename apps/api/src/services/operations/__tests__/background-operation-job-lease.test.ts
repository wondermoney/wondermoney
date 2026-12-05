import { describe, expect, it } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import service from '@service/operations/background-operation.service';
import type { JobLease } from '@service/operations/job-lease';

/*
 * pg-boss runs a job again under the same id when its handler outlives the job's expiry, while
 * that handler keeps running. These are the rules that keep the two deliveries from stranding the
 * operation between them: only the delivery that holds the operation moves it, and it hands the
 * operation back to `queued` only while the retry is still to come.
 *
 * The real server when TEST_POSTGRES_URL is set (concurrent sessions on a pool), else PGlite.
 */
const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

const JOB = 'job-1';
const sql = (query: string, params: unknown[] = []) => db.em().getConnection().execute(query, params);

async function claim(correlationId: string, queueAttempt: number): Promise<JobLease> {
  const result = await service.claimJobLease(correlationId, JOB, queueAttempt);
  if (!result.claimed) throw new Error('expected the delivery to claim the operation');
  return result.lease;
}

async function queuedOperation(correlationId: string) {
  const household = await seedHousehold(db.em());
  await service.createQueuedOperation({ correlationId, operationType: 'account.initial-sync', resourceId: `bank-connection:${correlationId}`, retryable: true, tenantKey: household.tenant.tenantKey });
  await service.attachQueueJob(correlationId, JOB);
}

async function stored(correlationId: string) {
  return db.em().findOneOrFail(BackgroundOperation, { correlationId });
}

const transition = (lease: JobLease, final: boolean) =>
  db.em().transactional((em) => service.applyBankSyncTransition(em, { errorCode: 'provider_unavailable', final, lease, result: 'failed', stage: 'account.initial-sync:failed' }));

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the claim to block');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('a pg-boss delivery holding a background operation', () => {
  it('leaves an operation held by an earlier delivery of the same job to that delivery', async () => {
    await queuedOperation('op-held');
    const first = await claim('op-held', 1);

    await expect(service.claimJobLease('op-held', JOB, 2)).resolves.toEqual({ claimed: false, heldByEarlierAttempt: true });

    expect(await stored('op-held')).toMatchObject({ attemptCount: first.token, queueAttempt: 2, queueJobId: JOB, status: BackgroundOperationStatus.RUNNING });
  });

  it('hands the operation to the retry when the retry has not run yet, and the retry then holds it alone', async () => {
    await queuedOperation('op-handoff');
    const first = await claim('op-handoff', 1);

    await expect(transition(first, false)).resolves.toBe('applied');
    expect(await stored('op-handoff')).toMatchObject({ retryable: true, status: BackgroundOperationStatus.QUEUED });

    const retry = await claim('op-handoff', 2);
    expect(retry.token).toBeGreaterThan(first.token);
    await expect(transition(first, true)).resolves.toBe('lost');
    await expect(service.releaseJobLease(first, { stage: 'late' })).resolves.toBe('lost');
    expect(await stored('op-handoff')).toMatchObject({ attemptCount: retry.token, queueAttempt: 2, status: BackgroundOperationStatus.RUNNING });
  });

  it('refuses to hand the operation back to the queue once the retry has been and gone, and lets the holder finish it', async () => {
    await queuedOperation('op-late');
    const first = await claim('op-late', 1);
    await service.claimJobLease('op-late', JOB, 2);

    await expect(transition(first, false)).resolves.toBe('no-retry-left');
    expect(await stored('op-late')).toMatchObject({ status: BackgroundOperationStatus.RUNNING });

    await expect(transition(first, true)).resolves.toBe('applied');
    const operation = await stored('op-late');
    expect(operation).toMatchObject({ errorCode: 'provider_unavailable', retryable: false, status: BackgroundOperationStatus.FAILED });
    expect(operation.finishedAt).toBeInstanceOf(Date);
  });

  it('finishes a released operation as a retryable failure, not queued, once the retry has been and gone', async () => {
    await queuedOperation('op-release-late');
    await queuedOperation('op-release');
    const late = await claim('op-release-late', 1);
    const onTime = await claim('op-release', 1);
    await service.claimJobLease('op-release-late', JOB, 2);

    await expect(service.releaseJobLease(late, { errorCode: 'internal', stage: 'persistence-failed' })).resolves.toBe('finished');
    await expect(service.releaseJobLease(onTime, { errorCode: 'internal', stage: 'persistence-failed' })).resolves.toBe('requeued');

    expect(await stored('op-release-late')).toMatchObject({ errorCode: 'internal', retryable: true, stage: 'persistence-failed', status: BackgroundOperationStatus.FAILED });
    expect(await stored('op-release')).toMatchObject({ errorCode: 'internal', retryable: true, status: BackgroundOperationStatus.QUEUED });
  });

  it('loses the operation once recovery has put it on another job', async () => {
    await queuedOperation('op-recovered');
    const first = await claim('op-recovered', 1);
    await sql(`UPDATE background_operation SET stage = 'recovery-token' WHERE correlation_id = ?`, ['op-recovered']);
    await expect(service.attachRecoveredQueueJob('op-recovered', JOB, 'recovered-job', 'recovery-token')).resolves.toBe(true);

    await expect(transition(first, true)).resolves.toBe('lost');
    await expect(service.releaseJobLease(first, {})).resolves.toBe('lost');
    expect(await stored('op-recovered')).toMatchObject({ queueJobId: 'recovered-job', stage: 'recovery:requeued', status: BackgroundOperationStatus.QUEUED });
  });

  it('moves only the operation it holds, never another household\'s', async () => {
    await queuedOperation('op-mine');
    await queuedOperation('op-theirs');
    const theirsBefore = await stored('op-theirs');
    const mine = await claim('op-mine', 1);
    await service.claimJobLease('op-mine', JOB, 2);

    await transition(mine, true);

    const theirs = await stored('op-theirs');
    expect(theirs).toMatchObject({ attemptCount: theirsBefore.attemptCount, queueAttempt: null, status: BackgroundOperationStatus.QUEUED });
    expect(theirs.updatedAt).toEqual(theirsBefore.updatedAt);
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('lets a retry that arrives during the hand-off claim the operation once the hand-off commits', async () => {
    await queuedOperation('op-race');
    const first = await claim('op-race', 1);

    // The first delivery is handing the operation back inside its incident transaction, not yet
    // committed, when pg-boss's retry of the same job asks for it.
    const handoff = db.em();
    await handoff.begin();
    await expect(service.applyBankSyncTransition(handoff, { final: false, lease: first, result: 'failed', stage: 'account.initial-sync:failed' })).resolves.toBe('applied');
    const retry = service.claimJobLease('op-race', JOB, 2);
    await waitFor(async () => {
      const [row] = await sql(`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
      return (row as { waiting: number }).waiting === 1;
    });
    await handoff.commit();

    await expect(retry).resolves.toMatchObject({ claimed: true, lease: { queueAttempt: 2 } });
    expect(await stored('op-race')).toMatchObject({ queueAttempt: 2, status: BackgroundOperationStatus.RUNNING });
  });
});
