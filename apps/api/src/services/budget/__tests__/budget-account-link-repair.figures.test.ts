import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import budgetRoutes from '@route/budget';
import { getBudgetVsActualReport } from '@service/reports/budgetVsActual.service';

import { repairBudgetAccountLinks } from '../budget-account-link-repair.service';

/*
 * The repair changes which budgets alert, never what a budget shows: the budget page and the budget
 * vs actual report already read a month on the accounts any of its rows link, so linking a row to
 * those same accounts leaves every figure as it was.
 */
describe('linking budget rows stored without accounts leaves the budget\'s figures as they were', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const NOW = new Date('2026-11-20T12:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('on the budget page and in the budget vs actual report', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household);
    const elsewhere = await addAccount(em, household);
    const food = await addCategory(em, household, 'Food', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', food, household.appuser);
    const travel = await addCategory(em, household, 'Travel', food, household.appuser);
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account, card], amount: 100, category: groceries, year: 2026 },
        { amount: 40, category: travel, year: 2026 },
      ],
    });
    await addTransaction(em, household, { amount: -95, category: groceries, date: new Date('2026-11-10T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { account: card, amount: -36, category: travel, date: new Date('2026-11-11T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { account: card, amount: -12, category: travel, date: new Date('2026-11-12T12:00:00Z'), status: 'PENDING' });
    await addTransaction(em, household, { account: elsewhere, amount: -50, category: travel, date: new Date('2026-11-13T12:00:00Z'), status: 'BOOKED' });

    const figures = async () => {
      const page = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/2026/11`);
      expect(page.status).toBe(200);
      const report = await getBudgetVsActualReport({
        filters: { fromDate: '2026-11-01T00:00:00.000Z', includePending: false, includeTransfers: false, timezone: 'UTC', toDate: '2026-11-30T23:59:59.999Z' },
        tenant: household.tenant,
        user: household.appuser,
      });
      return { page: (page.body as { budget: { categories: unknown } }).budget.categories, report: report.data };
    };

    const before = await figures();
    expect(before.report).toEqual(expect.arrayContaining([expect.objectContaining({ actual: 48, name: 'Travel' })]));

    const [repaired] = await repairBudgetAccountLinks(em.fork(), { apply: true });
    expect(repaired?.rows).toHaveLength(12);
    expect(await figures()).toEqual(before);
  });
});
