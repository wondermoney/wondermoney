import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Budget } from '@entity/Budget';
import { Category } from '@entity/Category';
import budgetRoutes from '@route/budget';
import { Recurrency } from '@utils/budget';

interface CategoryRow {
  category_amount: number | string;
  category_budgeted_amount: number | string;
  category_recurrency: null | string;
  child_category_name: null | string;
  parent_category_name: string;
}

let sequence = 0;

/*
 * A parent category's row in a budget adds up its subcategories' rows of that budget: what was
 * spent in them and what they budget. Rows other budgets store, including another household's
 * rows on a system category both households share, never change it.
 */
describe('budget parent-category totals', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-20T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A system category (no household), as the seeders store them: every household sees it. */
  async function systemCategory(em: EntityManager, name: string, parent?: Category) {
    const category = em.create(Category, { bgColor: '#000', isSystemCategory: true, name, parentCategory: parent, textColor: '#fff' }, { partial: true });
    await em.flush();
    return category;
  }

  /** A household budgeting 300 and 200 a month on two system subcategories, having spent 100 and 50 in July. */
  async function setup() {
    const em = db.em();
    const suffix = ++sequence;
    const parent = await systemCategory(em, `Shared group ${suffix}`);
    const first = await systemCategory(em, `Shared first ${suffix}`, parent);
    const second = await systemCategory(em, `Shared second ${suffix}`, parent);
    const ours = await seedHousehold(em);
    const { budget } = await addBudget(em, ours, {
      lines: [
        { accounts: [ours.account], amount: 300, category: first, recurrency: Recurrency.MONTHLY, year: 2026 },
        { accounts: [ours.account], amount: 200, category: second, recurrency: Recurrency.MONTHLY, year: 2026 },
      ],
    });
    await addTransaction(em, ours, { amount: -100, category: first, date: new Date('2026-07-10T00:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, ours, { amount: -50, category: second, date: new Date('2026-07-12T00:00:00Z'), status: 'BOOKED' });
    return { budget, em, first, ours, parent, second };
  }

  /** Another household storing rows on the shared parent category itself, in a budget of its own. */
  async function anotherHouseholdBudgetsTheParent(em: EntityManager, parent: Category) {
    const theirs = await seedHousehold(em);
    await addBudget(em, theirs, { lines: [{ accounts: [theirs.account], amount: 1, category: parent, year: 2026 }], name: 'Theirs' });
    await addBudget(em, theirs, { lines: [{ amount: 5, category: parent, year: 2027 }], name: 'Theirs next year' });
  }

  const numbers = (row: CategoryRow | undefined) => row && { budgeted: Number(row.category_budgeted_amount), spent: Number(row.category_amount) };
  const parentRow = (rows: CategoryRow[], parent: Category) => numbers(rows.find((row) => row.child_category_name === null && row.parent_category_name === parent.name));
  const childRow = (rows: CategoryRow[], child: Category) => numbers(rows.find((row) => row.child_category_name === child.name));

  async function monthRows(household: Household, budget: Budget) {
    const response = await http.as(household.appuser).get('/v1/budget/full');
    expect(response.status).toBe(200);
    const budgets = (response.body as { budgets: { budgetKey: number; categories: CategoryRow[] }[] }).budgets;
    return budgets.find((item) => item.budgetKey === budget.budgetKey)!.categories;
  }

  async function yearRows(household: Household, budget: Budget) {
    const response = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/2026`);
    expect(response.status).toBe(200);
    return (response.body as { budget: { categories: CategoryRow[] } }).budget.categories;
  }

  it('adds up the month\'s subcategory rows into the parent row', async () => {
    const { budget, first, ours, parent, second } = await setup();

    const rows = await monthRows(ours, budget);

    expect(childRow(rows, first)).toEqual({ budgeted: 300, spent: 100 });
    expect(childRow(rows, second)).toEqual({ budgeted: 200, spent: 50 });
    expect(parentRow(rows, parent)).toEqual({ budgeted: 500, spent: 150 });
  });

  it('keeps the month\'s parent row when another household budgets the shared parent category', async () => {
    const { budget, em, ours, parent } = await setup();
    await anotherHouseholdBudgetsTheParent(em, parent);

    expect(parentRow(await monthRows(ours, budget), parent)).toEqual({ budgeted: 500, spent: 150 });
  });

  it('adds up the year\'s subcategory rows into the parent row', async () => {
    const { budget, first, ours, parent, second } = await setup();

    const rows = await yearRows(ours, budget);

    expect(childRow(rows, first)).toEqual({ budgeted: 3600, spent: 100 });
    expect(childRow(rows, second)).toEqual({ budgeted: 2400, spent: 50 });
    expect(parentRow(rows, parent)).toEqual({ budgeted: 6000, spent: 150 });
  });

  it('returns one annual category row when its recurrence changed during the year', async () => {
    const { em, first, ours } = await setup();
    const { budget } = await addBudget(em, ours, {
      lines: [
        { amount: 80, category: first, months: [1], recurrency: Recurrency.MONTHLY, year: 2026 },
        { amount: 600, category: first, months: [2], recurrency: Recurrency.ANNUALLY, year: 2026 },
      ],
      name: 'Mixed recurrence',
    });

    const rows = (await yearRows(ours, budget)).filter((row) => row.child_category_name === first.name);

    expect(rows.map((row) => ({ amount: Number(row.category_budgeted_amount), recurrence: row.category_recurrency }))).toEqual([
      { amount: 130, recurrence: 'MONTHLY' },
    ]);
  });

  it('keeps unlinked months out of the annual spending total', async () => {
    const { em, first, ours } = await setup();
    const { budget } = await addBudget(em, ours, {
      lines: [
        { accounts: [ours.account], amount: 200, category: first, months: [1], recurrency: Recurrency.MONTHLY, year: 2026 },
        { accounts: [], amount: 200, category: first, months: [2], recurrency: Recurrency.MONTHLY, year: 2026 },
      ],
      name: 'Changing accounts',
    });
    await addTransaction(em, ours, { amount: -21, category: first, date: new Date('2026-01-10T00:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, ours, { amount: -99, category: first, date: new Date('2026-02-10T00:00:00Z'), status: 'BOOKED' });

    expect(childRow(await yearRows(ours, budget), first)).toEqual({ budgeted: 400, spent: 21 });
  });

  it('keeps the year\'s parent row when another household budgets the shared parent category', async () => {
    const { budget, em, ours, parent } = await setup();
    await anotherHouseholdBudgetsTheParent(em, parent);

    expect(parentRow(await yearRows(ours, budget), parent)).toEqual({ budgeted: 6000, spent: 150 });
  });

  describe('adding a category to a budget', () => {
    it('adds a subcategory for every month of the year', async () => {
      const { em, ours } = await setup();
      const fresh = await systemCategory(em, `Shared fresh child ${++sequence}`, await systemCategory(em, `Shared fresh group ${sequence}`));
      const { budget } = await addBudget(em, ours, { lines: [], name: 'Spare' });

      const response = await http.as(ours.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 40, categoryKey: fresh.categoryKey });

      expect(response.status).toBe(201);
      expect((await budgetRows(db.em(), budget.budgetKey)).map((row) => row.categoryKey.categoryKey)).toEqual(Array.from({ length: 12 }, () => fresh.categoryKey));
    });

    it('refuses a system parent category as a category it does not know, storing nothing', async () => {
      const { em, ours, parent } = await setup();
      const { budget } = await addBudget(em, ours, { lines: [], name: 'Spare' });

      const response = await http.as(ours.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 40, categoryKey: parent.categoryKey });

      expect(response.status).toBe(404);
      await expect(budgetRows(db.em(), budget.budgetKey)).resolves.toEqual([]);
    });

    it('refuses the household\'s own top-level category, storing nothing', async () => {
      const { em, ours } = await setup();
      const group = await addCategory(em, ours, 'Own group');
      await addCategory(em, ours, 'Own child', group);
      const { budget } = await addBudget(em, ours, { lines: [], name: 'Spare' });

      const response = await http.as(ours.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 40, categoryKey: group.categoryKey });

      expect(response.status).toBe(404);
      await expect(budgetRows(db.em(), budget.budgetKey)).resolves.toEqual([]);
    });
  });
});
