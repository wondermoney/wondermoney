import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import accountRoutes from '@route/account';

/*
 * An account can be stored with a blank name (a bank that sent none, an old import). The metrics
 * send it with no name, as the account reads do, so the clients show their "unknown" label instead
 * of an empty one.
 */
describe('account metrics, an account stored with a blank name', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  async function householdWithUnnamedAccount() {
    const em = db.em();
    const household = await seedHousehold(em);
    const unnamed = await addAccount(em, household, { name: '   ' });
    return { household, unnamed };
  }

  it('sends it with no name among the household\'s metrics', async () => {
    const { household, unnamed } = await householdWithUnnamedAccount();

    const response = await http.as(household.appuser).get('/v1/account/metrics');

    expect(response.status).toBe(200);
    const names = Object.fromEntries((response.body.metrics as { accountKey: number; accountName: null | string }[]).map((row) => [row.accountKey, row.accountName]));
    expect(names).toEqual({ [household.account.accountKey]: household.account.accountName, [unnamed.accountKey]: null });
  });

  it('sends it with no name in its own metrics', async () => {
    const { household, unnamed } = await householdWithUnnamedAccount();

    const response = await http.as(household.appuser).get(`/v1/account/${unnamed.accountKey}/metrics`);

    expect(response.status).toBe(200);
    expect(response.body.metrics).toEqual([expect.objectContaining({ accountKey: unnamed.accountKey, accountName: null })]);
  });

  it('includes older transactions in the unbounded All Time timeframe', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: 80, date: new Date('2026-01-19T13:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -30, date: new Date('2026-06-15T13:00:00Z'), status: 'BOOKED' });

    const response = await http.as(household.appuser).get('/v1/account/metrics')
      .query({ timezone: 'UTC', toDate: '2026-06-30T23:59:59.999Z' }).expect(200);

    expect(response.body.metrics).toMatchObject([{ inflowCurrentPeriod: 80, outflowCurrentPeriod: 30, transactionCountPastPeriod: 0 }]);
  });

  it('compares adjacent periods of equal calendar length across a DST change', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: 10, date: new Date('2026-03-06T14:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: 20, date: new Date('2026-03-07T23:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: 40, date: new Date('2026-03-08T00:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: 90, date: new Date('2026-03-06T00:15:00Z'), status: 'BOOKED' });

    const response = await http.as(household.appuser).get('/v1/account/metrics')
      .query({ fromDate: '2026-03-08T05:00:00Z', timezone: 'America/New_York', toDate: '2026-03-10T03:59:59.999Z' }).expect(200);

    expect(response.body.metrics).toMatchObject([{ inflowCurrentPeriod: 40, inflowPastPeriod: 30, transactionCountCurrentPeriod: 1, transactionCountPastPeriod: 2 }]);
  });
});
