import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import reportRoutes from '@route/reports';

/*
 * Every report file states each amount in its currency's decimals: none in yen, two in euros, three
 * in dinars. The amounts are stored with four, as a converted amount is. The euro columns are what
 * the files held when every currency had two.
 */
describe('the decimals of the report files', () => {
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const reports = tenantHttp('/v1/reports', reportRoutes);
  const PERIOD = 'fromDate=2026-08-01T00:00:00.000Z&toDate=2026-09-30T23:59:59.999Z&timezone=UTC';

  async function household(code: string) {
    const em = db.em();
    const owner = await seedHousehold(em);
    const currency = await currencyFor(em, code);
    const { portfolio } = await seedPortfolio(em, owner);
    for (const [day, value] of [['2026-07-31', 1000.1234], ['2026-09-30', 1100.5678]] as const) {
      em.create(PortfolioSnapshot, { appuserCurrencyKey: currency, appuserCurrencyTotalValue: value, currencyKey: currency, portfolioKey: portfolio, snapshotDate: new Date(`${day}T00:00:00Z`), totalValue: value }, { partial: true });
    }
    owner.appuser.currencyKey = currency;
    const { account } = owner;
    account.currencyKey = currency;
    const food = await addCategory(em, owner, 'Food');
    const groceries = await addCategory(em, owner, 'Groceries', food);
    const salary = await addCategory(em, owner, 'Salary');
    const book = (amount: number, category: typeof food, day: string) => addTransaction(em, owner, { account, amount, category, currency, date: new Date(`${day}T12:00:00Z`), status: 'BOOKED' });
    await book(1000.4567, salary, '2026-08-01');
    await book(-33.3335, groceries, '2026-08-05');
    await book(-20.1112, groceries, '2026-09-05');
    const budget = em.create(Budget, { appuserKey: owner.appuser, currencyKey: currency, name: 'Home', numAdults: 1, numDependents: 0, tenantKey: owner.tenant }, { partial: true });
    const template = em.create(BudgetTemplateCategory, { amountBudgeted: 100.0055, budgetKey: budget, categoryKey: groceries, month: 8, year: 2026 }, { partial: true });
    template.accounts.add(account);
    await em.flush();
    await em.getConnection().execute(
      'update "account" set "created_at" = ?, "balance" = 1000.4567, "appuser_currency_balance" = 1000.4567, "opening_balance" = 1000.4567, "opening_balance_date" = ? where "account_key" = ?',
      [new Date('2026-07-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z'), account.accountKey],
    );
    const rows = async (report: string, query = PERIOD) => {
      const response = await reports.as(owner.appuser).get(`/v1/reports/${report}.csv?${query}`);
      expect(response.status).toBe(200);
      return response.text.trim().split('\n').slice(1);
    };
    return { groceries, rows };
  }

  it.each([
    {
      budget: '100,33,67,33.00', code: 'JPY', groceries: '53', months: ['1000,33,967', '0,20,-20'], portfolio: '1000,0,101,10.10,0,1101',
      sankey: ['1000', '53', '53', '53', '53'], versus: '20,33,-13,-39.39', worth: '1000,1000,0',
    },
    {
      budget: '100.01,33.33,66.68,33.33', code: 'EUR', groceries: '53.44', months: ['1000.46,33.33,967.13', '0.00,20.11,-20.11'], portfolio: '1000.12,0.00,100.45,10.04,0.00,1100.57',
      sankey: ['1000.46', '53.44', '53.44', '53.44', '53.44'], versus: '20.11,33.33,-13.22,-39.66', worth: '1000.46,1000.46,0.00',
    },
    {
      budget: '100.006,33.334,66.672,33.33', code: 'KWD', groceries: '53.445', months: ['1000.457,33.334,967.123', '0.000,20.111,-20.111'], portfolio: '1000.123,0.000,100.445,10.04,0.000,1100.568',
      sankey: ['1000.457', '53.445', '53.445', '53.445', '53.445'], versus: '20.111,33.334,-13.223,-39.67', worth: '1000.457,1000.457,0.000',
    },
  ])('are those of $code', async ({ budget, code, groceries, months, portfolio, sankey, versus, worth }) => {
    const { groceries: category, rows } = await household(code);
    const key = String(category.categoryKey);

    expect(await rows('cashflow')).toEqual([`2026-08-01T00:00:00.000Z,${months[0]}`, `2026-09-01T00:00:00.000Z,${months[1]}`]);
    expect(await rows('spending-by-category')).toEqual([expect.stringMatching(new RegExp(`^${key},.*,Groceries,#000,${groceries.replace('.', '\\.')},2,100\\.00$`, 'u'))]);
    expect(await rows('budget-vs-actual')).toEqual([`${key},Groceries,#000,${budget}`]);
    expect(await rows('month-comparison', 'base=2026-09&compare=2026-08&timezone=UTC')).toEqual(expect.arrayContaining([
      expect.stringMatching(new RegExp(`^2026-09,${months[1]!.replaceAll('.', '\\.')},$`, 'u')),
      `${key},Groceries,#000,${versus}`,
    ]));
    expect((await rows('sankey')).map((row) => row.split(',').at(-1)).filter((value) => /^\d/u.test(value ?? ''))).toEqual(sankey);
    expect((await rows('portfolio-performance'))[0]).toContain(`,${code},${portfolio},`);
    expect(await rows('net-worth-history')).toEqual(['08', '09'].map((month) => `2026-${month}-01T00:00:00.000Z,${worth},${code},true`));
  });
});
