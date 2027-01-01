import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, type BudgetLine, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Category } from '@entity/Category';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { Transaction } from '@entity/Transaction';
import budgetRoutes from '@route/budget';
import goalRoutes from '@route/goal';
import { chooseGoalCounting } from '@service/budget/budget-goals.service';
import { loadHeldInBudget } from '@service/budget/budget-held.service';
import { Recurrency } from '@utils/budget';
import logger from '@utils/logger';

interface Answer { availableToAssign: number; currency: string; heldInBudget: null | { amount: number; isComplete: boolean } }

/*
 * Beside what can be assigned to goals, the API says how much of it the categories of the budget that
 * counts goals kept from earlier months and have not spent. It is information: what can be assigned,
 * and the check on an assignment, are the same with and without it.
 */
describe('money budget categories hold, beside the available amount', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/goals', goalRoutes);
  const budgetHttp = tenantHttp('/v1/budget', budgetRoutes);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const available = async (person: Appuser, currency?: string) => (await http.as(person).get(`/v1/goals/available-to-assign${currency ? `?currency=${currency}` : ''}`).expect(200)).body as Answer;
  const held = async (person: Appuser, currency?: string) => (await available(person, currency)).heldInBudget;

  /** A category that starts October with 300 and no plan, then plans 50 a month: November carries in 300, unless `line` says otherwise. */
  async function budgetOf(household: Household, line: Partial<BudgetLine> = {}, options: { owner?: Appuser; periodStartDay?: number } = {}) {
    const em = db.em();
    const travel = await addCategory(em, household, 'Travel', await addCategory(em, household, 'Fun'));
    const shared = { accounts: [household.account], category: travel, rolloverEnabled: true, year: 2026, ...line };
    const { budget } = await addBudget(em, household, { ...options, lines: [{ adjustment: 300, amount: 0, months: [10], ...shared }, { amount: 50, months: [11, 12], ...shared }] });
    if (options.owner) budget.ownerAppuserKey = options.owner;
    await em.flush();
    const spend = async (amount: number, date = '2026-11-05T12:00:00Z', code = 'EUR') =>
      addTransaction(em, household, { amount: -amount, category: travel, currency: await currencyFor(em, code), date: new Date(date), status: 'BOOKED' });
    return { budget, spend, travel };
  }

  async function rate(from: string, to: string, value: number) {
    const em = db.em();
    em.create(ExchangeRate, { date: new Date('2026-11-07T00:00:00Z'), fromCurrency: await currencyFor(em, from), rate: value, toCurrency: await currencyFor(em, to) }, { partial: true });
    await em.flush();
  }

  it('is what was carried in, until spending passes this month\'s plan', async () => {
    const household = await seedHousehold(db.em());
    const { spend } = await budgetOf(household);
    expect(await held(household.appuser)).toEqual({ amount: 300, isComplete: true });
    await spend(100);
    expect(await held(household.appuser)).toEqual({ amount: 250, isComplete: true });
    await spend(400);
    expect(await held(household.appuser)).toBeNull();
  });

  it('stays the same when a goal in the account\'s currency pays for the spending, which frees only that goal\'s money', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const dollars = await currencyFor(em, 'USD');
    const abroad = await addAccount(em, household, { balance: 5000, currency: dollars, name: 'Abroad' });
    await rate('USD', 'EUR', 0.9);
    const { travel } = await budgetOf(household, { accounts: [household.account, abroad] });
    const bought = await addTransaction(em, household, { account: abroad, amount: -100, category: travel, currency: dollars, date: new Date('2026-11-05T12:00:00Z'), status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: bought.transactionKey }, { appuserCurrencyKey: household.currency, appuserSettlementAmount: -90 });
    const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: dollars, name: 'Trip', status: GoalStatus.ACTIVE, targetAmount: 500, tenantKey: household.tenant, type: GoalType.SAVE_UP }, { partial: true });
    em.create(GoalActivity, { amount: 200, appuserKey: household.appuser, currencyKey: dollars, goalKey: goal, tenantKey: household.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
    await em.flush();

    // 90 euros against a plan of 50: 40 of the 300 carried in are spent, before and after the goal pays.
    const before = await available(household.appuser);
    expect(before.heldInBudget).toEqual({ amount: 260, isComplete: true });
    await http.as(household.appuser).post(`/v1/goals/${goal.goalKey}/fund-transaction`).send({ amount: 100, transactionKey: bought.transactionKey }).expect(200);
    const after = await available(household.appuser);
    expect(after.heldInBudget).toEqual(before.heldInBudget);
    // The account already paid; the 100 dollars, 90 euros, are no longer set aside for it as well.
    expect(after.availableToAssign).toBeCloseTo(before.availableToAssign + 90, 6);
  });

  it('counts this month\'s adjustment, and nothing without rollover or from a deleted category', async () => {
    const [adjusted, off, deleted] = [await seedHousehold(db.em()), await seedHousehold(db.em()), await seedHousehold(db.em())];
    await budgetOf(adjusted, { adjustment: 40 });
    await budgetOf(off, { adjustment: undefined, rolloverEnabled: false });
    const { travel } = await budgetOf(deleted);
    await db.em().nativeUpdate(Category, { categoryKey: travel.categoryKey }, { deletedAt: new Date() }, { filters: false });

    expect(await held(adjusted.appuser)).toEqual({ amount: 80, isComplete: true });
    expect(await held(off.appuser)).toBeNull();
    expect(await held(deleted.appuser)).toBeNull();
  });

  it('reads the month the budget\'s start day puts today in', async () => {
    const household = await seedHousehold(db.em());
    const { spend } = await budgetOf(household, {}, { periodStartDay: 5 });
    // From 5 November the budget is in December, which November's 50 carries into as well.
    expect(await held(household.appuser)).toEqual({ amount: 350, isComplete: true });
    await spend(60, '2026-11-04T12:00:00Z');
    expect(await held(household.appuser)).toEqual({ amount: 290, isComplete: true });
    await spend(60, '2026-11-05T12:00:00Z');
    expect(await held(household.appuser)).toEqual({ amount: 280, isComplete: true });
  });

  it('carries December into a January the budget has no rows for yet, whoever asks first', async () => {
    const household = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), household, { role: HouseholdRole.VIEWER });
    const { budget, spend } = await budgetOf(household);
    await spend(50);
    vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));

    // Where reading changes nothing, the budget has no January to show.
    const read = { currency: 'EUR', now: new Date(), tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey };
    expect(await loadHeldInBudget(db.em(), { ...read, startYear: false })).toBeNull();
    expect(await budgetRows(db.em(), budget.budgetKey, { year: 2027 })).toEqual([]);

    expect(await held(viewer)).toEqual({ amount: 350, isComplete: true });
    expect(await budgetRows(db.em(), budget.budgetKey, { year: 2027 })).toHaveLength(12);
    await spend(70, '2027-01-01T09:00:00Z');
    expect(await held(household.appuser)).toEqual({ amount: 330, isComplete: true });
  });

  it('counts each category from where its own unbroken run of rollover starts', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const second = await addAccount(em, household, { balance: 0, name: 'Second' });
    const fun = await addCategory(em, household, 'Fun');
    const [long, switchedOff, missing, plain] = await Promise.all(['Long', 'Switched off', 'Missing', 'Plain'].map((name) => addCategory(em, household, name, fun)));
    const line = { accounts: [household.account], rolloverEnabled: true, year: 2026 };
    await addBudget(em, household, { lines: [
      // March to October carry in 80, less 4 spent in August on an account that only the August row of `plain` links.
      { ...line, amount: 10, category: long, months: [1, 2], rolloverEnabled: false },
      { ...line, amount: 10, category: long, months: [3, 4, 5, 6, 7, 8, 9, 10, 11] },
      // Only October carries in: 20.
      { ...line, amount: 20, category: switchedOff, months: [6, 7, 8] },
      { ...line, amount: 20, category: switchedOff, months: [9], rolloverEnabled: false },
      { ...line, amount: 20, category: switchedOff, months: [10, 11, 12] },
      // No June: July to October carry in 20.
      { ...line, amount: 5, category: missing, months: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11] },
      { ...line, accounts: [second], amount: 99, category: plain, months: [8], rolloverEnabled: false },
    ] });
    for (const date of ['2026-02-10', '2026-08-10', '2026-09-10']) await addTransaction(em, household, { account: second, amount: -4, category: long, date: new Date(date), status: 'BOOKED' });
    expect(await held(household.appuser)).toEqual({ amount: 116, isComplete: true });
  });

  it('covers the budget that counts goals, and none while several are not chosen from', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    expect(await held(household.appuser)).toBeNull();
    // A personal budget never counts goals, so nobody is told what it holds, its owner included.
    await budgetOf(household, {}, { owner: partner });
    expect([await held(household.appuser), await held(partner)]).toEqual([null, null]);

    const { budget: home } = await budgetOf(household);
    expect(await held(partner)).toEqual({ amount: 300, isComplete: true });
    await budgetOf(household, { adjustment: 7 });
    expect(await held(household.appuser)).toBeNull();
    await chooseGoalCounting(db.em(), home, true);
    expect(await held(household.appuser)).toEqual({ amount: 300, isComplete: true });
  });

  it('is each household\'s own, and a viewer sees it like the budget it comes from', async () => {
    const [mine, theirs] = [await seedHousehold(db.em()), await seedHousehold(db.em())];
    const viewer = await addPartner(db.em(), mine, { role: HouseholdRole.VIEWER });
    await budgetOf(theirs);
    expect(await held(mine.appuser)).toBeNull();
    const { spend } = await budgetOf(mine, { adjustment: 40 });
    await spend(60);
    expect(await held(mine.appuser)).toEqual({ amount: 70, isComplete: true });
    expect(await held(viewer)).toEqual({ amount: 70, isComplete: true });
    expect(await held(theirs.appuser)).toEqual({ amount: 300, isComplete: true });
  });

  it('is converted at the latest rate, rounded down, and left out without one', async () => {
    const household = await seedHousehold(db.em());
    await budgetOf(household);
    await rate('EUR', 'USD', 1.23456);
    await rate('USD', 'EUR', 1 / 1.23456);
    await rate('EUR', 'JPY', 156.375);
    await rate('JPY', 'EUR', 1 / 156.375);
    expect(await held(household.appuser, 'USD')).toEqual({ amount: 370.36, isComplete: true });
    expect(await held(household.appuser, 'JPY')).toEqual({ amount: 46_912, isComplete: true });
    expect(await held(household.appuser, 'CHF')).toBeNull();
  });

  it('is what the budget month shows in the budget\'s own currency, and nothing when that reads as zero', async () => {
    const [household, cents] = [await seedHousehold(db.em()), await seedHousehold(db.em())];
    // 1,000 a year, with two months carried in.
    await addBudget(db.em(), household, { lines: [{ amount: 1000, category: await addCategory(db.em(), household, 'Travel', await addCategory(db.em(), household, 'Fun')), months: [9, 10, 11], recurrency: Recurrency.ANNUALLY, rolloverEnabled: true, year: 2026 }] });
    const { budgets } = (await budgetHttp.as(household.appuser).get('/v1/budget/full').expect(200)).body as { budgets: { categories: { category_rolled_over: number }[] }[] };
    expect(budgets[0]!.categories[0]!.category_rolled_over).toBe(166.6666);
    expect(await held(household.appuser)).toEqual({ amount: 166.6666, isComplete: true });

    await addBudget(db.em(), cents, { lines: [{ adjustment: 0.004, amount: 0, months: [11], rolloverEnabled: true, year: 2026 }] });
    expect(await held(cents.appuser)).toBeNull();
  });

  it.each([['this month', '2026-11-05T12:00:00Z'], ['an earlier month', '2026-10-05T12:00:00Z']])('is marked incomplete when spending of %s has no rate', async (_label, date) => {
    const household = await seedHousehold(db.em());
    const { spend } = await budgetOf(household);
    await spend(20, date, 'CHF');
    expect(await held(household.appuser)).toEqual({ amount: 300, isComplete: false });
  });

  it('is left out when the budget cannot be read, and the available amount is still answered', async () => {
    const household = await seedHousehold(db.em());
    await addAccount(db.em(), household, { balance: 500, name: 'Savings' });
    await budgetOf(household);
    const before = await available(household.appuser);
    expect(before.heldInBudget).toEqual({ amount: 300, isComplete: true });
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    // A statement the database refuses.
    await db.em().execute('alter table budget_template_category rename to budget_template_category_away');
    try {
      expect(await available(household.appuser)).toEqual({ ...before, heldInBudget: null });
    } finally {
      await db.em().execute('alter table budget_template_category_away rename to budget_template_category');
    }
    expect(warn.mock.calls).toEqual([[{ code: '42P01', error: 'TableNotFoundException', tenantKey: household.tenant.tenantKey }, expect.any(String)]]);
    expect(await available(household.appuser)).toEqual(before);
  });

  it('changes neither what can be assigned nor the limit on an assignment', async () => {
    const household = await seedHousehold(db.em());
    await addAccount(db.em(), household, { balance: 500, name: 'Savings' });
    const before = await available(household.appuser);
    expect(before.heldInBudget).toBeNull();
    expect(before.availableToAssign).toBeGreaterThanOrEqual(500);

    await budgetOf(household);
    expect(await available(household.appuser)).toEqual({ ...before, heldInBudget: { amount: 300, isComplete: true } });

    const me = http.as(household.appuser);
    const { goalKey } = ((await me.post('/v1/goals').send({ name: 'Trip', targetAmount: 10_000 }).expect(201)).body as { goal: { goalKey: number } }).goal;
    await me.post(`/v1/goals/${goalKey}/assign`).send({ amount: before.availableToAssign + 0.01 }).expect(400);
    await me.post(`/v1/goals/${goalKey}/assign`).send({ amount: before.availableToAssign }).expect(200);
    expect(await available(household.appuser)).toMatchObject({ availableToAssign: 0, heldInBudget: { amount: 300, isComplete: true } });
  });
});
