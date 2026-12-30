import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import type { TransactionMerchant } from '@entity/TransactionMerchant';
import accountRoutes from '@route/account';

/*
 * Deleting an account keeps its transactions, so that they are there if it comes back. Until then
 * a merchant known only from them is not in the merchant list.
 */
describe('transaction merchants of a deleted account', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const spend = (household: Household, merchant: TransactionMerchant, account?: Account) =>
    addTransaction(db.em(), household, { account, amount: -10, date: new Date(), merchant, status: 'BOOKED' });

  async function listed(user: Appuser, query = ''): Promise<string[]> {
    const response = await http.as(user).get(`/v1/account/transaction-merchants${query}`).expect(200);
    return (response.body as { transactionMerchants: { name: string }[] }).transactionMerchants.map((merchant) => merchant.name);
  }

  const setDeleted = (account: Account, deletedAt: Date | null) => db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { deletedAt });

  it('leaves out a merchant used only there, from the list, a search and by key, until the account comes back', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const doomed = await addAccount(em, household);
    const gym = await addMerchant(em, household, 'Doomed Gym');
    await spend(household, gym, doomed);
    const everyWay = async () => [
      await listed(household.appuser),
      await listed(household.appuser, '?search=gym'),
      await listed(household.appuser, `?keys=${gym.transactionMerchantKey}`),
    ];
    expect(await everyWay()).toEqual([['Doomed Gym'], ['Doomed Gym'], ['Doomed Gym']]);

    await http.as(household.appuser).delete(`/v1/account/${doomed.accountKey}`).expect((response) => { expect(response.ok).toBe(true); });
    expect(await everyWay()).toEqual([[], [], []]);

    await setDeleted(doomed, null);
    expect(await everyWay()).toEqual([['Doomed Gym'], ['Doomed Gym'], ['Doomed Gym']]);
  });

  it('keeps one also used on a live account or on a transaction with no account, and one never used', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const doomed = await addAccount(em, household);
    const onLive = await addMerchant(em, household, 'Bakery');
    const onNone = await addMerchant(em, household, 'Cash Market');
    const onDeleted = await addMerchant(em, household, 'Doomed Gym');
    await addMerchant(em, household, 'Never Used');
    for (const merchant of [onLive, onNone, onDeleted]) await spend(household, merchant, doomed);
    await spend(household, onLive);
    const accountless = await spend(household, onNone);
    await em.getConnection().execute('update "transaction" set "account_key" = null where "transaction_key" = ?', [accountless.transactionKey]);
    await setDeleted(doomed, new Date());

    expect(await listed(household.appuser)).toEqual(['Bakery', 'Cash Market', 'Never Used']);
  });

  it('shows a member no merchant left only on a deleted account and another member\'s private one', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const doomed = await addAccount(em, household);
    const privateAccount = await addAccount(em, household, { isPrivate: true });
    const clinic = await addMerchant(em, household, 'Private Clinic');
    await spend(household, clinic, doomed);
    await spend(household, clinic, privateAccount);
    await setDeleted(doomed, new Date());

    expect(await listed(partner)).toEqual([]);
    expect(await listed(household.appuser)).toEqual(['Private Clinic']);
  });

  it('answers each household from its own transactions and merchants', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const neighbour = await seedHousehold(em);
    const doomed = await addAccount(em, household);
    const gym = await addMerchant(em, household, 'Doomed Gym');
    await spend(household, gym, doomed);
    await setDeleted(doomed, new Date());
    // A stray row of another household naming this one's merchant brings nothing back.
    await spend(neighbour, gym);
    await spend(neighbour, await addMerchant(em, neighbour, 'Their Pharmacy'));

    expect(await listed(household.appuser)).toEqual([]);
    expect(await listed(neighbour.appuser)).toEqual(['Their Pharmacy']);
  });
});
