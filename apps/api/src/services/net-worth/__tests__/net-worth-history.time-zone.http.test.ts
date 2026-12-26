import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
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
