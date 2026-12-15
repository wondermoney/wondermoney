import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
// Holds a matching run at its first read after the rows (the account audiences) for a while, so an
// edit arrives while it holds the household.
const gate = vi.hoisted(() => ({ holdMs: 0 }));
vi.mock('@service/account/account-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/account/account-access')>();
  return {
    ...original,
    loadAccountAudiences: async (...args: Parameters<typeof original.loadAccountAudiences>) => {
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
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';

/*
 * An amount edit that also sets a category runs transfer matching inside its own transaction. A
 * sync's matching run may hold the household at that moment, and be about to write the edited row:
 * the edit waits for the run before it locks the row, so neither waits on the other forever.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('an edit while a transfer-matching run holds the household', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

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
