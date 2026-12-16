import type { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { getAccountsCashflow } from '@controller/account/cashflow';
import { getCategorySpending } from '@controller/account/transactions';
import type { Appuser } from '@entity/Appuser';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import type { Category } from '@entity/Category';
import { type AiToolContext, type AiToolName, executeAiTool } from '@service/ai-tools/ai-tool-types';
import { AI_TOOL_DEFINITIONS } from '@service/ai-tools/ai-tools.service';
import { getBudgetSpending } from '@service/budget/spending';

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
});
