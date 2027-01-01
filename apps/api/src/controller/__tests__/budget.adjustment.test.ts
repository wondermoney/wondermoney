import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, type BudgetLine, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import budgetRoutes from '@route/budget';
import { ensureBudgetYear } from '@service/budget/budget-year.service';

interface CategoryRow {
  category_adjustment: number;
  category_available: number;
  category_budgeted_amount: number;
  category_rolled_over: number;
  child_category_name: null | string;
}

/*
 * A category that rolls over can have one adjustment a month: an amount on top of its plan and of
 * what the month before left over. available = planned + carried in + adjustment. The adjustment
 * belongs to its month: later months only get what is left of it. It never changes a plan.
 */
describe('a budget category\'s adjustment', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The months below are in the past, so no request starts a new budget year.
    vi.setSystemTime(new Date('2026-11-08T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup(options: { currency?: string; line?: Partial<BudgetLine>; lines?: Partial<BudgetLine>[] } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    if (options.currency) household.currency = await currencyFor(em, options.currency);
    const travel = await addCategory(em, household, 'Travel', await addCategory(em, household, 'Fun'));
    const { budget } = await addBudget(em, household, {
      lines: (options.lines ?? [options.line ?? {}]).map((line) => ({ accounts: [household.account], amount: 50, category: travel, months: [7, 8, 9], rolloverEnabled: true, year: 2025, ...line })),
    });
    const root = `/v1/budget/${budget.budgetKey}`;
    const save = (body: Record<string, unknown>, { month = 7, user = household.appuser, year = 2025 } = {}) =>
      http.as(user).patch(`${root}/${year}/${month}/${travel.categoryKey}`).send(body);
    const read = async (month: number, year = 2025) => {
      const { body } = await http.as(household.appuser).get(`${root}/${year}/${month}`).expect(200);
      const rows = (body as { budget: { categories: CategoryRow[] } }).budget.categories;
      return { child: rows.find((row) => row.child_category_name === 'Travel')!, parent: rows.find((row) => row.child_category_name == null)! };
    };
    const spend = (amount: number, month = 7) =>
      addTransaction(em, household, { amount: -amount, category: travel, date: new Date(Date.UTC(2025, month - 1, 10, 12)), status: 'BOOKED' });
    const stored = async () => (await budgetRows(db.em(), budget.budgetKey)).map((row) => row.adjustment ?? null);
    return { budget, em, household, read, save, spend, stored, travel };
  }

  it('sets a starting balance with rollover, for its month only, and the next month carries what is left', async () => {
    const { read, save, stored } = await setup({ line: { rolloverEnabled: false } });

    await save({ adjustment: 400, applyToFollowingMonths: true, rolloverEnabled: true }).expect(200);

    expect(await stored()).toEqual([400, null, null]);
    const july = await read(7);
    expect(july.child).toMatchObject({ category_adjustment: 400, category_available: 450, category_budgeted_amount: 50, category_rolled_over: 0 });
    expect(july.parent).toMatchObject({ category_adjustment: 400, category_available: 450, category_budgeted_amount: 50 });
    expect((await read(8)).child).toMatchObject({ category_adjustment: 0, category_available: 500, category_budgeted_amount: 50, category_rolled_over: 450 });
  });

  it('carries what the editors save by default when they turn rollover on, and keeps later plans', async () => {
    const { read, save } = await setup({ lines: [{ months: [7, 8], rolloverEnabled: false }, { amount: 80, months: [9], rolloverEnabled: false }] });

    // The exact body the web and mobile editors send for a 400 starting balance: no plan amount.
    await save({ adjustment: 400, applyToFollowingMonths: true, rolloverEnabled: true }).expect(200);

    expect((await read(7)).child).toMatchObject({ category_available: 450 });
    expect((await read(8)).child).toMatchObject({ category_budgeted_amount: 50, category_rolled_over: 450 });
    expect((await read(9)).child).toMatchObject({ category_budgeted_amount: 80, category_rolled_over: 500 });
  });

  it('changes and removes it later, and an edit that does not name it keeps it', async () => {
    const { save, stored } = await setup({ line: { adjustment: 400, months: [7] } });

    await save({ amount: 60 }).expect(200);
    expect(await stored()).toEqual([400]);
    await save({ adjustment: 150.25 }).expect(200);
    expect(await stored()).toEqual([150.25]);
    await save({ adjustment: null }).expect(200);
    expect(await stored()).toEqual([null]);
    await save({ adjustment: 20 }).expect(200);
    await save({ adjustment: 0 }).expect(200);
    expect(await stored()).toEqual([null]);
  });

  it('takes out what the category has left and not a cent more', async () => {
    const { read, save, spend, stored } = await setup();
    await spend(20);

    const refused = await save({ adjustment: -30.01 }).expect(400);
    expect(refused.body.code).toBe('budget_adjustment_over_left');
    expect(await stored()).toEqual([null, null, null]);

    await save({ adjustment: -30 }).expect(200);
    expect((await read(7)).child).toMatchObject({ category_adjustment: -30, category_available: 20 });
    expect((await read(8)).child).toMatchObject({ category_rolled_over: 0 });
  });

  it('measures what is left with the plan and the carry of the same save', async () => {
    const { save, spend, stored } = await setup();
    await spend(20);

    // August carries in 30 and plans 50; raising that plan to 80 leaves 110 to take out.
    await save({ adjustment: -110.01, amount: 80 }, { month: 8 }).expect(400);
    await save({ adjustment: -110, amount: 80 }, { month: 8 }).expect(200);
    expect(await stored()).toEqual([null, -110, null]);
  });

  it('refuses to take anything out of an overspent category, but lets a person add to it', async () => {
    const { read, save, spend } = await setup();
    await spend(90);

    await save({ adjustment: -1 }).expect(400);
    await save({ adjustment: 10 }).expect(200);
    expect((await read(7)).child).toMatchObject({ category_available: 60 });
    // Lowering an amount that adds is a correction, whatever is spent by now.
    await save({ adjustment: 5 }).expect(200);
    await save({ adjustment: null }).expect(200);
  });

  it('puts back part of what was taken out, even when the category is overspent since', async () => {
    const { read, save, spend } = await setup({ line: { adjustment: -30, months: [7] } });
    await spend(40);

    // Taking out more, or lowering the plan in the same save, is still measured against what is left.
    await save({ adjustment: -31 }).expect(400);
    await save({ adjustment: -15, amount: 49 }).expect(400);
    await save({ adjustment: -15, recurrency: 'QUARTERLY' }).expect(400);
    await save({ adjustment: -15 }).expect(200);
    expect((await read(7)).child).toMatchObject({ category_adjustment: -15, category_available: 35 });
    await save({ adjustment: -14, amount: 51 }).expect(200);
    await save({ adjustment: null }).expect(200);
  });

  it('refuses to take out while some spending has no conversion, since what is left is not known', async () => {
    const { budget, em, household, save, stored, travel } = await setup({ line: { months: [7] } });
    const currency = await currencyFor(em, 'USD');
    const partner = await addPartner(em, household, { currency });
    const account = await addAccount(em, household, { currency, owner: partner });
    for (const row of await budgetRows(em, budget.budgetKey)) row.accounts.add(account);
    await em.flush();
    await addTransaction(em, household, { account, amount: -5, appuser: partner, category: travel, currency, date: new Date('2025-07-10T12:00:00Z'), status: 'BOOKED' });

    const refused = await save({ adjustment: -1 }).expect(409);
    expect(refused.body.code).toBe('budget_adjustment_left_unknown');
    await save({ adjustment: 1 }).expect(200);
    expect(await stored()).toEqual([1]);
  });

  it('needs rollover on in the month it is set for', async () => {
    const { save, stored } = await setup({ line: { rolloverEnabled: false } });

    await save({ adjustment: 400 }).expect(400);
    await save({ adjustment: 400, rolloverEnabled: false }).expect(400);
    expect(await stored()).toEqual([null, null, null]);
  });

  it('asks before turning rollover off for any month that has one, and then removes them', async () => {
    const { budget, save, stored } = await setup({ lines: [{ adjustment: 400, months: [7] }, { adjustment: undefined, months: [8] }, { adjustment: 25, months: [9] }] });

    const asked = await save({ amount: 70, rolloverEnabled: false }, { month: 8 }).expect(409);
    expect(asked.body.code).toBe('budget_adjustment_removal_unconfirmed');
    const unchanged = await budgetRows(db.em(), budget.budgetKey);
    expect(unchanged.map((row) => [Number(row.amountBudgeted), row.rolloverEnabled])).toEqual([[50, true], [50, true], [50, true]]);
    expect(await stored()).toEqual([400, null, 25]);

    // This month alone has none to lose.
    await save({ applyToFollowingMonths: false, rolloverEnabled: false }, { month: 8 }).expect(200);
    await save({ removeAdjustments: true, rolloverEnabled: false }, { month: 8 }).expect(200);
    expect(await stored()).toEqual([400, null, null]);
  });

  it('drops the month\'s own adjustment without asking when the same save removes it', async () => {
    const { save, stored } = await setup({ line: { adjustment: 400, months: [7] } });

    await save({ adjustment: null, rolloverEnabled: false }).expect(200);
    expect(await stored()).toEqual([null]);
  });

  it.each([['EUR', 1.005], ['JPY', 1.234], ['KWD', 1.2345]])('refuses more decimals than %s is kept with', async (currency, adjustment) => {
    const { save, stored } = await setup({ currency });

    await save({ adjustment }).expect(400);
    await save({ adjustment: 1.23 }).expect(200);
    expect((await stored())[0]).toBe(1.23);
  });

  it.each([1_000_000_000, -1_000_000_000, 'ten'])('refuses %s', async (adjustment) => {
    const { save, stored } = await setup();

    await save({ adjustment }).expect(400);
    expect((await stored())[0]).toBeNull();
  });

  it('is shown to a viewer, who cannot change it, and hidden from another household', async () => {
    const { budget, em, household, save, stored } = await setup({ line: { adjustment: 400, months: [7] } });
    const viewer = await addPartner(em, household, { role: HouseholdRole.VIEWER });

    await save({ adjustment: 1 }, { user: viewer }).expect(403);
    const { body } = await http.as(viewer).get(`/v1/budget/${budget.budgetKey}/2025/7`).expect(200);
    expect((body as { budget: { categories: CategoryRow[] } }).budget.categories).toEqual(expect.arrayContaining([expect.objectContaining({ category_adjustment: 400, child_category_name: 'Travel' })]));

    const other = await seedHousehold(em);
    await save({ adjustment: 1 }, { user: other.appuser }).expect(404);
    expect(await stored()).toEqual([400]);
  });

  it('is not copied into a new year, whose January carries what December left', async () => {
    const { budget, read } = await setup({ line: { adjustment: 100, months: [12] } });
    await ensureBudgetYear(db.em(), { budgetKey: budget.budgetKey, tenantKey: budget.tenantKey.tenantKey, year: 2026 });

    const rows = await budgetRows(db.em(), budget.budgetKey, { year: 2026 });
    expect(rows).toHaveLength(12);
    expect(rows.every((row) => row.adjustment == null && row.rolloverEnabled)).toBe(true);
    expect((await read(1, 2026)).child).toMatchObject({ category_adjustment: 0, category_available: 200, category_rolled_over: 150 });
  });

  it.skipIf(!process.env['TEST_POSTGRES_URL'])('keeps one adjustment when two people save at once', async () => {
    const { save, stored } = await setup({ line: { months: [7] } });

    const results = await Promise.all([save({ adjustment: -30 }), save({ adjustment: -20 })]);

    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect([[-30], [-20]]).toContainEqual(await stored());
  });
});
