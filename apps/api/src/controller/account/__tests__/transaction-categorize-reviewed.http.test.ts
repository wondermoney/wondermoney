import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import accountRoutes from '@route/account';

/*
 * A member who picks a category for one transaction has reviewed it, the same as when they pick
 * one for many at once: it leaves the review inbox and its count.
 */
describe('categorizing one transaction reviews it', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  const unreviewedKeys = async (appuser: Parameters<typeof accounts.as>[0]) => {
    const body = (await accounts.as(appuser).get('/v1/account/transaction?unreviewedOnly=true').expect(200)).body as { total: number; transactions: { transactionKey: number }[] };
    return { keys: body.transactions.map((row) => row.transactionKey), total: body.total };
  };

  it('takes a transaction categorized on its own out of the review inbox', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries');
    const categorized = await addTransaction(em, household, { amount: -40, date: new Date(), status: 'BOOKED' });
    const untouched = await addTransaction(em, household, { amount: -12, date: new Date(), status: 'BOOKED' });
    await em.flush();
    expect(await unreviewedKeys(household.appuser)).toEqual({ keys: expect.arrayContaining([categorized.transactionKey, untouched.transactionKey]), total: 2 });

    const updated = await accounts.as(household.appuser).patch(`/v1/account/transaction/${categorized.transactionKey}`).send({ categoryKey: String(groceries.categoryKey) }).expect(200);

    expect((updated.body as { transaction: { reviewed: boolean } }).transaction.reviewed).toBe(true);
    expect(await unreviewedKeys(household.appuser)).toEqual({ keys: [untouched.transactionKey], total: 1 });
  });

  it('leaves review alone on an edit that sets no category', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const noted = await addTransaction(em, household, { amount: -5, date: new Date(), status: 'BOOKED' });
    await em.flush();

    const account = accounts.as(household.appuser);
    const savedNote = async () => {
      const { body } = await account.get('/v1/account/transaction').expect(200);
      return (body as { transactions: { notes?: null | string; transactionKey: number }[] }).transactions.find((row) => row.transactionKey === noted.transactionKey)?.notes;
    };

    await account.patch(`/v1/account/transaction/${noted.transactionKey}`).send({ notes: 'Coffee' }).expect(200);
    expect(await savedNote()).toBe('Coffee');
    expect(await unreviewedKeys(household.appuser)).toEqual({ keys: [noted.transactionKey], total: 1 });

    await account.patch(`/v1/account/transaction/${noted.transactionKey}`).send({ notes: null }).expect(200);
    expect(await savedNote()).toBeNull();
  });
});
