import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import budgetRoutes from '@route/budget';

/*
 * Removing a category from a budget removes it from this budget month on. The months before keep
 * what was planned and spent, unless the caller asks for those to go too
 * (`deletePreviousMonths=true`). Web and mobile send `deletePreviousMonths=false`.
 */
describe('removing a category from a budget', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const year = new Date().getFullYear();

  async function setUp() {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    // Last year's months are always before today's, whatever the date the test runs on.
    const { budget } = await addBudget(em, household, {
      lines: [
        { accounts: [household.account], amount: 100, category: groceries, year: year - 1 },
        { accounts: [household.account], amount: 100, category: groceries, year },
      ],
    });
    return { budget, groceries, household };
  }

  const yearsLeft = async (budgetKey: number) => (await budgetRows(db.em().fork(), budgetKey)).map((row) => row.year);

  it.each([['?deletePreviousMonths=false'], ['?deletePreviousMonths=0'], ['']])('keeps the months before this one (%s)', async (query) => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}${query}`).expect(200);

    const left = await yearsLeft(budget.budgetKey);
    expect(left.filter((rowYear) => rowYear === year - 1)).toHaveLength(12);
    expect(left.filter((rowYear) => rowYear === year).length).toBeLessThan(12);
  });

  it('removes every month when asked to', async () => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=true`).expect(200);

    expect(await yearsLeft(budget.budgetKey)).toEqual([]);
  });

  it('refuses a value that is not a switch', async () => {
    const { budget, groceries, household } = await setUp();

    await http.as(household.appuser).delete(`/v1/budget/${budget.budgetKey}/category/${groceries.categoryKey}?deletePreviousMonths=maybe`).expect(400);

    expect(await yearsLeft(budget.budgetKey)).toHaveLength(24);
  });
});
