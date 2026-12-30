import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import accountRoutes from '@route/account';
import { clearMerchantLogoCache } from '@service/transaction/merchant-logo';

/*
 * Deleting an account keeps its transactions, so that they are there if it comes back. Until then
 * a merchant known only from them is not in the merchant list, and its key answers like one that
 * does not exist when it is edited or its logo is loaded.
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

  describe('edited, or its logo loaded, by key', () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const WEBSITE = 'https://shop.example.com';
    let fetch: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      clearMerchantLogoCache();
      vi.stubEnv('MERCHANT_LOGO_URL_TEMPLATE', 'https://logos.example.com/{domain}.png');
      fetch = vi.fn(() => Promise.resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } })));
      vi.stubGlobal('fetch', fetch);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    async function addShop(household: Household, name: string): Promise<TransactionMerchant> {
      const em = db.em();
      const merchant = await addMerchant(em, household, name);
      merchant.website = WEBSITE;
      await em.flush();
      return merchant;
    }

    const edit = (user: Appuser, key: number, website = WEBSITE) => http.as(user).patch(`/v1/account/transaction-merchants/${key}`).send({ website });
    const logo = (user: Appuser, key: number) => http.as(user).get(`/v1/account/transaction-merchants/${key}/logo`);
    const statuses = async (user: Appuser, { transactionMerchantKey: key }: TransactionMerchant) => ({ edit: (await edit(user, key)).status, logo: (await logo(user, key)).status });

    const answerOf = (response: { body: unknown; status: number }) => ({ body: Buffer.isBuffer(response.body) ? 'an image' : response.body, status: response.status });

    /** Both routes answer for the merchant as for a key nobody has, change nothing and fetch nothing. */
    async function expectUnknown(user: Appuser, { transactionMerchantKey: key }: TransactionMerchant) {
      fetch.mockClear();
      const answers = async (merchantKey: number) => ({ edit: answerOf(await edit(user, merchantKey, 'https://changed.example.com')), logo: answerOf(await logo(user, merchantKey)) });
      const unknown = await answers(2_000_000_000);
      expect(unknown).toMatchObject({ edit: { status: 404 }, logo: { status: 404 } });
      expect(await answers(key)).toEqual(unknown);
      const stored = await db.em().fork().findOneOrFail(TransactionMerchant, { transactionMerchantKey: key }, { filters: false });
      expect(stored.website).toBe(WEBSITE);
      expect(fetch).not.toHaveBeenCalled();
    }

    it('is unknown while its account is deleted, and works again once the account comes back', async () => {
      const household = await seedHousehold(db.em());
      const doomed = await addAccount(db.em(), household);
      const gym = await addShop(household, 'Doomed Gym');
      await spend(household, gym, doomed);
      expect(await statuses(household.appuser, gym)).toEqual({ edit: 200, logo: 200 });

      await http.as(household.appuser).delete(`/v1/account/${doomed.accountKey}`).expect((response) => { expect(response.ok).toBe(true); });
      await expectUnknown(household.appuser, gym);

      await setDeleted(doomed, null);
      expect(await statuses(household.appuser, gym)).toEqual({ edit: 200, logo: 200 });
    });

    it('works when it is also used on a live account or on no account, or was never used', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const doomed = await addAccount(em, household);
      const onLive = await addShop(household, 'Bakery');
      const onNone = await addShop(household, 'Cash Market');
      const neverUsed = await addShop(household, 'Never Used');
      for (const merchant of [onLive, onNone]) await spend(household, merchant, doomed);
      await spend(household, onLive);
      const accountless = await spend(household, onNone);
      await em.getConnection().execute('update "transaction" set "account_key" = null where "transaction_key" = ?', [accountless.transactionKey]);
      await setDeleted(doomed, new Date());

      for (const merchant of [onLive, onNone, neverUsed]) expect(await statuses(household.appuser, merchant)).toEqual({ edit: 200, logo: 200 });
    });

    it('is unknown to a member when it is left only on a deleted account and another member\'s private one', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const partner = await addPartner(em, household);
      const doomed = await addAccount(em, household);
      const privateAccount = await addAccount(em, household, { isPrivate: true });
      const clinic = await addShop(household, 'Private Clinic');
      await spend(household, clinic, doomed);
      await spend(household, clinic, privateAccount);
      await setDeleted(doomed, new Date());

      await expectUnknown(partner, clinic);
      expect(await statuses(household.appuser, clinic)).toEqual({ edit: 200, logo: 200 });
    });

    it('is not brought back by another household\'s transaction, and is unknown to that household', async () => {
      const em = db.em();
      const household = await seedHousehold(em);
      const neighbour = await seedHousehold(em);
      const doomed = await addAccount(em, household);
      const gym = await addShop(household, 'Doomed Gym');
      await spend(household, gym, doomed);
      await setDeleted(doomed, new Date());
      await spend(neighbour, gym);

      await expectUnknown(household.appuser, gym);
      await expectUnknown(neighbour.appuser, gym);
      const theirs = await addShop(neighbour, 'Their Pharmacy');
      expect(await statuses(neighbour.appuser, theirs)).toEqual({ edit: 200, logo: 200 });
    });
  });
});
