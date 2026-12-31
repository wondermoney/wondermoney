import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import netWorthRoutes from '@route/net-worth';

/*
 * The trend on the phone's Home closes its months on the calendar the app names, as the net worth
 * report does. App versions that name none keep their UTC months.
 */
describe('net worth history over HTTP', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/net-worth', netWorthRoutes);

  afterEach(() => {
    vi.useRealTimers();
  });

  async function trend(payment: string, query: Record<string, string>) {
    vi.useFakeTimers({ now: new Date('2026-09-15T10:30:00Z'), toFake: ['Date'] });
    const em = db.em();
    const seeded = await seedHousehold(em);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 600, "opening_balance" = 1000, "opening_balance_date" = ? where "account_key" = ?',
      ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', seeded.account.accountKey],
    );
    await addTransaction(em, seeded, { amount: -400, appuserCurrencyBalance: 600, date: new Date(payment), status: 'BOOKED' });
    const { body } = await http.as(seeded.appuser).get('/v1/net-worth/history').query({ months: '3', ...query }).expect(200);
    return Object.fromEntries((body.points as { date: string; totalNetWorth: number }[]).map((point) => [point.date, point.totalNetWorth]));
  }

  it.each([
    // Lisbon changed clocks on 29 March. Santiago skipped midnight on 6 September.
    ['Europe/Lisbon', '2026-03-29', '2026-03-30'],
    ['America/Santiago', '2026-09-05', '2026-09-06'],
  ])('keeps date-only entries on their own days through a clock change in %s', async (timezone, first, second) => {
    vi.useFakeTimers({ now: new Date(`${second}T12:00:00Z`).getTime() + 7 * 86_400_000, toFake: ['Date'] });
    const em = db.em();
    const seeded = await seedHousehold(em);
    await em.getConnection().execute('update "account" set "created_at" = ? where "account_key" = ?', ['2026-01-01', seeded.account.accountKey]);
    await addTransaction(em, seeded, { amount: 100, appuserCurrencyBalance: 100, date: new Date(first), status: 'BOOKED' });
    await addTransaction(em, seeded, { amount: -40, appuserCurrencyBalance: 60, date: new Date(second), status: 'BOOKED' });

    const { body } = await http.as(seeded.appuser).get('/v1/net-worth/history').query({ months: '3', timezone }).expect(200);
    expect(body.points).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountsTotal: 100, date: first }),
      expect.objectContaining({ accountsTotal: 60, date: second }),
    ]));
  });

  it('starts with the first account the person can see, so its opening balance is not a gain on months before it', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-15T10:30:00Z'), toFake: ['Date'] });
    const em = db.em();
    const seeded = await seedHousehold(em);
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "appuser_currency_balance" = 1280, "opening_balance" = 1280, "opening_balance_date" = ? where "account_key" = ?',
      ['2026-09-10T00:00:00Z', '2026-09-10T00:00:00Z', seeded.account.accountKey],
    );
    const hidden = await addAccount(em, seeded, { isPrivate: true, owner: await addPartner(em, seeded) });
    await em.getConnection().execute('update "account" set "created_at" = ? where "account_key" = ?', ['2026-01-01', hidden.accountKey]);
    const { body } = await http.as(seeded.appuser).get('/v1/net-worth/history').query({ months: '12', timezone: 'UTC' }).expect(200);
    expect(body.points).not.toHaveLength(0);
    expect((body.points as { date: string; totalNetWorth: number }[]).every((point) => point.date >= '2026-09-10' && point.totalNetWorth === 1280)).toBe(true);
  });

  it('only adds days visible to the requesting member', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-15T10:30:00Z'), toFake: ['Date'] });
    const em = db.em();
    const ours = await seedHousehold(em);
    const theirs = await seedHousehold(em);
    await em.getConnection().execute('update "account" set "created_at" = ? where "account_key" = ?', ['2026-01-01', ours.account.accountKey]);
    const privateAccount = await addAccount(em, ours, { isPrivate: true, owner: await addPartner(em, ours) });
    const entry = { amount: 1, appuserCurrencyBalance: 1, status: 'BOOKED' } as const;
    await addTransaction(em, ours, { ...entry, date: new Date('2026-09-01') });
    await addTransaction(em, ours, { ...entry, date: new Date('2026-09-02'), hidden: true });
    await addTransaction(em, ours, { ...entry, account: privateAccount, date: new Date('2026-09-03') });
    await addTransaction(em, theirs, { ...entry, date: new Date('2026-09-04') });

    const { body } = await http.as(ours.appuser).get('/v1/net-worth/history').query({ months: '3', timezone: 'UTC' }).expect(200);
    expect((body.points as { date: string }[]).map((point) => point.date)).toEqual(['2026-07-31', '2026-08-31', '2026-09-01', '2026-09-15']);
  });

  it.each([
    ['Pacific/Honolulu', '2026-08-01T06:00:00Z', 600],
    ['Pacific/Honolulu', '2026-08-01T10:00:00Z', 1000],
    ['UTC', '2026-07-31T23:59:00Z', 600],
    ['UTC', '2026-08-01T00:01:00Z', 1000],
    ['Europe/Lisbon', '2026-07-31T22:59:00Z', 600],
    ['Europe/Lisbon', '2026-07-31T23:00:00Z', 1000],
    ['Pacific/Tongatapu', '2026-07-31T10:59:00Z', 600],
    ['Pacific/Tongatapu', '2026-07-31T11:00:00Z', 1000],
  ])('closes July on the calendar of %s for a payment at %s', async (timezone, payment, july) => {
    expect(await trend(payment, { timezone })).toMatchObject({ '2026-07-31': july, '2026-08-31': 600, '2026-09-15': 600 });
  });

  it.each([['2026-07-31T23:00:00Z', 600], ['2026-08-01T06:00:00Z', 1000]])('closes July in UTC for an app that names no time zone, for a payment at %s', async (payment, july) => {
    expect(await trend(payment, {})).toMatchObject({ '2026-07-31': july, '2026-08-31': 600, '2026-09-15': 600 });
  });

  it.each(['Pacific/Honolulu', 'UTC', 'Pacific/Tongatapu'])('ends on the day asked for in %s', async (timezone) => {
    const points = await trend('2026-07-10T00:00:00Z', { timezone, toDate: '2026-08-20' });

    expect(Object.keys(points).at(-1)).toBe('2026-08-20');
  });
});
