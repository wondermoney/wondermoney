import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget, type BudgetLine } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { getBudgetTemplateByYearAndMonth } from '@controller/budget';
import type { Category } from '@entity/Category';
import { type AiToolName, executeAiTool } from '@service/ai-tools/ai-tool-types';
import { AI_TOOL_DEFINITIONS } from '@service/ai-tools/ai-tools.service';
import { sumMoney } from '@utils/money';

/*
 * Over several budget months, what the assistant says is left in the categories that roll over is
 * what the last of those months' budget page says is left: an overspent month takes its overspend
 * off the next one only when the budget carries it.
 */
describe('the assistant\'s budget totals over several months', () => {
  const db = useTestDatabase();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-15T12:00:00Z'));
    DI.em = db.em();
  });
  afterEach(() => vi.useRealTimers());

  async function runTool(name: AiToolName, input: unknown, home: Household): Promise<Record<string, unknown>> {
    const definition = AI_TOOL_DEFINITIONS.find((candidate) => candidate.name === name);
    if (!definition) throw new Error(`No tool ${name}`);
    DI.em = db.em();
    return (await executeAiTool<Record<string, unknown>>(definition, input, { appuserKey: home.appuser.appuserKey, currency: 'EUR', tenantKey: home.tenant.tenantKey })).data;
  }

  /** What the budget page shows as left in a month: each subcategory's available amount less its spending. */
  async function leftOnPage(home: Household, budgetKey: number, month: number): Promise<number> {
    let body: unknown;
    const res = { json: (payload: unknown) => { body = payload; return res; }, status: () => res } as unknown as Response;
    DI.em = db.em();
    await getBudgetTemplateByYearAndMonth({ body: {}, headers: {}, params: { budgetKey: String(budgetKey), month: String(month), year: '2026' }, query: {}, tenant: home.tenant, user: home.appuser } as unknown as Request, res, () => undefined);
    const { categories } = (body as { budget: { categories: { category_amount: number | string; category_available: number; child_category_name: null | string }[] } }).budget;
    return sumMoney(categories.filter((row) => row.child_category_name !== null).flatMap((row) => [row.category_available, -Number(row.category_amount)]));
  }

  async function spend(home: Household, category: Category, byMonth: Record<number, number>) {
    for (const [month, amount] of Object.entries(byMonth)) {
      await addTransaction(db.em(), home, { amount: -amount, category, date: new Date(`2026-${month.padStart(2, '0')}-10T00:00:00Z`), status: 'BOOKED' });
    }
  }

  /**
   * Two categories that roll over from March to July, 100 a month each. Groceries starts with 50,
   * is overspent by 140 in May, and 20 is taken out of it in June. Fun always has money left, which
   * never covers for Groceries.
   */
  async function overspentInMay(rolloverCarriesOverspend: boolean) {
    const em = db.em();
    const home = await seedHousehold(em);
    const parent = await addCategory(em, home, 'Living');
    const fun = await addCategory(em, home, 'Fun', parent);
    const groceries = await addCategory(em, home, 'Groceries', parent);
    const line = (category: Category, months: number[], adjustment?: number): BudgetLine => ({ accounts: [home.account], adjustment, amount: 100, category, months, rolloverEnabled: true, year: 2026 });
    const { budget } = await addBudget(em, home, {
      lines: [line(fun, [3, 4, 5, 6, 7]), line(groceries, [3], 50), line(groceries, [4, 5, 7]), line(groceries, [6], -20)],
      rolloverCarriesOverspend,
    });
    await spend(home, groceries, { 3: 30, 4: 60, 5: 400, 6: 10, 7: 25 });
    await spend(home, fun, { 5: 40 });
    return { budgetKey: budget.budgetKey, home };
  }

  // Groceries after May: 50 + 300 planned - 490 spent. Then June and July plan 200, take out 20 and spend 35.
  it.each([
    { carries: true, droppedOverspending: 0, groceriesLeft: 5 },
    { carries: false, droppedOverspending: 140, groceriesLeft: 145 },
  ])('leaves what July\'s budget page leaves after an overspent May (overspending carried: $carries)', async ({ carries, droppedOverspending, groceriesLeft }) => {
    const { budgetKey, home } = await overspentInMay(carries);
    const left = groceriesLeft + 460;
    expect(await leftOnPage(home, budgetKey, 7)).toBe(left);

    // From January, with the starting balance and the adjustment inside the period.
    expect(await runTool('get_budget_status', { period: 'year_to_date' }, home)).toMatchObject({ adjustments: 30, budgeted: 1000, droppedOverspending, remaining: left, rolledOver: 0, spent: 565 });
    // From April, with what March left, its starting balance included, carried into it.
    expect(await runTool('get_budget_status', { period: 'last_90_days' }, home)).toMatchObject({ adjustments: -20, budgeted: 800, droppedOverspending, remaining: left, rolledOver: 220, spent: 535 });
    // A single month is that month's page: what May overspent is dropped before it, not in it.
    expect(await runTool('get_budget_status', { period: 'previous_month' }, home)).toMatchObject({ droppedOverspending: 0, remaining: await leftOnPage(home, budgetKey, 6) });
    expect((await runTool('compare_budget_periods', { period: 'year_to_date' }, home))['comparison']).toMatchObject([{ remaining: left }, {}]);
  });

  it('keeps an overspend of the period\'s last month in what is left, as its page does', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const { budget } = await addBudget(em, home, { lines: [{ accounts: [home.account], amount: 100, category: groceries, months: [5, 6, 7], rolloverEnabled: true, year: 2026 }], rolloverCarriesOverspend: false });
    await spend(home, groceries, { 5: 150, 7: 230 });

    // July has its 100 and June's, and spends 230. May's 50 was dropped on the way.
    expect(await leftOnPage(home, budget.budgetKey, 7)).toBe(-30);
    expect(await runTool('get_budget_status', { period: 'year_to_date' }, home)).toMatchObject({ droppedOverspending: 50, remaining: -30 });
  });

  it('counts what was dropped before rollover was turned off', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const line = { accounts: [home.account], amount: 100, category: groceries, year: 2026 };
    await addBudget(em, home, { lines: [{ ...line, months: [4, 5], rolloverEnabled: true }, { ...line, months: [6, 7] }], rolloverCarriesOverspend: false });
    await spend(home, groceries, { 4: 150, 5: 100, 6: 100, 7: 20 });

    expect(await runTool('get_budget_status', { period: 'year_to_date' }, home)).toMatchObject({ budgeted: 400, droppedOverspending: 50, remaining: 80, spent: 370 });
  });
});
