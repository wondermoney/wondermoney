import { describe, expect, it } from 'vitest';

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditEventType, TransactionAuditLog } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import { retypeTransaction, TRANSFER_DESTINATION_POPULATE } from '@service/transaction/transaction-transfer.service';

// Where a person said a transfer went is part of the transaction's history, like its type.
describe('the audit trail of a transfer destination', () => {
  const db = useTestDatabase();

  it('records the destination a person sets and clears, beside the type change', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const payment = (await em.findOne(TransactionType, { name: 'PAYMENT' })) ?? em.create(TransactionType, { displayName: 'Payment', name: 'PAYMENT' }, { partial: true });
    em.create(TransactionType, { displayName: 'Transfer out', name: 'TRANSFER_OUT' }, { partial: true });
    await em.flush();
    const savings = await addAccount(em, household, { name: 'Savings' });
    const row = await addTransaction(em, household, { amount: -300, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED', type: payment });

    const retype = async (body: { destination?: null | { key: number; type: 'account' }; typeName?: 'PAYMENT' | 'TRANSFER_OUT' }) => {
      const edit = db.em();
      const transaction = await edit.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false, populate: ['accountKey', 'transactionTypeKey', ...TRANSFER_DESTINATION_POPULATE] });
      await retypeTransaction(edit, { actor: household.appuser, destination: body.destination, tenant: household.tenant, transaction, typeName: body.typeName });
      await edit.flush();
    };

    await retype({ destination: { key: savings.accountKey, type: 'account' }, typeName: 'TRANSFER_OUT' });
    await retype({ typeName: 'PAYMENT' });

    const entries = await db.em().find(TransactionAuditLog, { eventType: TransactionAuditEventType.USER_EDIT, transactionKey: { transactionKey: row.transactionKey } }, { filters: false, orderBy: { transactionAuditLogKey: 'asc' } });
    expect(entries.map((entry) => entry.changes)).toEqual([
      { transactionTypeKey: { from: 'PAYMENT', to: 'TRANSFER_OUT' }, transferDestination: { from: null, to: { key: savings.accountKey, type: 'account' } } },
      { transactionTypeKey: { from: 'TRANSFER_OUT', to: 'PAYMENT' }, transferDestination: { from: { key: savings.accountKey, type: 'account' }, to: null } },
    ]);
  });
});
