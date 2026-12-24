import { RequestContext } from '@mikro-orm/core';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { defaultToRepeatableRead, setDefaultIsolation } from '@app/__tests__/__helpers__/default-isolation';
import { addAccount, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { updateAccount } from '@app/controller/account/accounts';
import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { BackgroundOperation } from '@entity/BackgroundOperation';
import { Transaction } from '@entity/Transaction';
import { type AccountRecalculationResult, runAccountRecalculation, startAccountRecalculation } from '@service/account/account-recalculation.service';
import backgroundOperationService from '@service/operations/background-operation.service';

/*
 * Two people can press "Recalculate balances" on the same account at once, from two devices or
 * two household members. Starts are serialised per account and runs take turns on the account's
 * row lock, so the account ends up rebuilt once and the second run finds nothing left to fix.
 * Two sessions contending need a real server; PGlite is a single backend (see `pg-test-db.ts`).
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('recalculating one account from two places at once', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  async function corruptedAccount() {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const account = await addAccount(em, household, { appuserCurrencyBalance: 500, balance: 500, name: 'Wallet' });
    account.openingBalance = 100;
    await em.flush();
    for (const [amount, stored] of [[50, 1], [-20, 2], [10, 3]] as const) {
      await addTransaction(em, household, { account, amount, appuserCurrencyBalance: stored, date: new Date(Date.UTC(2026, 0, 5 + stored, 12)), status: 'BOOKED' });
    }
    const scope = (appuserKey: number) => ({ accountKey: account.accountKey, appuserKey, tenantKey: household.tenant.tenantKey });
    return { account, household, owner: scope(household.appuser.appuserKey), partner: scope(partner.appuserKey) };
  }

  it('queues one operation when the same member starts it several times at once', async () => {
    const { account, owner } = await corruptedAccount();
    const send = vi.fn().mockResolvedValue('job-1');

    const starts = await Promise.all(Array.from({ length: 4 }, () => startAccountRecalculation(db.em(), owner, { enqueue: { send, sendAfter: vi.fn() } }, { rateLimited: false })));

    expect(new Set(starts.map((start) => start.operationId)).size).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(db.em().count(BackgroundOperation, { resourceId: `account:${account.accountKey}` })).resolves.toBe(1);
  });

  // A self-hoster may set the database's default isolation to repeatable read. A start's look for a
  // queued operation follows its lock wait, and sees one a racing start committed during that wait
  // only because every connection runs its transactions at read committed whatever the default.
  it('queues one operation from simultaneous starts on a database that defaults to repeatable read', async () => {
    const { account, owner } = await corruptedAccount();
    const send = vi.fn().mockResolvedValue('job-1');
    await defaultToRepeatableRead(db);
    try {
      // Hold the start lock until every start waits on it, so each one's first statement (where a
      // repeatable-read snapshot is taken) runs before any of them commits.
      const gate = db.em();
      await gate.begin();
      let starts: Promise<{ operationId: string }[]>;
      try {
        await gate.getConnection().execute('select pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.ACCOUNT_RECALCULATION_START, account.accountKey], 'all', gate.getTransactionContext());
        starts = Promise.all(Array.from({ length: 4 }, () => startAccountRecalculation(db.em(), owner, { enqueue: { send, sendAfter: vi.fn() } }, { rateLimited: false })));
        await waitForAdvisoryLockWaiters(4);
      } finally {
        await gate.commit();
      }

      expect(new Set((await starts).map((start) => start.operationId)).size).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
      await expect(db.em().count(BackgroundOperation, { resourceId: `account:${account.accountKey}` })).resolves.toBe(1);
    } finally {
      await setDefaultIsolation(db, 'read committed');
    }
  });

  async function waitForAdvisoryLockWaiters(count: number, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const [row] = await db.em().getConnection().execute<{ waiting: number }[]>(
        `select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and wait_event = 'advisory'`,
      );
      if (row?.waiting === count) return;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${count} starts to wait on the start lock`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('keeps an opening balance stated while an import holds the account, as said after its rows', async () => {
    const { account, household } = await corruptedAccount();
    const { accountKey } = account;
    const gate = db.em();
    await gate.begin();
    let stated: Promise<unknown>;
    let importedAt: Date;
    try {
      await gate.nativeUpdate(Account, { accountKey }, { openingBalance: 142.5 }, { filters: false });
      stated = RequestContext.create(DI.em, () => updateAccount({
        body: { openingBalance: 100 }, enqueue: { send: vi.fn().mockResolvedValue('job-1'), sendAfter: vi.fn() }, params: { accountId: String(accountKey) }, query: {}, user: household.appuser,
      } as unknown as Request, { json: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response));
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        expect(row?.waiting).toBe(1);
      }, { timeout: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 5));
      importedAt = new Date();
    } finally {
      await gate.commit();
    }
    await stated;

    // 100 is what the account held when the request was read, too: it is written all the same.
    const after = await db.em().findOneOrFail(Account, { accountKey }, { filters: false });
    expect(after.openingBalance).toBe(100);
    expect(after.openingBalanceStatedAt!.getTime()).toBeGreaterThanOrEqual(importedAt.getTime());
  });

  it('runs two recalculations of one account one after the other', async () => {
    const { account, owner, partner } = await corruptedAccount();
    const send = vi.fn().mockResolvedValueOnce('job-1').mockResolvedValueOnce('job-2');
    const first = await startAccountRecalculation(db.em(), owner, { enqueue: { send, sendAfter: vi.fn() } });
    const second = await startAccountRecalculation(db.em(), partner, { enqueue: { send, sendAfter: vi.fn() } }, { rateLimited: false });

    const work = async (operationId: string, jobId: string) => {
      const claim = await backgroundOperationService.claimJobLease(operationId, jobId, 1, { resume: true });
      if (!claim.claimed) throw new Error('expected the job to claim its run');
      return runAccountRecalculation(db.em(), claim.lease);
    };
    await Promise.all([work(first.operationId, 'job-1'), work(second.operationId, 'job-2')]);

    const results = await Promise.all([first, second].map(async ({ operationId }) => (await db.em().findOneOrFail(BackgroundOperation, { correlationId: operationId })).progress as unknown as AccountRecalculationResult));
    // Whichever ran first fixed every row; the other found the chain already right.
    expect(results.map((result) => result.rowsChanged).sort()).toEqual([0, 3]);
    const rows = await db.em().find(Transaction, { accountKey: { accountKey: account.accountKey } }, { filters: false, orderBy: { transactionDate: 'asc' } });
    expect(rows.map((row) => row.balance)).toEqual([150, 130, 140]);
  });
});
