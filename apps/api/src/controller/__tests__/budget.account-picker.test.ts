import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Budget } from '@entity/Budget';
import budgetRoutes from '@route/budget';

interface CategoryRow {
  category_amount: number;
  category_available?: number;
  category_rolled_over?: number;
  child_category_name: null | string;
}

/*
 * The budget's account picker changes which accounts count from the current budget month on. The
 * months before it keep the accounts they counted, so their spending and what they roll over stay.
 */
describe('the budget account picker', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const on = (year: number, month: number, day = 10) => new Date(Date.UTC(year, month - 1, day, 12));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // October 2025 is the current budget month of a budget whose months start on the 1st.
    vi.setSystemTime(new Date('2025-10-15T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup(input: { periodStartDay?: number } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    const { budget } = await addBudget(em, household, {
      lines: [{ accounts: [household.account, card], amount: 100, category: groceries, months: [8, 9, 10, 11], rolloverEnabled: true, year: 2025 }],
      periodStartDay: input.periodStartDay,
    });
    // August spends 80 of 100 on the card, so September starts with 20 rolled over.
    await addTransaction(em, household, { account: card, amount: -80, category: groceries, date: on(2025, 8), status: 'BOOKED' });
    return { budget, card, em, household };
  }

  async function month(household: Household, budget: Budget, number: number) {
    const response = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/2025/${number}`);
    expect(response.status).toBe(200);
    const row = (response.body as { budget: { categories: CategoryRow[] } }).budget.categories.find((category) => category.child_category_name === 'Groceries');
    if (!row) throw new Error('No Groceries row');
    return row;
  }

  async function linkedByMonth(budget: Budget) {
    const rows = await budgetRows(db.em().fork(), budget.budgetKey);
    return Object.fromEntries(rows.map((row) => [row.month, row.accounts.getItems().map((account) => account.accountName).sort()]));
  }

  const pick = (household: Household, budget: Budget, accountKeys: number[]) =>
    http.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/accounts`).send({ accountKeys });

  it('changes the accounts from the current month on and leaves the past months as they were', async () => {
    const { budget, household } = await setup();
    const before = { august: await month(household, budget, 8), september: await month(household, budget, 9) };

    const response = await pick(household, budget, [household.account.accountKey]);

    expect(response.status).toBe(200);
    const accountName = household.account.accountName;
    expect(await linkedByMonth(budget)).toEqual({ 8: ['Card', accountName].sort(), 9: ['Card', accountName].sort(), 10: [accountName], 11: [accountName] });
    expect(before.august).toMatchObject({ category_amount: 80, category_available: 100 });
    expect(before.september).toMatchObject({ category_rolled_over: 20 });
    expect({ august: await month(household, budget, 8), september: await month(household, budget, 9) }).toEqual(before);
    const picker = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/accounts`);
    expect(picker.body).toEqual({ accounts: [{ accountKey: household.account.accountKey, accountName }] });
  });

  it('reads the current month from the budget\'s start day', async () => {
    // From 25 October, a budget whose months start on the 25th is in its November.
    vi.setSystemTime(new Date('2025-10-26T12:00:00Z'));
    const { budget, household } = await setup({ periodStartDay: 25 });

    await pick(household, budget, [household.account.accountKey]);

    const linked = await linkedByMonth(budget);
    expect(linked[10]).toEqual(['Card', household.account.accountName].sort());
    expect(linked[11]).toEqual([household.account.accountName]);
  });

  it('saves a selection that keeps a closed account it already counts', async () => {
    const { budget, card, em, household } = await setup();
    card.closed = true;
    await em.flush();

    const response = await pick(household, budget, [household.account.accountKey, card.accountKey]);

    expect(response.status).toBe(200);
    expect((await linkedByMonth(budget))[10]).toEqual(['Card', household.account.accountName].sort());
  });

  it('refuses to add a closed account the budget does not count', async () => {
    const { budget, em, household } = await setup();
    const old = await addAccount(em, household, { name: 'Old savings' });
    old.closed = true;
    await em.flush();

    const response = await pick(household, budget, [household.account.accountKey, old.accountKey]);

    expect(response.status).toBe(400);
    expect((await linkedByMonth(budget))[10]).toEqual(['Card', household.account.accountName].sort());
  });
});
