import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addCategory, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { budgetMonthOf, budgetPeriodRange } from '@service/budget/budget-period';
import { Recurrency } from '@utils/budget';

import { getBudgetVsActualReport } from '../budgetVsActual.service';

describe('budget vs actual transaction scope', () => {
  const db = useTestDatabase();
  const filters = { includePending: false, includeTransfers: false, timezone: 'Europe/Lisbon' };

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-08-20T14:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setUp() {
    const em = db.em();
    const household = await seedHousehold(em);
    const category = await addCategory(em, household, 'Groceries');
    const budget = em.create(Budget, {
      appuserKey: household.appuser,
      currencyKey: household.currency,
      name: 'Home',
      numAdults: 1,
      numDependents: 0,
      periodStartDay: 15,
      tenantKey: household.tenant,
    }, { partial: true });
    const now = new Date();
    const month = budgetMonthOf(budget, now);
    const template = em.create(BudgetTemplateCategory, { ...month, amountBudgeted: 200, budgetKey: budget, categoryKey: category }, { partial: true });
    await em.flush();
    return { category, em, household, now, range: budgetPeriodRange(budget, month.year, month.month), template };
  }

  it('uses the same current budget period for actual spending when dates are omitted', async () => {
    const { category, em, household, now, range } = await setUp();
    await addTransaction(em, household, { amount: -17, category, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -8, category, date: new Date('2026-08-14T23:30:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -90, category, date: new Date(range.start.getTime() - 86_400_000), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -64, category, date: new Date(now.getTime() + 86_400_000), status: 'BOOKED' });

    const result = await getBudgetVsActualReport({ filters, tenant: household.tenant, user: household.appuser });

    expect(result.data).toMatchObject([{ actual: 25, budgeted: 200 }]);
  });

  it('uses the monthly plan for a quarterly allocation', async () => {
    const { category, em, household, range, template } = await setUp();
    template.amountBudgeted = 300;
    template.recurrency = Recurrency.QUARTERLY;
    await em.flush();
    await addTransaction(em, household, { amount: -125, category, date: range.start, status: 'BOOKED' });

    const result = await getBudgetVsActualReport({ filters, tenant: household.tenant, user: household.appuser });

    expect(result.data).toMatchObject([{ actual: 125, budgeted: 100, percentUsed: 125, variance: -25 }]);
  });

  it('keeps the allocation covering a selected subcategory and omits unrelated allocations', async () => {
    const { category, em, household, range, template } = await setUp();
    const selected = await addCategory(em, household, 'Produce', category);
    const unrelated = await addCategory(em, household, 'Travel');
    em.create(BudgetTemplateCategory, {
      amountBudgeted: 90, budgetKey: template.budgetKey, categoryKey: unrelated, month: template.month, year: template.year,
    }, { partial: true });
    await em.flush();

    const report = () => getBudgetVsActualReport({
      filters: { ...filters, categoryKeys: [String(selected.categoryKey)] }, tenant: household.tenant, user: household.appuser,
    });
    expect((await report()).data).toMatchObject([{ actual: 0, budgeted: 200, categoryKey: String(category.categoryKey) }]);

    await addTransaction(em, household, { amount: -19, category: selected, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -31, category, date: range.start, status: 'BOOKED' });
    expect((await report()).data).toMatchObject([{ actual: 19, budgeted: 200, categoryKey: String(category.categoryKey) }]);
  });

  it('intersects selected report accounts with the accounts tracked by the budget', async () => {
    const { category, em, household, range, template } = await setUp();
    const second = await addAccount(em, household, { name: 'Second tracked account' });
    const outside = await addAccount(em, household, { name: 'Untracked account' });
    template.accounts.add(household.account, second);
    await em.flush();
    await addTransaction(em, household, { amount: -39, category, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { account: second, amount: -17, category, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { account: outside, amount: -92, category, date: range.start, status: 'BOOKED' });
    const run = (accountKeys: number[]) => getBudgetVsActualReport({
      filters: { ...filters, accountKeys: accountKeys.map(String), fromDate: range.start.toISOString(), toDate: range.end.toISOString() },
      tenant: household.tenant,
      user: household.appuser,
    });

    expect((await run([second.accountKey, outside.accountKey])).data).toMatchObject([{ actual: 17 }]);
    expect((await run([outside.accountKey])).data).toMatchObject([{ actual: 0 }]);
  });
});
