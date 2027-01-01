import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addCategory, addMerchant, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Tag } from '@entity/Tag';
import { TransactionTag } from '@entity/TransactionTag';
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
    const food = await addCategory(em, household, 'Food');
    const category = await addCategory(em, household, 'Groceries', food);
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
    template.accounts.add(household.account);
    await em.flush();
    return { category, em, food, household, now, range: budgetPeriodRange(budget, month.year, month.month), template };
  }

  it('uses the same current budget period for actual spending when dates are omitted', async () => {
    const { category, em, household, now, range } = await setUp();
    await addTransaction(em, household, { amount: -17, category, date: range.start, status: 'BOOKED' });
    // 15 August 00:30 in Lisbon, but 14 August on the UTC calendar a budget month runs on: the
    // previous month's, on the budget page and so in the report.
    await addTransaction(em, household, { amount: -8, category, date: new Date('2026-08-14T23:30:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -90, category, date: new Date(range.start.getTime() - 86_400_000), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -64, category, date: new Date(now.getTime() + 86_400_000), status: 'BOOKED' });

    const result = await getBudgetVsActualReport({ filters, tenant: household.tenant, user: household.appuser });

    expect(result.data).toMatchObject([{ actual: 17, budgeted: 200 }]);
  });

  it('leaves an adjustment out of the plan it compares with', async () => {
    const { em, household, template } = await setUp();
    template.rolloverEnabled = true;
    template.adjustment = 400;
    await em.flush();

    const result = await getBudgetVsActualReport({ filters, tenant: household.tenant, user: household.appuser });

    expect(result.data).toMatchObject([{ budgeted: 200 }]);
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

  it('keeps only the allocations of the selected categories', async () => {
    const { category, em, food, household, range, template } = await setUp();
    const travel = await addCategory(em, household, 'Travel', food);
    em.create(BudgetTemplateCategory, {
      amountBudgeted: 90, budgetKey: template.budgetKey, categoryKey: travel, month: template.month, year: template.year,
    }, { partial: true });
    await em.flush();

    const report = () => getBudgetVsActualReport({
      filters: { ...filters, categoryKeys: [String(category.categoryKey)] }, tenant: household.tenant, user: household.appuser,
    });
    expect((await report()).data).toMatchObject([{ actual: 0, budgeted: 200, categoryKey: String(category.categoryKey) }]);

    await addTransaction(em, household, { amount: -19, category, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -31, category: travel, date: range.start, status: 'BOOKED' });
    expect((await report()).data).toMatchObject([{ actual: 19, budgeted: 200, categoryKey: String(category.categoryKey) }]);
  });

  it('includes the subcategories of a selected budget group only once', async () => {
    const { category, em, food, household, range } = await setUp();
    await addTransaction(em, household, { amount: -19, category, date: range.start, status: 'BOOKED' });

    const report = (keys: number[]) => getBudgetVsActualReport({
      filters: { ...filters, categoryKeys: keys.map(String) }, tenant: household.tenant, user: household.appuser,
    });

    const expected = [{ actual: 19, budgeted: 200, categoryKey: String(category.categoryKey) }];
    expect((await report([food.categoryKey])).data).toMatchObject(expected);
    expect((await report([food.categoryKey, category.categoryKey])).data).toMatchObject(expected);
  });

  it('intersects selected report accounts with the accounts tracked by the budget', async () => {
    const { category, em, household, range, template } = await setUp();
    const second = await addAccount(em, household, { name: 'Second tracked account' });
    const outside = await addAccount(em, household, { name: 'Untracked account' });
    template.accounts.add(second);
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
  it('counts no other household\'s spending, even on an account key the report names', async () => {
    const { category, em, household, range } = await setUp();
    const other = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12, category, date: range.start, status: 'BOOKED' });
    // Another household's row, categorized in this household's category.
    await addTransaction(em, other, { amount: -500, category, date: range.start, status: 'BOOKED' });
    const run = (accountKeys?: number[]) => getBudgetVsActualReport({
      filters: { ...filters, accountKeys: accountKeys?.map(String), fromDate: range.start.toISOString(), toDate: range.end.toISOString() },
      tenant: household.tenant,
      user: household.appuser,
    });

    expect((await run()).data).toMatchObject([{ actual: 12 }]);
    expect((await run([other.account.accountKey])).data).toMatchObject([{ actual: 0 }]);
  });

  it('narrows the budget\'s spending by merchant, tag and member currency', async () => {
    const { category, em, household, range } = await setUp();
    const market = await addMerchant(em, household, 'Market');
    const usd = await currencyFor(em, 'USD');
    em.create(ExchangeRate, { date: range.start, fromCurrency: usd, rate: 1, toCurrency: household.currency }, { partial: true });
    const tagged = await addTransaction(em, household, { amount: -20, category, date: range.start, merchant: market, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -7, category, date: range.start, status: 'BOOKED' });
    await addTransaction(em, household, { amount: -3, category, currency: usd, date: range.start, merchant: market, status: 'BOOKED' });
    const tag = em.create(Tag, { color: '#123456', createdByAppuserKey: household.appuser, name: 'weekly shop', tenantKey: household.tenant }, { partial: true });
    em.create(TransactionTag, { tagKey: tag, tenantKey: household.tenant, transactionKey: tagged }, { partial: true });
    await em.flush();
    const run = (narrowing: { currencyKey?: string; merchantKeys?: string[]; tagKeys?: string[] }) => getBudgetVsActualReport({
      filters: { ...filters, ...narrowing, fromDate: range.start.toISOString(), toDate: range.end.toISOString() },
      tenant: household.tenant,
      user: household.appuser,
    });

    expect((await run({ merchantKeys: [String(market.transactionMerchantKey)] })).data).toMatchObject([{ actual: 23 }]);
    expect((await run({ tagKeys: [String(tag.tagKey)] })).data).toMatchObject([{ actual: 20 }]);
    expect((await run({ currencyKey: 'EUR' })).data).toMatchObject([{ actual: 27 }]);
    expect((await run({})).data).toMatchObject([{ actual: 30 }]);
  });
});
