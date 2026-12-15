import { describe, expect, it } from 'vitest';

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { retypeTransaction } from '@service/transaction/transaction-transfer.service';

/*
 * Re-typing reads the row's stored destination by key and household, past the tenant filter. A row
 * of another household is not the caller's: its destination is neither read nor cleared.
 */
describe('re-typing a transaction', () => {
  const db = useTestDatabase();

  it('reads and clears the stored destination of the household\'s own row only', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const savings = await addAccount(em, household, { name: 'Savings' });
    const transferOut = em.create(TransactionType, { displayName: 'TRANSFER_OUT', name: 'TRANSFER_OUT' }, { partial: true });
    em.create(TransactionType, { displayName: 'PAYMENT', name: 'PAYMENT' }, { partial: true });
    const row = await addTransaction(em, household, { amount: -80, date: new Date('2026-07-10T12:00:00Z'), status: 'BOOKED', type: transferOut });
    row.transferDestinationAccountKey = savings;
    await em.flush();

    const stored = async () => (await db.em().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false })).transferDestinationAccountKey?.accountKey ?? null;
    const retype = async (tenant: typeof household.tenant) => {
      const scoped = db.em();
      const transaction = await scoped.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false, populate: ['accountKey', 'transactionTypeKey'] });
      await retypeTransaction(scoped, { actor: household.appuser, tenant, transaction, typeName: 'PAYMENT' });
      await scoped.flush();
    };

    await retype(neighbour.tenant);
    expect(await stored()).toBe(savings.accountKey);

    await retype(household.tenant);
    expect(await stored()).toBeNull();
  });
});
