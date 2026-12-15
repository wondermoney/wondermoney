import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';

/*
 * "To review" means the rows the member can change. The home's count
 * (`GET /v1/account/transaction/review-summary`) and the inbox (`GET /v1/account/transaction` with
 * `unreviewedOnly=true`) leave out the rows on an account the member may only view, and a household
 * viewer, who changes nothing, has nothing to review. Selecting "everything matching" the inbox's
 * filter acts on the same rows.
 */
describe('the review inbox holds the rows the member can change', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  const INBOX = 'unreviewedOnly=true&excludeTransfers=true';
  const march = (day: number) => new Date(`2026-03-${String(day).padStart(2, '0')}T12:00:00Z`);

  /**
   * The owner shares two private accounts with the partner, one to view and one to change. The
   * view-only one holds the newest rows, more than a page of them. The partner has their own
   * private account, and a viewer and a neighbouring household look on.
   */
  async function household() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const viewer = await addPartner(em, owner, { role: HouseholdRole.VIEWER });
    const viewOnly = await addAccount(em, owner, { isPrivate: true, name: 'Owner savings' });
    await addShare(em, owner, viewOnly, partner, 'read');
    await addShare(em, owner, viewOnly, viewer, 'read');
    const writable = await addAccount(em, owner, { isPrivate: true, name: 'Owner card' });
    await addShare(em, owner, writable, partner, 'write');
    const partnersOwn = await addAccount(em, owner, { isPrivate: true, name: 'Partner checking', owner: partner });

    const viewOnlyRows = [];
    for (const day of [20, 21, 22]) viewOnlyRows.push(await addTransaction(em, owner, { account: viewOnly, amount: -10 * day, date: march(day), status: 'BOOKED' }));
    const writableRow = await addTransaction(em, owner, { account: writable, amount: -7, date: march(5), status: 'BOOKED' });
    const sharedRow = await addTransaction(em, owner, { amount: -9, date: march(4), status: 'BOOKED' });
    const partnersRows = [
      await addTransaction(em, owner, { account: partnersOwn, amount: -3, appuser: partner, date: march(2), status: 'BOOKED' }),
      await addTransaction(em, owner, { account: partnersOwn, amount: -4, appuser: partner, date: march(1), status: 'BOOKED' }),
    ];
    const neighbour = await seedHousehold(em);
    await addTransaction(em, neighbour, { amount: -500, date: march(22), status: 'BOOKED' });

    const keys = (rows: readonly Transaction[]) => rows.map((row) => row.transactionKey).sort((a, b) => a - b);
    return {
      neighbour,
      owner,
      partner,
      partnersPrivateKeys: keys(partnersRows),
      partnersReviewable: keys([writableRow, sharedRow, ...partnersRows]),
      viewer,
      viewOnlyKeys: keys(viewOnlyRows),
    };
  }

  const summary = async (user: Appuser) => (await http.as(user).get('/v1/account/transaction/review-summary').expect(200)).body as { count: number; totalAbs: number };

  /** Every page of the inbox, `limit` rows at a time, following the cursor. */
  async function inbox(user: Appuser, limit: number) {
    const pages: { total: null | number; transactions: { transactionKey: number }[] }[] = [];
    let cursor: null | string = null;
    do {
      const query = `${INBOX}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
      const body = (await http.as(user).get(`/v1/account/transaction?${query}`).expect(200)).body as { nextCursor: null | string; total: null | number; transactions: { transactionKey: number }[] };
      pages.push(body);
      cursor = body.nextCursor;
    } while (cursor && pages.length < 10);
    return {
      firstPage: pages[0]?.transactions.map((row) => row.transactionKey) ?? [],
      keys: pages.flatMap((page) => page.transactions.map((row) => row.transactionKey)).sort((a, b) => a - b),
      total: pages[0]?.total,
    };
  }

  it('leaves the rows of an account shared to view out of the count and the inbox', async () => {
    const { partner, partnersReviewable, viewOnlyKeys } = await household();

    const count = await summary(partner);
    const rows = await inbox(partner, 2);

    expect(count).toEqual(expect.objectContaining({ count: 4, totalAbs: 23 }));
    expect(rows.total).toBe(count.count);
    expect(rows.keys).toEqual(partnersReviewable);
    // The newest rows are view-only and fill no page: the first page is the partner's own work.
    expect(rows.firstPage).toHaveLength(2);
    expect(rows.firstPage.some((key) => viewOnlyKeys.includes(key))).toBe(false);
  });

  it('keeps every row the member can change, the shared-to-change account\'s included', async () => {
    const { owner, partnersPrivateKeys, viewOnlyKeys } = await household();

    const count = await summary(owner.appuser);
    const rows = await inbox(owner.appuser, 100);

    // The owner changes both of their private accounts and the shared one, not the partner's own.
    expect(count.count).toBe(5);
    expect(rows.total).toBe(5);
    expect(rows.keys).toEqual(expect.arrayContaining(viewOnlyKeys));
    expect(rows.keys.some((key) => partnersPrivateKeys.includes(key))).toBe(false);
  });

  it('gives a household viewer nothing to review', async () => {
    const { viewer } = await household();

    expect(await summary(viewer)).toEqual(expect.objectContaining({ count: 0, totalAbs: 0 }));
    expect(await inbox(viewer, 100)).toEqual({ firstPage: [], keys: [], total: 0 });
  });

  it('leaves out the rows of an account whose write share was removed', async () => {
    const { owner, partner, partnersReviewable } = await household();
    const em = db.em();
    const formerlyWritable = await addAccount(em, owner, { isPrivate: true, name: 'Owner travel card' });
    const share = await addShare(em, owner, formerlyWritable, partner, 'write');
    share.deletedAt = new Date();
    await em.flush();
    await addTransaction(em, owner, { account: formerlyWritable, amount: -60, date: march(25), status: 'BOOKED' });

    expect((await summary(partner)).count).toBe(partnersReviewable.length);
    expect((await inbox(partner, 100)).keys).toEqual(partnersReviewable);
  });

  it('never counts another household\'s rows', async () => {
    const { neighbour } = await household();

    expect(await summary(neighbour.appuser)).toEqual(expect.objectContaining({ count: 1, totalAbs: 500 }));
    expect((await inbox(neighbour.appuser, 100)).total).toBe(1);
  });

  it('marks reviewed by the inbox\'s filter exactly the rows the inbox lists', async () => {
    const { partner, viewOnlyKeys } = await household();

    await http.as(partner).patch('/v1/account/transaction').send({ filter: { excludeTransfers: true, unreviewedOnly: true }, reviewed: true }).expect(200);

    expect((await summary(partner)).count).toBe(0);
    const viewOnlyRows = await db.em().find(Transaction, { transactionKey: { $in: viewOnlyKeys } }, { filters: false });
    expect(viewOnlyRows.map((row) => row.reviewed)).toEqual([false, false, false]);
  });
});
