import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addMerchant, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import { AccountShare } from '@entity/AccountShare';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import accountRoutes from '@route/account';

/*
 * The newest transactions of one account, as the mobile account detail shows them. Whoever can
 * see the account reads every row on it, whoever owns the account or the row: the owner, a member
 * on a shared account, a member a private account is shared with (to read or to write) and a
 * household viewer. A member who can't see the account, and anyone from another household, gets
 * the same not found as for an account that doesn't exist.
 */
describe('recent transactions of an account the caller can see', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const recent = (user: Appuser, account: Account) => http.as(user).get(`/v1/account/${account.accountKey}/recent-transactions`);

  const names = (body: unknown) => (body as { transactions: { displayName: null | string }[] }).transactions.map((row) => row.displayName);

  /** Two rows on each account, newest first: one stored as the owner's, one as `member`'s (as a legacy row may be). */
  async function twoRows(household: Household, accounts: readonly Account[], member: Appuser) {
    const bakery = await addMerchant(db.em(), household, 'Bakery');
    const pharmacy = await addMerchant(db.em(), household, 'Pharmacy');
    for (const account of accounts) {
      await addTransaction(db.em(), household, { account, amount: -12, date: new Date('2026-09-01T00:00:00.000Z'), merchant: bakery, status: 'BOOKED' });
      await addTransaction(db.em(), household, { account, amount: -30, appuser: member, date: new Date('2026-09-03T00:00:00.000Z'), merchant: pharmacy, status: 'BOOKED' });
    }
  }

  it("shows a member every row of another member's shared account", async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    await twoRows(household, [household.account], member);

    const response = await recent(member, household.account);

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual(['Pharmacy', 'Bakery']);
  });

  it('shows the five newest rows, newest first', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    for (const day of [3, 1, 6, 2, 5, 4]) {
      const merchant = await addMerchant(db.em(), household, `Shop ${day}`);
      await addTransaction(db.em(), household, { amount: -day, date: new Date(`2026-09-0${day}T00:00:00.000Z`), merchant, status: 'BOOKED' });
    }

    const response = await recent(member, household.account);

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual(['Shop 6', 'Shop 5', 'Shop 4', 'Shop 3', 'Shop 2']);
  });

  it('shows the owner every row of their account, whoever the row is stored as', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    await twoRows(household, [household.account], member);

    const response = await recent(household.appuser, household.account);

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual(['Pharmacy', 'Bakery']);
  });

  it.each(['read', 'write'] as const)('shows a member the rows of a private account shared with them to %s', async (access) => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const shared = await addAccount(db.em(), household, { isPrivate: true });
    await addShare(db.em(), household, shared, member, access);
    await twoRows(household, [shared], member);

    const response = await recent(member, shared);

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual(['Pharmacy', 'Bakery']);
  });

  it("shows a household viewer the rows of a member's shared account", async () => {
    const household = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });
    await twoRows(household, [household.account], viewer);

    const response = await recent(viewer, household.account);

    expect(response.status).toBe(200);
    expect(names(response.body)).toEqual(['Pharmacy', 'Bakery']);
  });

  it("answers not found for another member's private account that isn't shared with the caller", async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const ownersPrivate = await addAccount(db.em(), household, { isPrivate: true });
    await twoRows(household, [ownersPrivate], member);

    const response = await recent(member, ownersPrivate);

    expect(response.status).toBe(404);
    expect(response.body).not.toHaveProperty('transactions');
  });

  it('answers not found once the share is removed', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const shared = await addAccount(db.em(), household, { isPrivate: true });
    await addShare(db.em(), household, shared, member, 'read');
    await twoRows(household, [shared], member);
    expect((await recent(member, shared)).status).toBe(200);

    const unshared = await http.as(household.appuser).put(`/v1/account/${shared.accountKey}/shares`).send({ isPrivate: true, shares: [] });
    expect(unshared.status).toBe(200);

    const response = await recent(member, shared);
    expect(response.status).toBe(404);
    expect(response.body).not.toHaveProperty('transactions');
  });

  it('answers not found when the share is soft-deleted', async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const shared = await addAccount(db.em(), household, { isPrivate: true });
    const share = await addShare(db.em(), household, shared, member, 'read');
    await twoRows(household, [shared], member);
    expect((await recent(member, shared)).status).toBe(200);

    await db.em().nativeUpdate(AccountShare, { accountShareKey: share.accountShareKey }, { deletedAt: new Date() }, { filters: false });

    const response = await recent(member, shared);
    expect(response.status).toBe(404);
    expect(response.body).not.toHaveProperty('transactions');
  });

  it("answers not found for another household's account, shared or private", async () => {
    const household = await seedHousehold(db.em());
    const member = await addPartner(db.em(), household);
    const ownersPrivate = await addAccount(db.em(), household, { isPrivate: true });
    await addShare(db.em(), household, ownersPrivate, member, 'write');
    await twoRows(household, [household.account, ownersPrivate], member);
    const neighbour = await seedHousehold(db.em());

    for (const account of [household.account, ownersPrivate]) {
      const response = await recent(neighbour.appuser, account);
      expect(response.status).toBe(404);
      expect(response.body).not.toHaveProperty('transactions');
    }
  });
});
