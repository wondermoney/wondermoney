import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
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
  parent_category_name: string;
}

/*
 * Closing an account ends its future in the budget, not its past: what it spent in the months it
 * was linked to stays spent, and so does what those months carry into the next one.
 */
describe('budget months that counted an account that is now closed', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const on = (year: number, month: number, day = 10) => new Date(Date.UTC(year, month - 1, day, 12));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // October 2025 is the current budget month, so `/full` reads it.
    vi.setSystemTime(new Date('2025-10-15T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const food = await addCategory(em, household, 'Food');
    const groceries = await addCategory(em, household, 'Groceries', food);
    const { budget } = await addBudget(em, household, {
      lines: [{ accounts: [household.account, card], amount: 100, category: groceries, months: [9, 10], rolloverEnabled: true, year: 2025 }],
    });
    // September spends 80 of 100 on the card, October 30 so far.
    await addTransaction(em, household, { account: card, amount: -80, category: groceries, date: on(2025, 9), status: 'BOOKED' });
    await addTransaction(em, household, { account: card, amount: -30, category: groceries, date: on(2025, 10, 3), status: 'BOOKED' });
    const closeCard = async () => {
      card.closed = true;
      await em.flush();
    };
    return { budget, closeCard, household };
  }

  const groceriesOf = (categories: CategoryRow[]) => {
    const found = categories.find((category) => category.child_category_name === 'Groceries' && category.parent_category_name === 'Food');
    if (!found) throw new Error('No Groceries row');
    return found;
  };

  async function get(household: Household, path: string) {
    const response = await http.as(household.appuser).get(path);
    expect(response.status).toBe(200);
    return response.body as { budget: { categories: CategoryRow[] }; budgets: { budgetKey: number; categories: CategoryRow[] }[] };
  }

  async function views(household: Household, budget: Budget) {
    const full = (await get(household, '/v1/budget/full')).budgets.find((entry) => entry.budgetKey === budget.budgetKey);
    if (!full) throw new Error('The budget is not in /v1/budget/full');
    return {
      full: groceriesOf(full.categories),
      october: groceriesOf((await get(household, `/v1/budget/${budget.budgetKey}/2025/10`)).budget.categories),
      september: groceriesOf((await get(household, `/v1/budget/${budget.budgetKey}/2025/9`)).budget.categories),
      year: groceriesOf((await get(household, `/v1/budget/${budget.budgetKey}/2025`)).budget.categories),
    };
  }

  it('keeps a past month\'s spending, and the rollover it carries, when the card is closed', async () => {
    const { budget, closeCard, household } = await setup();
    const before = await views(household, budget);

    await closeCard();
    const after = await views(household, budget);

    expect(before.september).toMatchObject({ category_amount: 80, category_available: 100, category_rolled_over: 0 });
    expect(before.october).toMatchObject({ category_amount: 30, category_available: 120, category_rolled_over: 20 });
    expect(before.full).toMatchObject({ category_amount: 30, category_available: 120, category_rolled_over: 20 });
    expect(before.year).toMatchObject({ category_amount: 110 });
    expect(after).toEqual(before);
  });

  it('keeps March\'s spending and April\'s rollover when the card is closed in May', async () => {
    vi.setSystemTime(new Date('2026-05-12T12:00:00Z'));
    const em = db.em();
    const household = await seedHousehold(em);
    const card = await addAccount(em, household, { name: 'Card' });
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    const { budget } = await addBudget(em, household, {
      lines: [{ accounts: [household.account, card], amount: 150, category: groceries, months: [3, 4, 5, 6], rolloverEnabled: true, year: 2026 }],
    });
    await addTransaction(em, household, { account: card, amount: -100, category: groceries, date: on(2026, 3), status: 'BOOKED' });
    const month = async (number: number) => groceriesOf((await get(household, `/v1/budget/${budget.budgetKey}/2026/${number}`)).budget.categories);
    const pastMonths = async () => ({ april: await month(4), march: await month(3) });
    const before = await pastMonths();

    card.closed = true;
    await em.flush();
    const after = await pastMonths();

    expect(before.march).toMatchObject({ category_amount: 100, category_available: 150, category_rolled_over: 0 });
    expect(before.april).toMatchObject({ category_amount: 0, category_available: 200, category_rolled_over: 50 });
    expect(after).toEqual(before);
  });
});
