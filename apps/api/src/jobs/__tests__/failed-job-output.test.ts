import { NotNullConstraintViolationException } from '@mikro-orm/core';
import * as Sentry from '@sentry/node';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { instrumentedBatch } from '@app/jobs/job-instrumentation';
import { buildPgBossConfig } from '@app/jobs/pgboss.config';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

interface StoredJob { output: null | Record<string, unknown>; retry_count: number; state: string }

const ROW = /Corner Shop|4273|Failing row/u;
const DEADLINE = { interval: 100, timeout: 20_000 };

/*
 * What pg-boss stores of a job that failed, read from its own table: a real pg-boss on a real server,
 * with the handler wrapped as the worker wraps each of its handlers.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('what a failed job keeps', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  let boss: PgBoss;

  beforeAll(async () => {
    const url = new URL(process.env['TEST_POSTGRES_URL'] ?? '');
    url.pathname = `/${encodeURIComponent(String(db.orm.config.get('dbName')))}`;
    boss = new PgBoss({ ...buildPgBossConfig({ DATABASE_URL: url.toString(), NODE_ENV: 'test' }), migrate: true });
    await boss.start();
  });
  afterAll(async () => { await boss.stop({ graceful: false }); });
  beforeEach(() => { vi.clearAllMocks(); });

  /** A write the database refuses, as the ORM throws it: its message and `detail` quote the row. */
  async function refusedWrite() {
    await db.em().execute('create table if not exists refused (note text, amount numeric not null)');
    await db.em().execute('insert into refused (note, amount) values (?, null)', ['Corner Shop 4273.91']);
  }

  async function jobIn(queue: string) {
    const rows = await db.em().execute<StoredJob[]>('select state, retry_count, output from pgboss.job where name = ?', [queue]);
    return rows[0];
  }

  /** Sends one job to a queue with one retry and a dead-letter queue, and works it with `run`. */
  async function work(queue: string, run: () => Promise<unknown>, options?: Parameters<typeof instrumentedBatch>[2]) {
    await boss.createQueue(`${queue}.dlq`);
    await boss.createQueue(queue, { deadLetter: `${queue}.dlq`, retryDelay: 1, retryLimit: 1 });
    await boss.send(queue, {});
    await boss.work(queue, { pollingIntervalSeconds: 0.5 }, instrumentedBatch(queue, run, options));
  }

  it('is the reason and the place of a refused write, at each attempt and in the dead-letter queue', async () => {
    const thrown: unknown[] = [];
    await work('refused', () => refusedWrite().catch((error: unknown) => { thrown.push(error); throw error; }));

    // Written at the first attempt already.
    await expect.poll(async () => (await jobIn('refused'))?.output, DEADLINE).toBeTruthy();
    const waiting = await jobIn('refused');
    await expect.poll(async () => (await jobIn('refused'))?.state, DEADLINE).toBe('failed');
    const failed = await jobIn('refused');
    const deadLettered = await jobIn('refused.dlq');

    for (const job of [waiting, failed, deadLettered]) {
      expect(job?.output).toMatchObject({ code: '23502', name: 'ScrubbedDatabaseError', reason: 'NotNullConstraintViolationException, code 23502, table refused, column amount' });
      expect(job?.output?.['stack']).toContain('failed-job-output.test.ts');
      expect(JSON.stringify(job?.output)).not.toMatch(ROW);
    }
    // One retry, as configured, and the handler's own code still meets the error as the ORM throws it.
    expect(failed?.retry_count).toBe(1);
    expect(thrown).toHaveLength(2);
    for (const error of thrown) {
      expect(error).toBeInstanceOf(NotNullConstraintViolationException);
      expect(String(error)).toMatch(ROW);
    }
  }, 60_000);

  it('is the result of the attempt that worked, after a refused one', async () => {
    const run = vi.fn<() => Promise<void>>().mockImplementationOnce(refusedWrite).mockResolvedValue(undefined);
    await work('recovered', run);

    await expect.poll(async () => (await jobIn('recovered'))?.state, DEADLINE).toBe('completed');
    expect(await jobIn('recovered')).toMatchObject({ output: { ok: true }, retry_count: 1 });
    expect(await jobIn('recovered.dlq')).toBeUndefined();
  }, 60_000);

  it('is any other error as it was thrown, and its class still decides what is reported', async () => {
    class ProviderBusyError extends Error { readonly retryAfter = 30; }
    await work('busy', () => Promise.reject(new ProviderBusyError('The provider is busy')), { expectedRetry: (error) => error instanceof ProviderBusyError });

    await expect.poll(async () => (await jobIn('busy'))?.state, DEADLINE).toBe('failed');
    expect(await jobIn('busy')).toMatchObject({ output: { message: 'The provider is busy', retryAfter: 30 }, retry_count: 1 });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  }, 60_000);
});
