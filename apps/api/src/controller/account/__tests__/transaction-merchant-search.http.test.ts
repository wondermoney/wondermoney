import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addMerchant, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import accountRoutes from '@route/account';

/*
 * `merchantSearch` finds transactions by part of their merchant's name, over every row the list
 * matches and not only a loaded page, ignoring case and accents, as the merchant search does.
 */
describe('searching the transaction list by merchant name', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes);

  async function setUp() {
    const em = db.em();
    const household = await seedHousehold(em);
    const shop = await addMerchant(em, household, 'Corner shop');
    const cafe = await addMerchant(em, household, 'Café Central');
    const percent = await addMerchant(em, household, '100% Fitness');
    // More recent rows than one page holds, so the matches are only on later pages.
    for (let day = 0; day < 120; day += 1) await addTransaction(em, household, { amount: -5, date: new Date(Date.UTC(2026, 6, 30, 12) - day * 3_600_000), merchant: shop, status: 'BOOKED' });
    const coffee = await addTransaction(em, household, { amount: -3, date: new Date('2026-01-05T12:00:00Z'), merchant: cafe, status: 'BOOKED' });
    const gym = await addTransaction(em, household, { amount: -30, date: new Date('2026-01-04T12:00:00Z'), merchant: percent, status: 'BOOKED' });
    const unnamed = await addTransaction(em, household, { amount: -9, date: new Date('2026-01-03T12:00:00Z'), status: 'BOOKED' });
    await em.flush();
    return { coffee, gym, household, unnamed };
  }

  const keysOf = (body: unknown) => (body as { transactions: { transactionKey: number }[] }).transactions.map((row) => row.transactionKey);

  it('finds a merchant beyond the first page, ignoring case and accents', async () => {
    const { coffee, household } = await setUp();

    const body = (await accounts.as(household.appuser).get('/v1/account/transaction?merchantSearch=CAFE').expect(200)).body as { total: number };

    expect(keysOf(body)).toEqual([coffee.transactionKey]);
    expect(body.total).toBe(1);
  });

  it('on one account\'s list too', async () => {
    const { coffee, household } = await setUp();

    const body = (await accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/transaction?merchantSearch=central`).expect(200)).body;

    expect(keysOf(body)).toEqual([coffee.transactionKey]);
  });

  it('reads the text literally, never as a pattern', async () => {
    const { gym, household } = await setUp();

    expect(keysOf((await accounts.as(household.appuser).get('/v1/account/transaction?merchantSearch=%25').expect(200)).body)).toEqual([gym.transactionKey]);
    expect(keysOf((await accounts.as(household.appuser).get('/v1/account/transaction?merchantSearch=_').expect(200)).body)).toEqual([]);
  });

  it('acts on exactly the rows it lists in a change to every matching row', async () => {
    const { coffee, household } = await setUp();

    await accounts.as(household.appuser).patch('/v1/account/transaction').send({ filter: { merchantSearch: 'café' }, reviewed: true }).expect(200);

    const unreviewed = (await accounts.as(household.appuser).get('/v1/account/transaction?unreviewedOnly=true&limit=500').expect(200)).body as { total: number };
    expect(unreviewed.total).toBe(122);
    expect(keysOf(unreviewed)).not.toContain(coffee.transactionKey);
  });
});
