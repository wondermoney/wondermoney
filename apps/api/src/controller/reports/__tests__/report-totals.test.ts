import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import reportRoutes from '@route/reports';

interface ReportBody { data: { expenses?: number; totalAmount?: number }[]; totals: { expenses?: number; income?: number; net?: number; totalAmount?: number } }

/*
 * The cash flow report rounds each month and the category reports each category. Their totals are
 * worked out from the amounts before rounding, so they are the same whatever the rows add up to.
 * The amounts are 1.4 of the currency's smallest, as converted amounts can be.
 */
describe('the totals of reports over the same transactions', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const reports = tenantHttp('/v1/reports', reportRoutes);

  async function household(code: string, unit: number) {
    const em = db.em();
    const owner = await seedHousehold(em);
    const currency = await currencyFor(em, code);
    owner.appuser.currencyKey = currency;
    owner.account.currencyKey = currency;
    const book = async (units: number, name: string, day: string) => addTransaction(em, owner, {
      amount: Number((units * unit).toFixed(4)), category: await addCategory(em, owner, name), currency, date: new Date(`${day}T12:00:00Z`), status: 'BOOKED',
    });
    for (const [index, name] of ['Food', 'Rent', 'Fun', 'Travel'].entries()) await book(-1.4, name, index < 3 ? '2026-08-10' : '2026-09-10');
    await book(100.4, 'Salary', '2026-08-01');
    await book(100.4, 'Bonus', '2026-09-01');
    const get = async (report: string, period = 'fromDate=2026-08-01T00:00:00.000Z&toDate=2026-09-30T23:59:59.999Z') => {
      const response = await reports.as(owner.appuser).get(`/v1/reports/${report}?${period}&timezone=UTC`);
      expect(response.status).toBe(200);
      return response.body as ReportBody;
    };
    return { get };
  }

  it.each([
    { code: 'JPY', unit: 1 },
    { code: 'EUR', unit: 0.01 },
    { code: 'KWD', unit: 0.001 },
  ])('are the same in $code, rounded once', async ({ code, unit }) => {
    const { get } = await household(code, unit);
    const units = (value: number) => Math.round(value / unit);

    const cashflow = await get('cashflow');
    const spending = await get('spending-by-category');
    const sankey = await get('sankey');

    // 5.6 spent and 200.8 received: 6, 201 and, from 195.2, 195.
    expect(Object.values(cashflow.totals).map(units)).toEqual([6, 201, 195]);
    expect(spending.totals).toEqual({ totalAmount: cashflow.totals.expenses });
    expect(sankey.totals).toEqual({ expenses: cashflow.totals.expenses, income: cashflow.totals.income });
    // The rows still say what each month and category rounds to, and add up to 5 and 4.
    expect(cashflow.data.map((row) => units(row.expenses ?? 0))).toEqual([4, 1]);
    expect(spending.data.map((row) => units(row.totalAmount ?? 0))).toEqual([1, 1, 1, 1]);
  });

  it('are zero for a period with nothing in it', async () => {
    const { get } = await household('EUR', 0.01);
    const empty = 'fromDate=2025-01-01T00:00:00.000Z&toDate=2025-01-31T23:59:59.999Z';

    expect((await get('cashflow', empty)).totals).toEqual({ expenses: 0, income: 0, net: 0 });
    expect((await get('spending-by-category', empty)).totals).toEqual({ totalAmount: 0 });
    expect((await get('sankey', empty)).totals).toEqual({ expenses: 0, income: 0 });
  });
});
