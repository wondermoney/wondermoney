import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
// Holds a matching run at its first read after the rows (the account audiences) for a while, so an
// edit arrives while it holds the household.
const gate = vi.hoisted(() => ({ holdMs: 0, pause: null as null | { entered: () => void; resume: Promise<void> } }));
vi.mock('@service/account/account-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/account/account-access')>();
  return {
    ...original,
    loadAccountAudiences: async (...args: Parameters<typeof original.loadAccountAudiences>) => {
      const pause = gate.pause;
      gate.pause = null;
      if (pause) { pause.entered(); await pause.resume; }
      const hold = gate.holdMs;
      gate.holdMs = 0;
      if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));
      return original.loadAccountAudiences(...args);
    },
  };
});

import { addAccount, addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { retryPendingTransferMatches } from '@service/transaction/transfer-matching-retry.service';
import { lockTransferMatching, reconcileTransfers } from '@service/transaction/transfer-matching.service';

/*
 * An amount edit that also sets a category runs transfer matching inside its own transaction. A
 * sync's matching run may hold the household at that moment, and be about to write the edited row:
 * the edit waits for the run before it locks the row, so neither waits on the other forever.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('an edit while a transfer-matching run holds the household', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  it.each([
    { category: true, date: false, name: 'amount and category' },
    { category: false, date: true, name: 'date' },
    { category: false, date: false, name: 'type' },
  ])('saves a $name edit within a bounded wait and durably queues matching while the household stays locked', async ({ category, date }) => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const groceries = await addCategory(em, owner, 'Groceries');
    for (const name of ['TRANSFER_OUT', 'TRANSFER_IN', 'DEPOSIT', 'PAYMENT']) {
      if (!(await em.findOne(TransactionType, { name }))) em.create(TransactionType, { displayName: name, name }, { partial: true });
    }
    await em.flush();
    const sent = await addTransaction(em, owner, { amount: -500, date: new Date('2026-07-03T00:00:00Z'), status: 'BOOKED' });
    const blocker = db.em();
    await blocker.begin();
    await lockTransferMatching(blocker, owner.tenant.tenantKey);
    const edit = http.as(owner.appuser).patch(`/v1/account/transaction/${sent.transactionKey}`).send(
      category ? { categoryKey: String(groceries.categoryKey), updatedAmount: -400 }
        : date ? { transactionDate: '2026-07-25' } : { transactionType: 'TRANSFER_OUT' },
    ).then((response) => response);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([edit, new Promise<null>((resolve) => { timer = setTimeout(() => { resolve(null); }, 1800); })]);
      expect(response?.status).toBe(200);
      const pending = await db.em().find(BackgroundOperation, { operationType: 'transfer.match', tenantKey: owner.tenant });
      expect(pending.length).toBeGreaterThan(0);
      expect(pending[0]).toMatchObject({ status: BackgroundOperationStatus.QUEUED });
    } finally {
      clearTimeout(timer);
      await blocker.rollback();
      await edit;
    }
  });

  it('keeps a date edit effective when it commits while a matcher is reading, and retries the saved edit', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const types = new Map<string, TransactionType>();
    for (const name of ['TRANSFER_OUT', 'TRANSFER_IN', 'DEPOSIT', 'PAYMENT']) types.set(name, (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true }));
    await em.flush();
    const savings = await addAccount(em, owner, { name: 'Savings' });
    const date = new Date('2026-07-03T00:00:00Z');
    const sent = await addTransaction(em, owner, { amount: -500, date, status: 'BOOKED', type: types.get('TRANSFER_OUT') });
    const received = await addTransaction(em, owner, { account: savings, amount: 500, date, enableBankingTransactionId: 'stale-date-in', status: 'BOOKED', type: types.get('DEPOSIT') });
    let entered!: () => void;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    gate.pause = { entered, resume: new Promise<void>((resolve) => { release = resolve; }) };
    const sync = db.em().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey: owner.tenant.tenantKey })).then(() => null, (error: unknown) => error);
    await reading;
    const edit = http.as(owner.appuser).patch(`/v1/account/transaction/${sent.transactionKey}`).send({ transactionDate: '2026-07-25' }).then((response) => response);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([edit, new Promise<null>((resolve) => { timer = setTimeout(() => { resolve(null); }, 1800); })]);
      expect(response?.status).toBe(200);
    } finally { clearTimeout(timer); release(); gate.pause = null; await edit; }
    await sync;

    expect((await retryPendingTransferMatches(db.em())).completed).toBe(1);
    const rows = await db.em().find(Transaction, { transactionKey: { $in: [sent.transactionKey, received.transactionKey] } }, { orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    expect(rows.map((row) => [row.transactionDate?.toISOString().slice(0, 10), row.transferCounterpartKey, row.transactionTypeKey?.name])).toEqual([
      ['2026-07-25', null, 'TRANSFER_OUT'], ['2026-07-03', null, 'DEPOSIT'],
    ]);
  });

  it('waits for the run, then applies, and the run pairs the edited row', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const type = async (name: string) => (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    const types = { DEPOSIT: await type('DEPOSIT'), PAYMENT: await type('PAYMENT'), TRANSFER_IN: await type('TRANSFER_IN'), TRANSFER_OUT: await type('TRANSFER_OUT') };
    await em.flush();
    const savings = await addAccount(em, owner, { name: 'Savings' });
    const groceries = await addCategory(em, owner, 'Groceries');
    const date = new Date('2026-07-03T00:00:00Z');
    // A transfer a person entered, and its other half as the bank synced it.
    const sent = await addTransaction(em, owner, { amount: -500, date, status: 'BOOKED', type: types.TRANSFER_OUT });
    const received = await addTransaction(em, owner, { account: savings, amount: 500, date, enableBankingTransactionId: 'eb-concurrent-edit', status: 'BOOKED', type: types.DEPOSIT });

    gate.holdMs = 1500;
    const sync = db.em().fork().transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey: owner.tenant.tenantKey }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const edit = http.as(owner.appuser).patch(`/v1/account/transaction/${sent.transactionKey}`).send({ categoryKey: String(groceries.categoryKey), updatedAmount: -500 });
    const [matched, response] = await Promise.all([sync, edit]);

    expect(matched.pairsMatched).toBe(1);
    expect(response.status).toBe(200);
    const rows = await db.em().fork().find(Transaction, { transactionKey: { $in: [sent.transactionKey, received.transactionKey] } }, { filters: false, orderBy: { transactionKey: 'asc' }, populate: ['transactionTypeKey'] });
    expect(rows.map((row) => [row.transactionTypeKey?.name, row.transferCounterpartKey?.transactionKey])).toEqual([['TRANSFER_OUT', received.transactionKey], ['TRANSFER_IN', sent.transactionKey]]);
  });
});
