import { Client } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { NetWorthService } from '../net-worth.service';

/*
 * Net-worth history reads each account's latest running balance at every point. An EXPIRED row
 * never moved money, so a balance left on one (a row stored as booked before it was retracted) is
 * never the account's balance, and its date is not a history point.
 */
describe('net-worth history and transaction status', () => {
  const db = useTestDatabase();

  it('checks the tenant as a filter while taking the latest booking in account order', async () => {
    const em = db.em();
    const ours = await seedHousehold(em);
    const other = await seedHousehold(em);
    await em.getConnection().execute('update "account" set "created_at" = ? where "account_key" = ?', ['2026-01-01', ours.account.accountKey]);
    const entry = { account: ours.account, amount: -10, date: new Date('2026-03-20'), status: 'BOOKED' } as const;
    await addTransaction(em, ours, { ...entry, appuserCurrencyBalance: 100 });
    await addTransaction(em, ours, { ...entry, appuserCurrencyBalance: 90 });
    await addTransaction(em, ours, { ...entry, appuserCurrencyBalance: 80, status: 'EXPIRED' });
    // Even an inconsistent row pointing at our account belongs to a different tenant.
    await addTransaction(em, other, { ...entry, appuserCurrencyBalance: 500 });

    const query = vi.spyOn(Client.prototype, 'query');
    try {
      const history = await new NetWorthService().getNetWorthHistory(ours.appuser, { months: 3, toDate: new Date('2026-03-31') });
      expect(history.points.find((point) => point.date === '2026-03-31')).toMatchObject({ accountsTotal: 90 });

      // The order and filter shape let Postgres stop at the first qualifying account entry.
      const calls = query.mock.calls as unknown as [string | { text: string }][];
      const prefetch = calls.map(([sent]) => typeof sent === 'string' ? sent : sent.text).find((text) => text.includes('next_day_bookings'));
      expect(prefetch).toMatch(/and \(t\."tenant_key" = \$\d+\) is true/i);
    } finally {
      query.mockRestore();
    }
  });

  it('ignores a running balance left on an expired row', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const now = new Date();
    const lastMonth = (day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day, 12));
    const lastMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    await em.getConnection().execute('update "account" set "created_at" = ?, "appuser_currency_balance" = 100 where "account_key" = ?', [new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1)), household.account.accountKey]);
    await addTransaction(em, household, { amount: -10, appuserCurrencyBalance: 100, date: lastMonth(3), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -50, appuserCurrencyBalance: 50, date: lastMonth(8), status: 'EXPIRED' });

    const history = await new NetWorthService().getNetWorthHistory(household.appuser, { months: 3 });

    const dates = history.points.map((point) => point.date);
    expect(dates).not.toContain(lastMonth(8).toISOString().slice(0, 10));
    expect(history.points.find((point) => point.date === lastMonthEnd.toISOString().slice(0, 10))).toMatchObject({ accountsTotal: 100 });
  });
});
