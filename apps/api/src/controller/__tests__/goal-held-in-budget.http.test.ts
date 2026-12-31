import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, type BudgetLine } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Category } from '@entity/Category';
import { ExchangeRate } from '@entity/ExchangeRate';
import goalRoutes from '@route/goal';
import { chooseGoalCounting } from '@service/budget/budget-goals.service';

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

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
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

  it.each([['this month', '2026-11-05T12:00:00Z'], ['an earlier month', '2026-10-05T12:00:00Z']])('is marked incomplete when spending of %s has no rate', async (_label, date) => {
    const household = await seedHousehold(db.em());
    const { spend } = await budgetOf(household);
    await spend(20, date, 'CHF');
    expect(await held(household.appuser)).toEqual({ amount: 300, isComplete: false });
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
