import { describe, expect, it, vi } from 'vitest';

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { TransactionSplit } from '@entity/TransactionSplit';
import { Recurrency } from '@utils/budget';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { withRollover } from '../budget-rollover.service';
import { getBudgetRowSpending, getBudgetSpending } from '../spending';

/*
 * A budget category's spending is the sum of its transactions, however many accounts the
 * budget's categories are linked to. Account links say which accounts count, not how often.
 */
describe('monthly budget spending and linked accounts', () => {
  const db = useTestDatabase();

  it('shares split lines across budget rows without counting private or excluded spending', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const privateAccount = await addAccount(em, household, { isPrivate: true, owner: await addPartner(em, household) });
    const accounts = [household.account, privateAccount];
    const home = await addCategory(em, household, 'Home');
    const repairs = await addCategory(em, household, 'Repairs', home);
    const decor = await addCategory(em, household, 'Decor', home);
    const savings = await addCategory(em, household, 'Savings', home);
    savings.countsAsSpending = false;
    const { budget } = await addBudget(em, household, {
      lines: [repairs, decor, savings].map((category) => ({ accounts, amount: 100, category, months: [7], year: 2026 })),
    });
    const booked = { date: new Date('2026-07-14'), status: 'BOOKED' } as const;
    const split = await addTransaction(em, household, { ...booked, amount: -90, category: repairs });
    const line = { tenantKey: household.tenant, transactionKey: split };
    em.create(TransactionSplit, { ...line, amount: -50, categoryKey: repairs, position: 0 }, { partial: true });
    em.create(TransactionSplit, { ...line, amount: -40, categoryKey: decor, position: 1 }, { partial: true });
    await addTransaction(em, household, { ...booked, account: privateAccount, amount: -70, category: decor });
    await addTransaction(em, household, { ...booked, amount: -80, category: savings });
    await addTransaction(em, household, { ...booked, amount: -15, category: decor });

    const rows = await budgetRows(em, budget.budgetKey);
    const input = {
      accountKeys: accounts.map((account) => account.accountKey), currency: household.currency, periodStartDay: 1,
      templateKeys: rows.map((row) => row.budgetTemplateCategoryKey), tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey,
    };
    const { categories } = await getBudgetSpending({ ...input, period: 'monthly' });
    const spending = await getBudgetRowSpending(input, em);
    expect(Object.fromEntries(categories.map((row) => [row.category_key, row.category_amount]))).toEqual({
      [decor.categoryKey]: 55, [home.categoryKey]: 105, [repairs.categoryKey]: 50, [savings.categoryKey]: 0,
    });
    expect(rows.map((row) => spending.get(row.budgetTemplateCategoryKey)?.spent)).toEqual([50, 55, 0]);
  });

  it.each([1, 2, 3])('counts a transaction once when a budget row is linked to %i account(s)', async (accountCount) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries', await addCategory(em, household, 'Food'));
    const accounts = [household.account];
    for (let index = 1; index < accountCount; index += 1) {
      accounts.push(em.create(Account, { accountName: `Account ${index}`, accountOwnerAppuserKey: household.appuser, balance: 0, closed: false, currencyKey: household.currency, isPrivate: false, tenantKey: household.tenant }, { partial: true }));
    }
    const budget = em.create(Budget, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Home', numAdults: 1, numDependents: 0, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    // Keys are serial in production, so some budget row's key always equals some budget's key.
    const template = em.create(BudgetTemplateCategory, { amountBudgeted: 100, budgetKey: budget, budgetTemplateCategoryKey: budget.budgetKey, categoryKey: groceries, month: 7, year: 2026 }, { partial: true });
    template.accounts.add(accounts);
    await em.flush();
    await addTransaction(em, household, { amount: -10, category: groceries, date: new Date('2026-07-15T12:00:00Z'), status: 'BOOKED' });

    const { categories: rows } = await getBudgetSpending({ accountKeys: accounts.map((account) => account.accountKey), currency: household.currency, period: 'monthly', periodStartDay: 1, templateKeys: [template.budgetTemplateCategoryKey], tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });

    expect(rows.find((row) => row.child_category_name === 'Groceries')).toMatchObject({ category_amount: 10 });
    expect(rows.find((row) => row.child_category_name === null && row.parent_category_name === 'Food')).toMatchObject({ category_amount: 10 });
  });

  it.each(['monthly', 'annual'] as const)('keeps same-named parent plans separate in %s budget data', async (period) => {
    const em = db.em();
    const household = await seedHousehold(em);
    const first = await addCategory(em, household, 'Home');
    const second = await addCategory(em, household, 'Home');
    const repairs = await addCategory(em, household, 'Repairs', first);
    const decor = await addCategory(em, household, 'Decor', second);
    const budget = em.create(Budget, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Home', numAdults: 1, numDependents: 0, tenantKey: household.tenant }, { partial: true });
    const templates = [
      { amount: 40, category: repairs },
      { amount: 100, category: decor },
    ].map(({ amount, category }) => em.create(BudgetTemplateCategory, { amountBudgeted: amount, budgetKey: budget, categoryKey: category, month: 7, recurrency: Recurrency.MONTHLY, year: 2026 }, { partial: true }));
    await em.flush();

    const { categories } = await getBudgetSpending({ accountKeys: [household.account.accountKey], currency: household.currency, period, periodStartDay: 1, templateKeys: templates.map((row) => row.budgetTemplateCategoryKey), tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey });
    const parents = withRollover(categories, new Map()).filter((row) => row.child_category_name === null);

    expect(parents.find((row) => row.category_key === first.categoryKey)?.category_available).toBe(40);
    expect(parents.find((row) => row.category_key === second.categoryKey)?.category_available).toBe(100);
    expect(categories.find((row) => row.category_key === repairs.categoryKey)).toMatchObject({ parent_category_key: first.categoryKey });
    expect(categories.find((row) => row.category_key === decor.categoryKey)).toMatchObject({ parent_category_key: second.categoryKey });
  });
});
