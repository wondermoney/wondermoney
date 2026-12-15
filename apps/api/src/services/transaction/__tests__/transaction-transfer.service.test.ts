import { describe, expect, it } from 'vitest';

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Transaction } from '@entity/Transaction';
import { TransactionType } from '@entity/TransactionType';
import { retypeTransaction } from '@service/transaction/transaction-transfer.service';

/*
 * Re-typing reads the row's stored destination by key and household, past the tenant filter. A row
 * of another household is not the caller's: its destination is neither read nor cleared.
 *
 * `retypeTransaction` relies on its caller having scoped the row to the household (the PATCH route
 * finds it by key and tenant, a 404 otherwise). Handed another household's row, it still changes
 * the in-memory type it was given; only the destination it reads and clears is the household's own.
 * So this test checks the destination guard, and the type through a row the caller scoped.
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

    const stored = async () => {
      const found = await db.em().findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false, populate: ['transactionTypeKey'] });
      return { destination: found.transferDestinationAccountKey?.accountKey ?? null, type: found.transactionTypeKey?.name };
    };
    /** As the route calls it: the row found by key in the caller's household, or none. */
    const retype = async (tenant: typeof household.tenant) => {
      const scoped = db.em();
      const transaction = await scoped.findOne(Transaction, { tenantKey: tenant, transactionKey: row.transactionKey }, { filters: false, populate: ['accountKey', 'transactionTypeKey'] });
      if (!transaction) return;
      await retypeTransaction(scoped, { actor: household.appuser, tenant, transaction, typeName: 'PAYMENT' });
      await scoped.flush();
    };
    /** Past the caller's scoping: the row handed over whatever household is named, and flushed. */
    const unscoped = async (tenant: typeof household.tenant) => {
      const scoped = db.em();
      const transaction = await scoped.findOneOrFail(Transaction, { transactionKey: row.transactionKey }, { filters: false, populate: ['accountKey', 'transactionTypeKey'] });
      await retypeTransaction(scoped, { actor: household.appuser, tenant, transaction, typeName: 'PAYMENT' });
      await scoped.flush();
    };

    // The neighbour's request, scoped as the route scopes it, leaves the row as it was.
    await retype(neighbour.tenant);
    expect(await stored()).toEqual({ destination: savings.accountKey, type: 'TRANSFER_OUT' });
    // Handed the row anyway, the destination stays: it is read and cleared for the named household
    // only. The type is the in-memory row's, which the caller was to have scoped, so it is not asked.
    await unscoped(neighbour.tenant);
    expect((await stored()).destination).toBe(savings.accountKey);

    await retype(household.tenant);
    expect(await stored()).toEqual({ destination: null, type: 'PAYMENT' });
  });
});
