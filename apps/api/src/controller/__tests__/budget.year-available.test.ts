import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, type BudgetLine, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Category } from '@entity/Category';
import budgetRoutes from '@route/budget';
import { Recurrency } from '@utils/budget';

interface CategoryRow {
  category_adjustment: number;
  category_amount: number;
  category_available: number;
  category_budgeted_amount: number;
  category_rolled_over: number;
  category_rollover_incomplete: boolean;
  child_category_name: null | string;
}
interface YearBody { budget: { categories: CategoryRow[] }; rolloverComplete: boolean }

const EVERY_MONTH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/*
 * A budget's year may spend its plans, the adjustments of its months, and what its first month
 * carries in from the year before. What the months carry to each other is already in the year. With
 * rollover on all year and overspending carried, the year has left what its last month has left.
 */
describe('what a budget year may spend', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  let household: Household;
  let travel: Category;
  beforeEach(async () => {
    household = await seedHousehold(db.em());
    travel = await addCategory(db.em(), household, 'Travel', await addCategory(db.em(), household, 'Fun'));
  });

  async function setup(lines: Partial<BudgetLine>[], options: { rolloverCarriesOverspend?: boolean } = {}) {
    const { budget } = await addBudget(db.em(), household, {
      lines: lines.map((line) => ({ accounts: [household.account], amount: 50, category: travel, rolloverEnabled: true, year: 2025, ...line })), ...options,
    });
    const get = async (path: string, user = household.appuser) => (await http.as(user).get(`/v1/budget/${budget.budgetKey}/${path}`).expect(200)).body as YearBody;
    const read = async (path: string) => {
      const body = await get(path);
      const parent = body.budget.categories.find((row) => row.child_category_name == null)!;
      const child = body.budget.categories.find((row) => row.child_category_name === 'Travel')!;
      const figures = ({ category_adjustment, category_amount, category_available, category_rolled_over }: CategoryRow) =>
        ({ adjustment: category_adjustment, carriedIn: category_rolled_over, left: category_available - category_amount, maySpend: category_available });
      // A parent is its subcategories.
      expect(figures(parent)).toEqual(figures(child));
      return { ...figures(child), complete: body.rolloverComplete, incomplete: child.category_rollover_incomplete, plan: child.category_budgeted_amount };
    };
    return { budget, get, read };
  }
  const spend = (amount: number, month: number, year = 2025) =>
    addTransaction(db.em(), household, { amount: -amount, category: travel, date: new Date(Date.UTC(year, month - 1, 10, 12)), status: 'BOOKED' });

  it('counts an adjustment: 50 planned, 400 added and 90 spent leave 360', async () => {
    const { read } = await setup([{ adjustment: 400, months: [1] }]);
    await spend(90, 1);

    expect(await read('2025')).toMatchObject({ adjustment: 400, carriedIn: 0, left: 360, maySpend: 450, plan: 50 });
  });

  it('agrees with its last month when money carried in from the year before is taken out', async () => {
    const { read } = await setup([{ amount: 400, months: [12], year: 2024 }, { adjustment: -300, months: [1] }, { months: EVERY_MONTH.slice(1) }]);
    for (const month of EVERY_MONTH) await spend(50, month);

    expect(await read('2025')).toMatchObject({ adjustment: -300, carriedIn: 400, left: 100, maySpend: 700, plan: 600 });
    expect((await read('2025/12')).left).toBe(100);
  });

  it('gives nothing extra for an adjustment that cancels an overspend carried in', async () => {
    const { read } = await setup([{ months: [12], year: 2024 }, { adjustment: 40, months: [1] }, { months: EVERY_MONTH.slice(1) }]);
    await spend(90, 12, 2024);

    expect(await read('2025')).toMatchObject({ adjustment: 40, carriedIn: -40, maySpend: 600, plan: 600 });
  });

  it('lowers what the year may spend by an adjustment that takes out', async () => {
    const { read } = await setup([{ months: [1] }, { adjustment: -60, months: [2] }]);

    expect(await read('2025')).toMatchObject({ adjustment: -60, left: 40, maySpend: 40, plan: 100 });
  });

  it('measures the year to date the same way, without the adjustments of later months', async () => {
    const { read } = await setup([{ amount: 400, months: [12], year: 2024 }, { adjustment: -300, months: [1] }, { months: [2, 3] }, { adjustment: 25, months: [4] }]);
    await spend(50, 1);

    expect(await read('2025/until/3')).toMatchObject({ adjustment: -300, carriedIn: 400, left: 200, maySpend: 250, plan: 150 });
    expect(await read('2025/until/4')).toMatchObject({ adjustment: -275, maySpend: 325, plan: 200 });
  });

  it('carries no overspend in when the budget does not carry it', async () => {
    const { read } = await setup([{ months: [12], year: 2024 }, {}], { rolloverCarriesOverspend: false });
    await spend(90, 12, 2024);

    expect(await read('2025')).toMatchObject({ carriedIn: 0, maySpend: 600 });
  });

  it.each([
    ['the year before', [{ months: [12], rolloverEnabled: false, year: 2024 }, {}]],
    ['its first month', [{ months: [12], year: 2024 }, { months: [1], rolloverEnabled: false }, { months: EVERY_MONTH.slice(1) }]],
    ['every month', [{ months: [12], rolloverEnabled: false, year: 2024 }, { rolloverEnabled: false }]],
  ])('is the plan alone with rollover off in %s', async (_where, lines) => {
    const { read } = await setup(lines);

    expect(await read('2025')).toMatchObject({ adjustment: 0, carriedIn: 0, maySpend: 600, plan: 600 });
  });

  it('spreads a plan entered by the year over the months it covers', async () => {
    const { read } = await setup([{ adjustment: 30, amount: 600, recurrency: Recurrency.ANNUALLY }].map((line) => ({ ...line, months: [1, 2, 3] })));

    // Three months of 50, and 30 added in each.
    expect(await read('2025')).toMatchObject({ adjustment: 90, maySpend: 240 });
  });

  it('says when the amount carried in rests on spending with no rate', async () => {
    const { budget, read } = await setup([{ months: [12], year: 2024 }, {}]);
    expect(await read('2025')).toMatchObject({ complete: true, incomplete: false });

    const em = db.em();
    const currency = await currencyFor(em, 'USD');
    const partner = await addPartner(em, household, { currency });
    const account = await addAccount(em, household, { currency, owner: partner });
    for (const row of await budgetRows(em, budget.budgetKey)) row.accounts.add(account);
    await em.flush();
    await addTransaction(em, household, { account, amount: -5, appuser: partner, category: travel, currency, date: new Date('2024-12-10T12:00:00Z'), status: 'BOOKED' });

    expect(await read('2025')).toMatchObject({ carriedIn: 50, complete: false, incomplete: true });
  });

  it('carries in only what its own household spent the year before', async () => {
    const { budget, read } = await setup([{ months: [12], year: 2024 }, {}]);
    const other = await seedHousehold(db.em());
    await addTransaction(db.em(), other, { amount: -30, category: travel, date: new Date('2024-12-10T12:00:00Z'), status: 'BOOKED' });

    expect((await read('2025')).carriedIn).toBe(50);
    await http.as(other.appuser).get(`/v1/budget/${budget.budgetKey}/2025`).expect(404);
    await http.as(other.appuser).get(`/v1/budget/${budget.budgetKey}/2025/until/3`).expect(404);
  });
});
