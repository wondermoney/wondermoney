import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { storedRowFieldsIn } from '@app/__tests__/__helpers__/response-keys';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';

/*
 * `PATCH /v1/account/transaction/{transactionId}` answers the transaction's own fields, its
 * category as the transaction list shows it: never the stored category assignment with the rows
 * it refers to. The category here was set by another member, so the assignment points at them.
 */
describe('a transaction update answers the category as the list shows it', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  const setUp = async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const groceries = await addCategory(em, household, 'Groceries');
    const supermarket = await addCategory(em, household, 'Supermarket', groceries);
    const spent = await addTransaction(em, household, { amount: -40, date: new Date(), status: 'BOOKED' });
    await accounts.as(partner).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ categoryKey: String(supermarket.categoryKey) }).expect(200);
    return { groceries, household, partner, spent, supermarket };
  };

  it('answers the category the list row carries', async () => {
    const { groceries, household, spent, supermarket } = await setUp();
    const updated = await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ notes: 'Weekly shop' }).expect(200);
    const { transaction } = updated.body as { transaction: { appuserTransactionCategories: unknown[]; notes: string } };

    expect(transaction.notes).toBe('Weekly shop');
    expect(transaction.appuserTransactionCategories).toEqual([
      { bgColor: '#000', categoryKey: supermarket.categoryKey, countsAsSpending: true, icon: null, isSystemCategory: false, name: 'Supermarket', parentCategory: groceries.categoryKey, textColor: '#fff' },
    ]);
    const list = (await accounts.as(household.appuser).get('/v1/account/transaction').expect(200)).body as { transactions: { appuserTransactionCategories: unknown[]; transactionKey: number }[] };
    expect(list.transactions.find((row) => row.transactionKey === spent.transactionKey)?.appuserTransactionCategories).toEqual(transaction.appuserTransactionCategories);
  });

  it('answers a recategorization with the new category', async () => {
    const { groceries, partner, spent } = await setUp();
    const updated = await accounts.as(partner).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ categoryKey: String(groceries.categoryKey) }).expect(200);
    expect((updated.body as { transaction: { appuserTransactionCategories: { categoryKey: number; name: string }[] } }).transaction.appuserTransactionCategories).toEqual([
      expect.objectContaining({ categoryKey: groceries.categoryKey, name: 'Groceries' }),
    ]);
  });

  it('saves a description alone without touching the bank text or amount', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const spent = await addTransaction(em, household, { amount: -40, date: new Date(), status: 'BOOKED' });
    spent.description = 'BANK PURCHASE';
    spent.descriptionDirty = 'BANK PURCHASE';
    await em.flush();

    const updated = await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ description: '  Weekly shop  ' }).expect(200);
    expect(updated.body.transaction).toMatchObject({ description: 'Weekly shop', descriptionDirty: 'BANK PURCHASE', settlementAmount: -40 });
    const stored = await db.em().findOneOrFail(Transaction, { transactionKey: spent.transactionKey });
    expect(stored).toMatchObject({ description: 'Weekly shop', descriptionDirty: 'BANK PURCHASE', descriptionEditedByUser: true, settlementAmount: -40 });
  });

  it('keeps the original settlement amount available in the transaction list after an edit', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const spent = await addTransaction(em, household, { amount: -50, date: new Date(), status: 'BOOKED' });
    const api = accounts.as(household.appuser);
    await api.patch(`/v1/account/transaction/${spent.transactionKey}`).send({ updatedAmount: -35 }).expect(200);
    const list = (await api.get('/v1/account/transaction').expect(200)).body as { transactions: { transactionKey: number }[] };
    expect(list.transactions.find((row) => row.transactionKey === spent.transactionKey)).toMatchObject({
      editedSettlementAmount: -35, settlementAmount: -35, uneditedSettlementAmount: -50,
    });
  });

  it('answers only transaction fields at any depth', async () => {
    const { household, partner, spent } = await setUp();
    const bodies = [
      (await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ notes: 'Weekly shop' }).expect(200)).body,
      (await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ attributedAppuserKey: partner.appuserKey }).expect(200)).body,
      (await accounts.as(partner).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ updatedAmount: -35 }).expect(200)).body,
    ];
    for (const body of bodies) expect(storedRowFieldsIn(body)).toEqual([]);
    expect(JSON.stringify(bodies)).not.toContain('emailAddress');
  });

  it('answers an uncategorized transaction with no category', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const spent = await addTransaction(em, household, { amount: -5, date: new Date(), status: 'BOOKED' });
    const updated = await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ notes: 'Coffee' }).expect(200);
    expect((updated.body as { transaction: { appuserTransactionCategories: unknown[] } }).transaction.appuserTransactionCategories).toEqual([]);
  });
});
