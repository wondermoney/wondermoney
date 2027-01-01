import type { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { getAccountsCashflow } from '@controller/account/cashflow';
import { getCategorySpending } from '@controller/account/transactions';
import { getBudgetTemplateByYearAndMonth } from '@controller/budget';
import type { Appuser } from '@entity/Appuser';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import type { Category } from '@entity/Category';
import { type AiToolContext, type AiToolName, executeAiTool } from '@service/ai-tools/ai-tool-types';
import { AI_TOOL_DEFINITIONS } from '@service/ai-tools/ai-tools.service';
import { getBudgetSpending } from '@service/budget/spending';
import { Recurrency } from '@utils/budget';

/*
 * The assistant, the MCP server and the ChatGPT plugin read spending through these tools. They count
 * what the member sees in the app, the household's rows, whoever's bank sync or hand created them:
 * the rows of shared accounts, of the member's own private accounts and of the private accounts
 * shared with them, never a row someone hid, never an expired one, and never another member's
 * private account. Each figure is the one the matching screen shows for the same month and member.
 */
describe('the assistant tools read the household\'s spending as the app shows it', () => {
  const db = useTestDatabase();
  // A bank booking is stored at UTC midnight of its date; the 2nd keeps it in July in any time zone.
  const july = new Date('2026-07-02T00:00:00Z');
  const JULY = { fromDate: '2026-07-01T00:00:00.000Z', toDate: '2026-07-31T23:59:59.999Z' };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-15T12:00:00Z'));
    DI.em = db.em();
  });
  afterEach(() => vi.useRealTimers());

  async function runTool(name: AiToolName, input: unknown, home: Household, member: Appuser): Promise<Record<string, unknown>> {
    const definition = AI_TOOL_DEFINITIONS.find((candidate) => candidate.name === name);
    if (!definition) throw new Error(`No tool ${name}`);
    const context: AiToolContext = { appuserKey: member.appuserKey, currency: 'EUR', tenantKey: home.tenant.tenantKey };
    // Each call is a request of its own, with its own EntityManager, as the assistant and MCP run.
    DI.em = db.em();
    return (await executeAiTool<Record<string, unknown>>(definition, input, context)).data;
  }

  async function callHandler(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>, home: Household, member: Appuser): Promise<Record<string, unknown>> {
    let body: Record<string, unknown> = {};
    const res = { json: (payload: Record<string, unknown>) => { body = payload; return res; }, status: () => res } as unknown as Response;
    await handler({ body: {}, headers: {}, params: {}, query: { ...JULY }, tenant: home.tenant, user: member } as unknown as Request, res, () => undefined);
    return body;
  }

  /** What the assistant answers a member about July, figure by figure. */
  async function assistantReading(home: Household, member: Appuser) {
    const byCategory = (await runTool('get_spending_by_category', { period: 'current_month' }, home, member))['categories'] as { amount: number; category: string }[];
    const trend = (await runTool('get_spending_trend', {}, home, member))['trend'] as { amount: number; month: string }[];
    const cashflow = await runTool('get_cashflow_summary', { period: 'current_month' }, home, member);
    const budget = await runTool('get_budget_status', { period: 'current_month' }, home, member);
    const comparison = (await runTool('compare_budget_periods', {}, home, member))['comparison'] as { period: string; spent: number }[];
    return {
      budgetSpent: budget['spent'],
      categories: Object.fromEntries(byCategory.map((row) => [row.category, row.amount])),
      comparedSpent: comparison.find((row) => row.period === 'current_month')?.spent,
      inflow: cashflow['inflow'],
      outflow: cashflow['outflow'],
      trend: trend.find((row) => row.month === '2026-07')?.amount ?? 0,
    };
  }

  /**
   * What the app shows the member for July: the home screen's cash flow and category spending, and
   * the budget page's spending, over the accounts July's budget rows link.
   */
  async function appReading(home: Household, member: Appuser) {
    const cashflow = (await callHandler(getAccountsCashflow, home, member))['cashflow'] as { expenses: number; income: number }[];
    const spending = await callHandler(getCategorySpending, home, member);
    const rows = await db.em().fork().find(BudgetTemplateCategory, { budgetKey: { tenantKey: home.tenant }, month: 7, year: 2026 }, { filters: false, populate: ['accounts'] });
    const { categories } = await getBudgetSpending({
      accountKeys: rows.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)),
      currency: { code: 'EUR', currencyKey: home.currency.currencyKey },
      period: 'monthly',
      periodStartDay: 1,
      templateKeys: rows.map((row) => row.budgetTemplateCategoryKey),
      tenantKey: home.tenant.tenantKey,
      viewerAppuserKey: member.appuserKey,
    });
    return {
      budgetSpent: Number(categories.find((row) => row.child_category_name === 'Groceries')?.category_amount),
      expenses: cashflow[0]?.expenses ?? 0,
      income: cashflow[0]?.income ?? 0,
      spending: spending['totalSpending'],
    };
  }

  interface Scene {
    groceries: Category;
    home: Household;
    partner: Appuser;
  }

  /** A household of two with a budget on groceries over its shared account, for June and July. */
  async function household(): Promise<Scene> {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    // A budget row is a subcategory's, as the app creates it.
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    await addBudget(em, home, { lines: [{ accounts: [home.account], amount: 500, category: groceries, months: [6, 7], year: 2026 }] });
    return { groceries, home, partner };
  }

  it('counts the rows a partner\'s bank sync created on a shared account for every member, uncategorized ones included', async () => {
    const { groceries, home, partner } = await household();
    const em = db.em();
    // The partner's sync created every row on the household's shared account.
    await addTransaction(em, home, { amount: 2000, appuser: partner, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -100, appuser: partner, category: groceries, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -60, appuser: partner, date: july, status: 'BOOKED' });

    for (const member of [home.appuser, partner]) {
      expect(await assistantReading(home, member)).toEqual({
        budgetSpent: 100,
        categories: { Groceries: 100, Uncategorized: 60 },
        comparedSpent: 100,
        inflow: 2000,
        outflow: 160,
        trend: 160,
      });
      expect(await appReading(home, member)).toEqual({ budgetSpent: 100, expenses: 160, income: 2000, spending: 160 });
    }
  });

  it('never counts another member\'s private account, and counts one shared with the member while the share lasts', async () => {
    const { groceries, home, partner } = await household();
    const em = db.em();
    const partnerPrivate = await addAccount(em, home, { isPrivate: true, name: 'Partner private', owner: partner });
    const ownerShared = await addAccount(em, home, { isPrivate: true, name: 'Owner shared with partner', owner: home.appuser });
    const ownerUnshared = await addAccount(em, home, { isPrivate: true, name: 'Owner, share withdrawn', owner: home.appuser });
    await addShare(em, home, ownerShared, partner);
    const withdrawn = await addShare(em, home, ownerUnshared, partner);
    withdrawn.deletedAt = new Date('2026-07-10T00:00:00Z');
    // The budget reads the accounts linked to its rows; link every account so only visibility decides.
    for (const row of await em.find(BudgetTemplateCategory, { categoryKey: groceries }, { populate: ['accounts'] })) row.accounts.add([partnerPrivate, ownerShared, ownerUnshared]);
    await em.flush();

    await addTransaction(em, home, { account: partnerPrivate, amount: -70, appuser: partner, category: groceries, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { account: ownerShared, amount: -30, category: groceries, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { account: ownerUnshared, amount: -9, category: groceries, date: july, status: 'BOOKED' });

    // Another household's rows never count either.
    const other = await seedHousehold(em);
    const otherGroceries = await addCategory(em, other, 'Groceries');
    await addTransaction(em, other, { amount: -999, category: otherGroceries, date: july, status: 'BOOKED' });

    expect(await assistantReading(home, home.appuser)).toEqual({ budgetSpent: 39, categories: { Groceries: 39 }, comparedSpent: 39, inflow: 0, outflow: 39, trend: 39 });
    expect(await appReading(home, home.appuser)).toEqual({ budgetSpent: 39, expenses: 39, income: 0, spending: 39 });

    expect(await assistantReading(home, partner)).toEqual({ budgetSpent: 100, categories: { Groceries: 100 }, comparedSpent: 100, inflow: 0, outflow: 100, trend: 100 });
    expect(await appReading(home, partner)).toEqual({ budgetSpent: 100, expenses: 100, income: 0, spending: 100 });
  });

  it('never counts a hidden row or an expired one', async () => {
    const { groceries, home, partner } = await household();
    const em = db.em();
    await addTransaction(em, home, { amount: -100, appuser: partner, category: groceries, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -40, appuser: partner, category: groceries, date: july, hidden: true, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -25, appuser: partner, category: groceries, date: july, status: 'EXPIRED' });

    for (const member of [home.appuser, partner]) {
      expect(await assistantReading(home, member)).toEqual({ budgetSpent: 100, categories: { Groceries: 100 }, comparedSpent: 100, inflow: 0, outflow: 100, trend: 100 });
      expect(await appReading(home, member)).toEqual({ budgetSpent: 100, expenses: 100, income: 0, spending: 100 });
    }
  });

  it('leaves money moved to savings out of the cash flow summary, as the home cash flow does', async () => {
    const { groceries, home, partner } = await household();
    const em = db.em();
    const savings = await addCategory(em, home, 'Investments and savings');
    savings.countsAsSpending = false;
    await em.flush();
    await addTransaction(em, home, { amount: 1000, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -100, category: groceries, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -500, appuser: partner, category: savings, date: july, status: 'BOOKED' });

    for (const member of [home.appuser, partner]) {
      expect(await runTool('get_cashflow_summary', { period: 'current_month' }, home, member)).toMatchObject({ inflow: 1000, net: 900, outflow: 100 });
      expect(await appReading(home, member)).toEqual({ budgetSpent: 100, expenses: 100, income: 1000, spending: 100 });
    }
  });

  /** The budget page's month for the member: each subcategory row's available amount (its plan and what rollover carried in) and spending. */
  async function budgetPage(home: Household, member: Appuser, budgetKey: number, month: number) {
    let body: Record<string, unknown> = {};
    const res = { json: (payload: Record<string, unknown>) => { body = payload; return res; }, status: () => res } as unknown as Response;
    DI.em = db.em();
    await getBudgetTemplateByYearAndMonth({ body: {}, headers: {}, params: { budgetKey: String(budgetKey), month: String(month), year: '2026' }, query: {}, tenant: home.tenant, user: member } as unknown as Request, res, () => undefined);
    const rows = ((body['budget'] as { categories: { category_amount: number | string; category_available: number; child_category_name: null | string }[] }).categories).filter((row) => row.child_category_name !== null);
    const available = rows.reduce((sum, row) => sum + row.category_available, 0);
    const spent = rows.reduce((sum, row) => sum + Number(row.category_amount), 0);
    return { available, remaining: available - spent, spent };
  }

  it('budgets a quarterly or yearly row by its monthly share and adds what rollover carried in, as the budget page does', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const partner = await addPartner(em, home);
    const bills = await addCategory(em, home, 'Bills');
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const insurance = await addCategory(em, home, 'Insurance', bills);
    const water = await addCategory(em, home, 'Water', bills);
    const { budget } = await addBudget(em, home, {
      lines: [
        { accounts: [home.account], amount: 500, category: groceries, months: [6, 7], rolloverEnabled: true, year: 2026 },
        { accounts: [home.account], amount: 1200, category: insurance, months: [6, 7], recurrency: Recurrency.ANNUALLY, year: 2026 },
        { accounts: [home.account], amount: 300, category: water, months: [6, 7], recurrency: Recurrency.QUARTERLY, year: 2026 },
      ],
    });
    // June leaves 400 of groceries unspent, which rolls into July.
    await addTransaction(em, home, { amount: -100, appuser: partner, category: groceries, date: new Date('2026-06-10T00:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, home, { amount: -150, appuser: partner, category: groceries, date: july, status: 'BOOKED' });

    // July: plans of 500 + 1200 / 12 + 300 / 3, and 400 carried in.
    expect(await runTool('get_budget_status', { period: 'current_month' }, home, home.appuser)).toMatchObject({ budgeted: 700, remaining: 950, rolledOver: 400, spent: 150 });
    expect(await budgetPage(home, home.appuser, budget.budgetKey, 7)).toEqual({ available: 1100, remaining: 950, spent: 150 });
    expect(await runTool('get_budget_status', { period: 'previous_month' }, home, partner)).toMatchObject({ budgeted: 700, remaining: 600, rolledOver: 0, spent: 100 });
    expect(await budgetPage(home, partner, budget.budgetKey, 6)).toEqual({ available: 700, remaining: 600, spent: 100 });
    const comparison = (await runTool('compare_budget_periods', {}, home, partner))['comparison'];
    expect(comparison).toEqual([
      expect.objectContaining({ budgeted: 700, period: 'current_month', remaining: 950, rolledOver: 400 }),
      expect.objectContaining({ budgeted: 700, period: 'previous_month', remaining: 600, rolledOver: 0 }),
    ]);
  });

  it('counts the adjustments of the period in what remains, apart from the plan', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    const { budget } = await addBudget(em, home, {
      lines: [{ accounts: [home.account], adjustment: 40, amount: 100, category: groceries, months: [6, 7], rolloverEnabled: true, year: 2026 }],
    });

    // June may spend 140 and spends nothing; July gets that, its own plan and its own adjustment.
    expect(await runTool('get_budget_status', { period: 'current_month' }, home, home.appuser)).toMatchObject({ adjustments: 40, budgeted: 100, remaining: 280, rolledOver: 140 });
    expect(await budgetPage(home, home.appuser, budget.budgetKey, 7)).toMatchObject({ available: 280, remaining: 280 });
  });

  it('keeps categories that share a name apart, and apart from uncategorized spending', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const food = await addCategory(em, home, 'Food');
    const house = await addCategory(em, home, 'House');
    const foodOther = await addCategory(em, home, 'Other', food);
    const houseOther = await addCategory(em, home, 'Other', house);
    const named = await addCategory(em, home, 'Uncategorized', food);
    await addTransaction(em, home, { amount: -10, category: foodOther, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -20, category: houseOther, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -30, category: named, date: july, status: 'BOOKED' });
    await addTransaction(em, home, { amount: -40, date: july, status: 'BOOKED' });

    const { categories } = await runTool('get_spending_by_category', { period: 'current_month' }, home, home.appuser) as { categories: unknown[] };
    expect(categories).toEqual([
      { amount: 40, category: 'Uncategorized', categoryId: null, parent: null },
      { amount: 30, category: 'Uncategorized', categoryId: named.categoryKey, parent: 'Food' },
      { amount: 20, category: 'Other', categoryId: houseOther.categoryKey, parent: 'House' },
      { amount: 10, category: 'Other', categoryId: foodOther.categoryKey, parent: 'Food' },
    ]);
  });

  it('names a partner\'s row it cannot convert for want of a rate, on every figure, as the app counts it', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const dollars = await currencyFor(em, 'USD');
    const partner = await addPartner(em, home, { currency: dollars });
    const groceries = await addCategory(em, home, 'Groceries', await addCategory(em, home, 'Food'));
    await addBudget(em, home, { lines: [{ accounts: [home.account], amount: 500, category: groceries, months: [7], year: 2026 }] });
    await addTransaction(em, home, { amount: -100, category: groceries, date: july, status: 'BOOKED' });
    // Stored in the partner's dollars, and no dollar rate is stored.
    await addTransaction(em, home, { amount: -50, appuser: partner, category: groceries, currency: dollars, date: july, status: 'BOOKED' });

    const unconverted = async (name: AiToolName, input: unknown) => (await runTool(name, input, home, home.appuser))['unconvertedTransactions'];
    expect({
      budget: await unconverted('get_budget_status', { period: 'current_month' }),
      cashflow: await unconverted('get_cashflow_summary', { period: 'current_month' }),
      spending: await unconverted('get_spending_by_category', { period: 'current_month' }),
      trend: await unconverted('get_spending_trend', {}),
    }).toEqual({ budget: 1, cashflow: 1, spending: 1, trend: 1 });
    expect(await runTool('get_spending_by_category', { period: 'current_month' }, home, home.appuser)).toMatchObject({ categories: [{ amount: 100, category: 'Groceries' }] });

    const rows = await db.em().fork().find(BudgetTemplateCategory, { budgetKey: { tenantKey: home.tenant }, month: 7, year: 2026 }, { filters: false });
    const page = await getBudgetSpending({ accountKeys: [home.account.accountKey], currency: { code: 'EUR', currencyKey: home.currency.currencyKey }, period: 'monthly', periodStartDay: 1, templateKeys: rows.map((row) => row.budgetTemplateCategoryKey), tenantKey: home.tenant.tenantKey, viewerAppuserKey: home.appuser.appuserKey });
    const completeness = (body: Record<string, unknown>) => (body['completeness'] as { unconvertedTransactions: number }).unconvertedTransactions;
    expect({
      budget: page.completeness.unconvertedTransactions,
      cashflow: completeness(await callHandler(getAccountsCashflow, home, home.appuser)),
      spending: completeness(await callHandler(getCategorySpending, home, home.appuser)),
    }).toEqual({ budget: 1, cashflow: 1, spending: 1 });
  });
});
