import { RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addMerchant, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { DI } from '@app/database/di';
import { handleExchangeRateRefreshJob } from '@app/jobs/exchange-rate-refresh.worker';
import { handleRuleApplyJob } from '@app/jobs/rule-apply.worker';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Transaction } from '@entity/Transaction';
import type exchangeRateRefreshService from '@service/market-data/exchange-rate-refresh.service';
import { runRuleRun, startRuleRun } from '@service/rules/rule-run.service';

/*
 * pg-boss gives a handler `expireInSeconds` to finish. Past that it fails the job and schedules
 * the retry under the same job id, without stopping the handler, which may still finish later.
 * Real database and background-operation service, and each delivery run the way the worker runs
 * it: `DI.em` is the global entity manager and every job has its own request context.
 */
describe('a job attempt that outlives its expiry', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  beforeEach(() => { DI.em = db.orm.em; });

  const inWorker = <T>(work: () => Promise<T>) => RequestContext.create(DI.em, work);
  const operationOf = (correlationId: string) => db.em().findOneOrFail(BackgroundOperation, { correlationId });

  /** A gate the test opens: `wait` resolves once `open` is called, `reached` once something waits on it. */
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    let arrive!: () => void;
    const reached = new Promise<void>((resolve) => { arrive = resolve; });
    return { open, reached, wait: async () => { arrive(); await opened; } };
  }

  describe('an exchange-rate refresh', () => {
    const RESULT = { failed: 0, inserted: 11, mode: 'daily', skipped: 0, totalRows: 11 };
    const delivery = (retryCount: number) => pgBossJob({ correlationId: 'exchange-rate.refresh:run-1' }, { id: 'job-1', retryCount, retryLimit: 2 });
    const refresh = (refreshExchangeRates: () => Promise<unknown>) => ({ refreshExchangeRates }) as unknown as typeof exchangeRateRefreshService;

    it('lets its retry take the refresh over, and keeps the late failure from handing it back to the queue', async () => {
      const stalled = gate();
      const first = inWorker(() => handleExchangeRateRefreshJob(delivery(0), { exchangeRateRefreshService: refresh(async () => { await stalled.wait(); throw new Error('ECB down'); }) }));
      await stalled.reached;

      // pg-boss has expired the first delivery (or its worker died) and runs the retry while the first still waits on the ECB.
      const retryRefresh = vi.fn(() => Promise.resolve(RESULT));
      await expect(inWorker(() => handleExchangeRateRefreshJob(delivery(1), { exchangeRateRefreshService: refresh(retryRefresh) }))).resolves.toBe(true);
      expect(retryRefresh).toHaveBeenCalledOnce();

      stalled.open();
      await expect(first).resolves.toBe(false);

      expect(await operationOf('exchange-rate.refresh:run-1')).toMatchObject({ queueAttempt: 2, status: BackgroundOperationStatus.SUCCEEDED });
    });

    it('still hands the operation to its retry when it fails before the retry runs', async () => {
      await expect(inWorker(() => handleExchangeRateRefreshJob(delivery(0), { exchangeRateRefreshService: refresh(() => Promise.reject(new Error('ECB down'))) }))).rejects.toThrow('ECB down');
      expect(await operationOf('exchange-rate.refresh:run-1')).toMatchObject({ status: BackgroundOperationStatus.QUEUED });

      await expect(inWorker(() => handleExchangeRateRefreshJob(delivery(1), { exchangeRateRefreshService: refresh(() => Promise.resolve(RESULT)) }))).resolves.toBe(true);

      expect(await operationOf('exchange-rate.refresh:run-1')).toMatchObject({ queueAttempt: 2, status: BackgroundOperationStatus.SUCCEEDED });
    });
  });

  describe('a rule run', () => {
    async function queuedRun(payments: number) {
      const em = db.em();
      const household = await seedHousehold(em);
      const rule = em.create(Rule, { actions: [{ type: 'hide' }], active: true, conditions: [{ field: 'merchant', operator: 'contains', value: 'netflix' }], match: RuleMatchMode.ALL, name: 'Netflix', ownerAppuserKey: household.appuser, position: 0, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
      await em.flush();
      const rows: Transaction[] = [];
      for (let index = 0; index < payments; index++) {
        const merchant = await addMerchant(em, household, `Netflix ${index}`);
        rows.push(await addTransaction(em, household, { amount: -12.99, date: new Date('2026-07-10T12:00:00Z'), merchant, status: 'BOOKED' }));
      }
      const { operationId } = await startRuleRun(db.em(), { appuserKey: household.appuser.appuserKey, ruleKey: rule.ruleKey, tenantKey: household.tenant.tenantKey }, { enqueue: { send: vi.fn().mockResolvedValue('job-1'), sendAfter: vi.fn() } });
      return { operationId, rows };
    }
    const delivery = (operationId: string, retryCount: number) => pgBossJob({ correlationId: operationId }, { id: 'job-1', retryCount, retryLimit: 3 });
    /** The real run, a row a batch, calling `afterBatch` after each committed batch. */
    const oneRowAtATime = (afterBatch: () => Promise<void>): typeof runRuleRun => (em, lease) => runRuleRun(em, lease, { afterBatch, batchSize: 1 });
    const hidden = async (rows: Transaction[]) => Promise.all(rows.map(async (row) => (await db.em().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false })).hidden));

    it('lets the retry take the run over, and keeps the earlier delivery from handing it back to the queue', async () => {
      const { operationId, rows } = await queuedRun(3);
      const firstStalled = gate();
      let firstBatches = 0;
      // The first delivery commits a batch, stalls past its expiry, then fails.
      const first = inWorker(() => handleRuleApplyJob(delivery(operationId, 0), { run: oneRowAtATime(async () => { firstBatches += 1; await firstStalled.wait(); throw new Error('database went away'); }) }));
      await firstStalled.reached;

      // pg-boss's retry takes the run over and is part-way through it when the first delivery fails.
      const retryStalled = gate();
      let retryBatches = 0;
      const retry = inWorker(() => handleRuleApplyJob(delivery(operationId, 1), { run: oneRowAtATime(async () => { retryBatches += 1; if (retryBatches === 1) await retryStalled.wait(); }) }));
      await retryStalled.reached;
      firstStalled.open();
      await expect(first).resolves.toBe(false);
      expect(await operationOf(operationId)).toMatchObject({ queueAttempt: 2, status: BackgroundOperationStatus.RUNNING });

      retryStalled.open();
      await expect(retry).resolves.toBe(true);

      expect(firstBatches).toBe(1);
      expect(await operationOf(operationId)).toMatchObject({ progress: { changed: 3, processed: 3 }, status: BackgroundOperationStatus.SUCCEEDED });
      expect(await hidden(rows)).toEqual([true, true, true]);
    });

    it('stops the earlier delivery at its next batch once the retry has taken the run over', async () => {
      const { operationId, rows } = await queuedRun(3);
      const firstStalled = gate();
      let firstBatches = 0;
      const first = inWorker(() => handleRuleApplyJob(delivery(operationId, 0), { run: oneRowAtATime(async () => { firstBatches += 1; if (firstBatches === 1) await firstStalled.wait(); }) }));
      await firstStalled.reached;

      await expect(inWorker(() => handleRuleApplyJob(delivery(operationId, 1), { run: oneRowAtATime(() => Promise.resolve()) }))).resolves.toBe(true);
      firstStalled.open();
      await expect(first).resolves.toBe(false);

      expect(firstBatches).toBe(1);
      expect(await operationOf(operationId)).toMatchObject({ progress: { changed: 3, processed: 3 }, status: BackgroundOperationStatus.SUCCEEDED });
      expect(await hidden(rows)).toEqual([true, true, true]);
    });
  });
});
