import { describe, expect, it, vi } from 'vitest';

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import { retryPendingTransferMatches } from '@service/transaction/transfer-matching-retry.service';

import { handleTransferAudienceChangeJob } from '../transfer-audience-change.worker';

/*
 * A `transfer.audience-change` job, queued by 1.31 before an upgrade or by a 1.31 API during a
 * rolling deploy, becomes one whole-history entry in the transfer-matching outbox, committed before
 * the handler returns (and so before pg-boss acknowledges the job). The scheduled `transfer.match`
 * worker then drains it like the entry a change of who sees an account records today.
 *
 * On a real Postgres (`TEST_POSTGRES_URL`), every read below goes through a fresh session, which
 * sees only what has committed.
 */
describe('transfer.audience-change job', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const silent = () => ({ info: vi.fn(), warn: vi.fn() });

  /** A household with a synced payment and a synced deposit of the same amount, the same day, on two of its accounts. */
  async function transferHalves() {
    const em = db.em();
    const household = await seedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const types = { DEPOSIT: await type('DEPOSIT'), PAYMENT: await type('PAYMENT'), TRANSFER_IN: await type('TRANSFER_IN'), TRANSFER_OUT: await type('TRANSFER_OUT') };
    await em.flush();
    const savings = await addAccount(em, household, { name: 'Savings' });
    const date = new Date('2026-07-03T00:00:00Z');
    const tag = household.tenant.tenantKey;
    const out = await addTransaction(em, household, { amount: -500, date, enableBankingTransactionId: `eb-bridge-out-${tag}`, status: 'BOOKED', type: types.PAYMENT });
    const into = await addTransaction(em, household, { account: savings, amount: 500, date, enableBankingTransactionId: `eb-bridge-in-${tag}`, status: 'BOOKED', type: types.DEPOSIT });
    return { into, out, tenantKey: household.tenant.tenantKey };
  }

  /** Every transfer-matching outbox entry of the household, oldest first, as a fresh session reads it. */
  const outbox = (tenantKey: number) => db.em().fork().find(BackgroundOperation, { operationType: 'transfer.match', tenantKey: { tenantKey } }, { filters: false, orderBy: { backgroundOperationKey: 'asc' } });

  async function pairOf(out: Transaction, into: Transaction) {
    const rows = await db.em().fork().find(Transaction, { transactionKey: { $in: [out.transactionKey, into.transactionKey] } }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    return rows.map((row) => [row.transactionTypeKey?.name, row.transferCounterpartKey?.transactionKey]);
  }

  it('commits one whole-history entry for the household before it returns, and matches nothing itself', async () => {
    const { into, out, tenantKey } = await transferHalves();

    await handleTransferAudienceChangeJob({ data: { tenantKey }, id: 'job-1' }, { logger: silent() });

    const entries = await outbox(tenantKey);
    expect(entries.map((entry) => [entry.status, entry.progress])).toEqual([[BackgroundOperationStatus.QUEUED, { wholeHistory: true }]]);
    expect(await pairOf(out, into)).toEqual([['PAYMENT', undefined], ['DEPOSIT', undefined]]);
  });

  it('throws when the entry cannot commit, so pg-boss retries the job, and leaves nothing behind', async () => {
    const { tenantKey } = await transferHalves();
    const failure = new Error('the commit failed');
    const record: typeof recordTransferMatchingAfterAudienceChange = async (tx, change) => {
      await recordTransferMatchingAfterAudienceChange(tx, change);
      throw failure;
    };

    await expect(handleTransferAudienceChangeJob({ data: { tenantKey }, id: 'job-1' }, { logger: silent(), record })).rejects.toBe(failure);

    expect(await outbox(tenantKey)).toEqual([]);
  });

  it('drops a payload that is not a change of who sees an account, with a warning and no entry', async () => {
    const { tenantKey } = await transferHalves();
    const log = silent();

    for (const data of [undefined, {}, { tenantKey: 0 }, { tenantKey: '5' }, { accountKeys: [3], tenantKey }]) {
      await expect(handleTransferAudienceChangeJob({ data, id: 'job-bad' }, { logger: log })).resolves.toBeUndefined();
    }

    expect(log.warn).toHaveBeenCalledTimes(5);
    expect(await db.em().fork().count(BackgroundOperation, { operationType: 'transfer.match' }, { filters: false })).toBe(0);
  });

  it('drops a job for a household that no longer exists, rather than retrying it', async () => {
    const { tenantKey } = await transferHalves();
    const log = silent();

    await expect(handleTransferAudienceChangeJob({ data: { tenantKey: tenantKey + 1000 }, id: 'job-gone' }, { logger: log })).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(await db.em().fork().count(BackgroundOperation, { operationType: 'transfer.match' }, { filters: false })).toBe(0);
  });

  it.runIf(process.env['TEST_POSTGRES_URL'])('waits for a household being erased, then drops the job rather than failing on it', async () => {
    const em = db.em();
    const { appuser, tenant: kept } = await seedHousehold(em);
    // A household nothing else refers to yet, so the erasing session can delete its row outright.
    const doomed = em.create(Tenant, { ownerAppuserKey: appuser, tentantStatusKey: kept.tentantStatusKey }, { partial: true });
    await em.flush();
    const tenantKey = doomed.tenantKey;
    const log = silent();

    const erasing = db.em();
    await erasing.begin();
    let moving: Promise<void> | undefined;
    try {
      const sql = (query: string) => erasing.getConnection().execute(query, [tenantKey], 'all', erasing.getTransactionContext());
      await sql('select tenant_key from tenant where tenant_key = ? for update');
      await sql('delete from tenant where tenant_key = ?');
      moving = handleTransferAudienceChangeJob({ data: { tenantKey }, id: 'job-erased' }, { logger: log });
      await waitForLockWait();
      expect(log.warn).not.toHaveBeenCalled();
      await erasing.commit();
    } catch (error) {
      await erasing.rollback();
      throw error;
    }

    await expect(moving).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.info).not.toHaveBeenCalled();
    expect(await db.em().fork().count(BackgroundOperation, { operationType: 'transfer.match' }, { filters: false })).toBe(0);
  });

  /** Resolves once a session of this database is waiting on a row lock. */
  async function waitForLockWait() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [waiting] = await db.em().fork().getConnection().execute<{ count: string }[]>(
        "select count(*) as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
      if (Number(waiting?.count) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The move never waited for the household being erased');
  }

  it('is matched by the next transfer.match tick, for its household only', async () => {
    const mine = await transferHalves();
    const other = await transferHalves();

    await handleTransferAudienceChangeJob({ data: { tenantKey: mine.tenantKey }, id: 'job-1' }, { logger: silent() });

    expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 1, failed: 0 });
    expect(await pairOf(mine.out, mine.into)).toEqual([['TRANSFER_OUT', mine.into.transactionKey], ['TRANSFER_IN', mine.out.transactionKey]]);
    expect((await outbox(mine.tenantKey)).map((entry) => entry.status)).toEqual([BackgroundOperationStatus.SUCCEEDED]);
    // The other household had no change of who sees its accounts: nothing ran for it.
    expect(await pairOf(other.out, other.into)).toEqual([['PAYMENT', undefined], ['DEPOSIT', undefined]]);
    expect(await outbox(other.tenantKey)).toEqual([]);
  });

  it('runs the household once when pg-boss delivers the job again and a change today recorded its own entry', async () => {
    const { into, out, tenantKey } = await transferHalves();

    await handleTransferAudienceChangeJob({ data: { tenantKey }, id: 'job-1' }, { logger: silent() });
    await handleTransferAudienceChangeJob({ data: { tenantKey }, id: 'job-1' }, { logger: silent() });
    await db.em().fork().transactional((tx) => recordTransferMatchingAfterAudienceChange(tx, { tenantKey }));

    expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 1, failed: 0 });
    expect((await outbox(tenantKey)).map((entry) => entry.status)).toEqual(Array.from({ length: 3 }, () => BackgroundOperationStatus.SUCCEEDED));
    expect(await pairOf(out, into)).toEqual([['TRANSFER_OUT', into.transactionKey], ['TRANSFER_IN', out.transactionKey]]);
    expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 0, failed: 0 });
  });
});
