import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Budget } from '@entity/Budget';
import budgetRoutes from '@route/budget';
import { getBudgetVsActualReport } from '@service/reports/budgetVsActual.service';
import { Recurrency } from '@utils/budget';

import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

interface CategoryRow {
  category_amount: number;
  category_available: number;
  category_budgeted_amount: number;
  child_category_name: null | string;
  parent_category_name: string;
}

/*
 * The budget page is the figure a person trusts: its month shows each line's monthly plan (a
 * quarterly or yearly amount spread over the year) against what the month spent, refunds taken
 * off and pending payments counted. Budget alerts, the budget-left email and the budget vs actual
 * report must say the same.
 */
describe('budget alerts, emails and the budget vs actual report agree with the budget page', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/budget', budgetRoutes);
  const NOW = new Date('2026-11-20T12:00:00Z');
  const utcDay = (day: string) => `${day}T00:00:00.000Z`;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const food = await addCategory(em, household, 'Food', undefined, household.appuser);
    const groceries = await addCategory(em, household, 'Groceries', food, household.appuser);
    const travel = await addCategory(em, household, 'Travel', food, household.appuser);
    const repository = new MikroOrmTenantAggregationRepository(em);
    const aggregation = new TenantFinancialAggregationService(repository);
    const input = { appuserKey: household.appuser.appuserKey, scheduledFor: NOW.toISOString(), tenantKey: household.tenant.tenantKey };
    return { aggregation, em, groceries, household, input, travel };
  }

  async function budgetMonth(household: Household, budget: Budget, name: string, year = 2026, month = 11) {
    const response = await http.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/${year}/${month}`);
    expect(response.status).toBe(200);
    const row = (response.body as { budget: { categories: CategoryRow[] } }).budget.categories.find((category) => category.child_category_name === name);
    if (!row) throw new Error(`No ${name} row in the budget month`);
    return row;
  }

  const report = (household: Household, range?: { from: string; timezone?: string; to: string }, accountKeys?: number[]) => getBudgetVsActualReport({
    filters: {
      accountKeys: accountKeys?.map(String), includePending: false, includeTransfers: false,
      timezone: range?.timezone ?? 'UTC', ...(range && { fromDate: range.from, toDate: range.to }),
    },
    tenant: household.tenant,
    user: household.appuser,
  });

  it('measures a quarterly line against its monthly plan in alerts and the budget-left email', async () => {
    const { aggregation, em, groceries, household, input } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 300, category: groceries, recurrency: Recurrency.QUARTERLY, year: 2026 }] });
    await addTransaction(em, household, { amount: -250, category: groceries, date: new Date('2026-11-10T12:00:00Z'), status: 'BOOKED' });

    expect(await budgetMonth(household, budget, 'Groceries')).toMatchObject({ category_amount: 250, category_available: 100 });
    expect((await aggregation.aggregateBudgetThresholds(input)).facts).toEqual([
      expect.objectContaining({ amountBudgeted: '100', amountSpent: '250', remainingOrOverAmount: '150', state: 'over' }),
    ]);
    expect(await aggregation.aggregateBudgetRemaining(input)).toMatchObject({ facts: { remaining: '0', spent: '250', totalBudgeted: '100' } });
  });

  it('measures a yearly line against a twelfth of it', async () => {
    const { aggregation, em, groceries, household, input } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 600, category: groceries, recurrency: Recurrency.ANNUALLY, year: 2026 }] });
    await addTransaction(em, household, { amount: -45, category: groceries, date: new Date('2026-11-10T12:00:00Z'), status: 'BOOKED' });

    expect(await budgetMonth(household, budget, 'Groceries')).toMatchObject({ category_amount: 45, category_available: 50 });
    expect((await aggregation.aggregateBudgetThresholds(input)).facts).toEqual([
      expect.objectContaining({ amountBudgeted: '50', amountSpent: '45', remainingOrOverAmount: '5', state: 'near' }),
    ]);
    expect(await aggregation.aggregateBudgetRemaining(input)).toMatchObject({ facts: { remaining: '5', spent: '45', totalBudgeted: '50' } });
  });

  it('keeps alerting on a budget after a category is added to it', async () => {
    const { aggregation, em, groceries, household, input, travel } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 100, category: groceries, year: 2026 }] });
    await addTransaction(em, household, { amount: -95, category: groceries, date: new Date('2026-11-10T12:00:00Z'), status: 'BOOKED' });

    const added = await http.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 40, categoryKey: travel.categoryKey });
    expect(added.status).toBe(201);
    await addTransaction(em, household, { amount: -36, category: travel, date: new Date('2026-11-11T12:00:00Z'), status: 'BOOKED' });

    const travelRows = (await budgetRows(em, budget.budgetKey, { year: 2026 })).filter((row) => row.categoryKey.categoryKey === travel.categoryKey);
    expect(travelRows.map((row) => row.accounts.getItems().map((account) => account.accountKey))).toEqual(Array.from({ length: 12 }, () => [household.account.accountKey]));
    const thresholds = await aggregation.aggregateBudgetThresholds(input);
    expect(thresholds).toMatchObject({ suppressedBudgets: [] });
    expect(thresholds.facts.map((fact) => [fact.categoryName, fact.state])).toEqual([['Groceries', 'near'], ['Travel', 'near']]);
    expect(await budgetMonth(household, budget, 'Travel')).toMatchObject({ category_amount: 36, category_available: 40 });
  });

  it('reports a yearly line as a twelfth of it each month and the whole of it over the year', async () => {
    const { em, groceries, household } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 600, category: groceries, recurrency: Recurrency.ANNUALLY, year: 2026 }] });

    expect(await budgetMonth(household, budget, 'Groceries')).toMatchObject({ category_available: 50 });
    expect((await report(household, { from: utcDay('2026-11-01'), to: '2026-11-30T23:59:59.999Z' })).data).toMatchObject([{ budgeted: 50 }]);
    expect((await report(household, { from: utcDay('2026-01-01'), to: '2026-12-31T23:59:59.999Z' })).data).toMatchObject([{ budgeted: 600 }]);
  });

  it('reports what the budget page spent: refunds taken off and pending payments counted', async () => {
    const { em, groceries, household } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 200, category: groceries, year: 2026 }] });
    await addTransaction(em, household, { amount: -100, category: groceries, date: new Date('2026-11-05T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: 40, category: groceries, date: new Date('2026-11-07T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -30, category: groceries, date: new Date('2026-11-09T12:00:00Z'), status: 'PENDING' });

    expect(await budgetMonth(household, budget, 'Groceries')).toMatchObject({ category_amount: 90 });
    expect((await report(household, { from: utcDay('2026-11-01'), to: '2026-11-30T23:59:59.999Z' })).data).toMatchObject([{ actual: 90, budgeted: 200 }]);
    expect((await report(household)).data).toMatchObject([{ actual: 90, budgeted: 200 }]);
  });
  it('reports a month as its budget page shows it to a viewer east of UTC', async () => {
    const { em, groceries, household } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 200, category: groceries, months: [7, 8], year: 2026 }] });
    // 1 August 00:30 in Lisbon, but 31 July on the UTC calendar a budget month runs on.
    await addTransaction(em, household, { amount: -10, category: groceries, date: new Date('2026-07-31T23:30:00Z'), status: 'BOOKED' });
    const lisbon = (from: string, to: string) => report(household, { from, timezone: 'Europe/Lisbon', to });

    expect(await budgetMonth(household, budget, 'Groceries', 2026, 7)).toMatchObject({ category_amount: 10 });
    expect(await budgetMonth(household, budget, 'Groceries', 2026, 8)).toMatchObject({ category_amount: 0 });
    expect((await lisbon('2026-06-30T23:00:00.000Z', '2026-07-31T22:59:59.999Z')).data).toMatchObject([{ actual: 10 }]);
    expect((await lisbon('2026-07-31T23:00:00.000Z', '2026-08-31T22:59:59.999Z')).data).toMatchObject([{ actual: 0 }]);
  });

  it('reports nothing spent in a month that links no account, as its budget page does', async () => {
    const { em, groceries, household } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ amount: 200, category: groceries, year: 2026 }] });
    await addTransaction(em, household, { amount: -60, category: groceries, date: new Date('2026-11-05T12:00:00Z'), status: 'BOOKED' });
    const november = { from: utcDay('2026-11-01'), to: '2026-11-30T23:59:59.999Z' };

    expect(await budgetMonth(household, budget, 'Groceries')).toMatchObject({ category_amount: 0 });
    expect((await report(household, november)).data).toMatchObject([{ actual: 0, budgeted: 200 }]);
    expect((await report(household, november, [household.account.accountKey])).data).toMatchObject([{ actual: 0, budgeted: 200 }]);
  });
});
