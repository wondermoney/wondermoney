import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { randomUUID } from 'node:crypto';

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { Currency } from '@entity/Currency';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { PortfolioSnapshot } from '@entity/PortfolioSnapshot';
import { Tag } from '@entity/Tag';
import reportRoutes from '@route/reports';

import { itSendsTheDocumentedCsv } from './__helpers__/documented-csv';
import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const AUTUMN = 'fromDate=2026-09-01T00:00:00.000Z&toDate=2026-11-30T23:59:59.999Z&timezone=UTC';

describe('the report responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const reports = tenantHttp('/v1/reports', reportRoutes);

  /** Four months of income and spending, in a category, a subcategory and none, and a payment no rate converts. */
  const autumn = async (household: Household) => {
    const em = db.em();
    const food = await addCategory(em, household, 'Food');
    const groceries = await addCategory(em, household, 'Groceries', food);
    // A month of net worth is known once an account exists.
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { createdAt: new Date('2026-08-01T00:00:00Z') });
    for (const month of ['2026-08', '2026-09', '2026-10', '2026-11']) {
      const on = (day: string) => new Date(`${month}-${day}T12:00:00Z`);
      await addTransaction(em, household, { amount: 1000, appuserCurrencyBalance: 1000, category: await addCategory(em, household, `Salary ${month}`), date: on('01'), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -60, appuserCurrencyBalance: 940, category: food, date: on('05'), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -40, appuserCurrencyBalance: 900, category: groceries, date: on('10'), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -10, appuserCurrencyBalance: 890, date: on('15'), status: 'BOOKED' });
    }
    const krona = em.create(Currency, { code: 'SEK', num: '752' }, { partial: true });
    await addTransaction(em, household, { account: await addAccount(em, household, { name: 'Savings' }), amount: -7, category: food, currency: krona, date: new Date('2026-11-20T12:00:00Z'), status: 'BOOKED' });
    return { food, groceries };
  };

  /** A portfolio worth 1000 and then 1300, with a purchase and a dividend between the two. */
  const portfolio = async (household: Household) => {
    const { asset, em, portfolio: shares } = await seedPortfolio(db.em(), household);
    const euro = await em.findOneOrFail(Currency, { code: 'EUR' });
    for (const [day, value] of [['2026-08-31', 1000], ['2026-10-31', 1200], ['2026-11-30', 1300]] as const) {
      em.create(PortfolioSnapshot, { appuserCurrencyKey: euro, appuserCurrencyTotalValue: value, currencyKey: euro, portfolioKey: shares, snapshotDate: new Date(`${day}T00:00:00Z`), totalValue: value }, { partial: true });
    }
    for (const [name, amount] of [['BUY', 100], ['DIVIDEND', 5]] as const) {
      const type = await em.findOneOrFail(FinancialTransactionType, { name });
      em.create(FinancialTransaction, { appuserKey: household.appuser, financialAssetKey: asset, financialTransactionTypeKey: type, internalTransactionId: randomUUID(), portfolioKey: shares, quantity: 1, settlementAmount: amount, settlementCurrencyKey: euro, settlementUnitAmount: amount, tenantKey: household.tenant, transactionDate: new Date('2026-10-15T00:00:00Z') }, { partial: true });
    }
    await em.flush();
  };

  const report = (household: Household, path: string, query = AUTUMN) => reports.as(household.appuser).get(`/v1/reports/${path}?${query}`);

  const cases: DocumentedCase[] = [
    ...['cashflow', 'sankey', 'spending-by-category'].map((name) => ({
      call: async (household: Household) => {
        await autumn(household);
        return report(household, name);
      },
      route: `GET /v1/reports/${name}`,
    })),
    {
      call: async (household) => {
        const { food } = await autumn(household);
        const em = db.em();
        const tag = em.create(Tag, { color: '#aabbcc', name: 'Holiday', tenantKey: household.tenant }, { partial: true });
        await em.flush();
        return report(household, 'cashflow', `${AUTUMN}&accountKeys=${household.account.accountKey}&categoryKeys=${food.categoryKey}&currencyKey=EUR&memberKeys=shared&merchantKeys=1&tagKeys=${tag.tagKey}&includePending=true`);
      },
      emptyLists: ['data'],
      route: 'GET /v1/reports/cashflow',
      variant: 'every filter',
    },
    {
      call: async (household) => {
        await autumn(household);
        return report(household, 'month-comparison', 'base=2026-11&compare=2026-10&timezone=UTC');
      },
      route: 'GET /v1/reports/month-comparison',
    },
    {
      call: async (household) => {
        await autumn(household);
        return report(household, 'spending-vs-normal', 'month=2026-11&timezone=UTC');
      },
      route: 'GET /v1/reports/spending-vs-normal',
    },
    {
      call: async (household) => {
        await autumn(household);
        return report(household, 'net-worth-history', `${AUTUMN}&includeIncomplete=true`);
      },
      route: 'GET /v1/reports/net-worth-history',
    },
    {
      call: async (household) => {
        await portfolio(household);
        return report(household, 'portfolio-performance');
      },
      route: 'GET /v1/reports/portfolio-performance',
    },
  ];

  itAnswersAsDocumented(db, cases);

  describe('as CSV', () => {
    itSendsTheDocumentedCsv(db, [
      ...['cashflow', 'net-worth-history', 'sankey', 'spending-by-category'].map((name) => ({
        call: async (household: Household) => {
          await autumn(household);
          return report(household, `${name}.csv`);
        },
        route: `GET /v1/reports/${name}.csv`,
      })),
      {
        call: async (household) => {
          await autumn(household);
          return report(household, 'month-comparison.csv', 'base=2026-11&compare=2026-10&timezone=UTC');
        },
        route: 'GET /v1/reports/month-comparison.csv',
      },
      {
        call: async (household) => {
          const { groceries } = await autumn(household);
          await addBudget(db.em(), household, { lines: [{ accounts: [household.account], amount: 100, category: groceries, year: 2026 }] });
          return report(household, 'budget-vs-actual.csv');
        },
        route: 'GET /v1/reports/budget-vs-actual.csv',
      },
      {
        call: async (household) => {
          await portfolio(household);
          return report(household, 'portfolio-performance.csv');
        },
        route: 'GET /v1/reports/portfolio-performance.csv',
      },
    ]);
  });
});
