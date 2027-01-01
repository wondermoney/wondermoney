import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
// Attachments need an S3-compatible store; the listing only presigns a view link.
vi.mock('@service/storage/s3', () => ({
  default: {
    generatePresignedViewUrl: () => Promise.resolve('https://files.example.test/receipt.pdf?signature=test'),
    getFilesBucketName: () => 'files',
    isEnabled: () => true,
  },
}));

import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { Loan } from '@entity/Loan';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tag } from '@entity/Tag';
import { TransactionAttachment } from '@entity/TransactionAttachment';
import accountRoutes from '@route/account';
import budgetRoutes from '@route/budget';
import categoryRoutes from '@route/category';
import configRoutes from '@route/configs';
import goalRoutes from '@route/goal';
import loanRoutes from '@route/loan';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { RecurringAmountType, RecurringCadence, RecurringSeriesStatus } from '@service/recurring/recurring-types';

import { OPERATIONS } from '../route-catalog';

/*
 * The public OpenAPI document against what the routes really send. A client generated from the
 * document reads these shapes, so a documented field the route does not send, or a body it does
 * not answer with, breaks that client. Each case calls the real router on the test database and
 * checks the response against the route's catalog entry: the success status, and either the
 * documented body or no JSON body. The documented body is checked whole: it parses (required
 * fields, types, nullability), and no object in it, however deep, carries a field the document
 * does not name (the catalog's schemas pass unknown keys through, so parsing alone would not
 * notice). A route that answers a body only sometimes (`bodyOnlyWhen`) has a case for each outcome.
 */

interface ZodDef {
  element?: z.ZodType;
  getter?: () => z.ZodType;
  in?: z.ZodType;
  innerType?: z.ZodType;
  options?: z.ZodType[];
  shape?: Record<string, z.ZodType>;
  type: string;
  valueType?: z.ZodType;
}

const defOf = (schema: z.ZodType) => (schema as unknown as { _zod: { def: ZodDef } })._zod.def;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every field `value` carries that `schema` does not document, as paths (`transactions[].splits[].notes`). */
function undocumentedFields(schema: z.ZodType, value: unknown, path = ''): string[] {
  const def = defOf(schema);
  switch (def.type) {
    case 'array': {
      const element = def.element;
      return Array.isArray(value) && element ? value.flatMap((item) => undocumentedFields(element, item, `${path}[]`)) : [];
    }
    case 'default':
    case 'optional':
      return value === undefined || !def.innerType ? [] : undocumentedFields(def.innerType, value, path);
    case 'lazy':
      return def.getter ? undocumentedFields(def.getter(), value, path) : [];
    case 'nullable':
      return value === null || !def.innerType ? [] : undocumentedFields(def.innerType, value, path);
    case 'object': {
      if (!isRecord(value) || !def.shape) return [];
      const shape = def.shape;
      const extra = Object.keys(value).filter((key) => !(key in shape)).map((key) => `${path}.${key}`);
      return [...extra, ...Object.entries(shape).flatMap(([key, field]) => undocumentedFields(field, value[key], `${path}.${key}`))];
    }
    case 'pipe':
      return def.in ? undocumentedFields(def.in, value, path) : [];
    case 'record': {
      const valueType = def.valueType;
      return isRecord(value) && valueType ? Object.entries(value).flatMap(([key, item]) => undocumentedFields(valueType, item, `${path}.${key}`)) : [];
    }
    case 'union': {
      // The option the value parses as; parsing reports a value that matches none.
      const matching = (def.options ?? []).filter((option) => option.safeParse(value).success);
      const candidates = matching.map((option) => undocumentedFields(option, value, path));
      return candidates.sort((a, b) => a.length - b.length)[0] ?? [];
    }
    default:
      return [];
  }
}

describe('documented responses match the API', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const accounts = tenantHttp('/v1/account', accountRoutes, { enqueue: { send: () => Promise.resolve('job-1'), sendAfter: () => Promise.resolve(null) } });
  const budgets = tenantHttp('/v1/budget', budgetRoutes);
  const categories = tenantHttp('/v1/category', categoryRoutes);
  const configs = tenantHttp('/v1/configs', configRoutes);
  const goals = tenantHttp('/v1/goals', goalRoutes);
  const loans = tenantHttp('/v1/loan', loanRoutes);
  const expense = (household: Household) => addTransaction(db.em(), household, { amount: -12.5, date: new Date(), status: 'BOOKED' });
  const thisYear = new Date().getFullYear();
  const nextYear = `${thisYear + 1}-06-30`;
  const budgetWithOneCategory = async (household: Household) => {
    const category = await addCategory(db.em(), household, 'Groceries');
    const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, category, year: thisYear }] });
    const january = await db.em().findOneOrFail(BudgetTemplateCategory, { budgetKey: { budgetKey: budget.budgetKey }, month: 1 });
    return { budget, category, january };
  };

  /**
   * A budget that fills every part of a month, a year and a forecast: an account, spending in a
   * subcategory that rolls over with an adjustment, a recurring payment expected in another, an
   * income, and a goal the budget counts.
   */
  const fullBudget = async (household: Household) => {
    const em = db.em();
    const food = await addCategory(em, household, 'Food');
    const groceries = await addCategory(em, household, 'Groceries', food);
    const restaurants = await addCategory(em, household, 'Restaurants', food);
    const line = { accounts: [household.account], year: thisYear };
    const { budget } = await addBudget(em, household, { lines: [{ ...line, adjustment: 20, amount: 100, category: groceries, rolloverEnabled: true }, { ...line, amount: 50, category: restaurants }] });
    await addTransaction(em, household, { amount: -30, category: groceries, date: new Date(), status: 'BOOKED' });
    em.create(RecurringSeries, { accountKey: household.account, amountType: RecurringAmountType.fixed, appuserKey: household.appuser, averageAmount: 12, cadence: RecurringCadence.weekly, categoryKey: restaurants, confidenceScore: 100, currencyKey: household.currency, displayName: 'Meal box', expectedAmount: 12, nextExpectedAt: new Date(Date.now() + 86_400_000), normalizedMerchantKey: 'meal box', status: RecurringSeriesStatus.confirmed, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    await budgets.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ amount: 1850.5, isRecurrent: true, name: 'Net salary', recurrency: 'MONTHLY' }] }).expect(200);
    await createGoal(household, { monthlyContributionTarget: 50, name: 'Holiday', targetAmount: 500 });
    return budget;
  };

  /**
   * A ledger that fills the optional parts of a transaction row: a categorized expense (in a
   * child category) at a merchant, tagged, with a refund linked to it; a split expense; and an
   * empty manual account, which the list shows as its opening-balance row.
   */
  const richLedger = async (household: Household) => {
    const em = db.em();
    const groceries = await addCategory(em, household, 'Groceries');
    const supermarket = await addCategory(em, household, 'Supermarket', groceries);
    const transport = await addCategory(em, household, 'Transport');
    const merchant = await addMerchant(em, household, 'Corner shop');
    const spent = await addTransaction(em, household, { amount: -40, category: supermarket, date: new Date(), merchant, status: 'BOOKED' });
    const refund = await addTransaction(em, household, { amount: 10, date: new Date(), merchant, status: 'BOOKED', type: household.types.income });
    const split = await addTransaction(em, household, { amount: -30, category: groceries, date: new Date(), status: 'PENDING' });
    const tag = em.create(Tag, { color: '#336699', name: 'Holiday', tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const as = accounts.as(household.appuser);
    await as.put(`/v1/account/transaction/${spent.transactionKey}/tags`).send({ tagIds: [tag.tagKey] }).expect(200);
    await as.post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`).send({ amount: 10, expenseTransactionId: spent.transactionKey }).expect(201);
    await as.put(`/v1/account/transaction/${split.transactionKey}/splits`).send([{ amount: -20, categoryId: supermarket.categoryKey, notes: 'Food' }, { amount: -10, categoryId: transport.categoryKey }]).expect(200);
    await addAccount(em, household, { balance: 75, name: 'Cash' });
    return { groceries, merchant, refund, spent, split, supermarket, tag, transport };
  };

  const createGoal = async (household: Household, body: Record<string, unknown> = { name: 'Holiday', targetAmount: 500, targetDate: nextYear }) => {
    const response = await goals.as(household.appuser).post('/v1/goals').send(body).expect(201);
    return (response.body as { goal: { goalKey: number } }).goal.goalKey;
  };
  /** A goal holding 100, linked to the household's account. */
  const fundedGoal = async (household: Household) => {
    const goalKey = await createGoal(household, { description: 'Two weeks away', monthlyContributionTarget: 50, name: 'Holiday', priority: 2, targetAmount: 500, targetDate: nextYear });
    const as = goals.as(household.appuser);
    await as.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    await as.post(`/v1/goals/${goalKey}/accounts`).send({ accountKey: household.account.accountKey }).expect(201);
    return goalKey;
  };
  const debtGoal = (household: Household) =>
    createGoal(household, { annualInterestRatePercent: 19.99, currentBalance: 1200, extraPayment: 25, minimumPayment: 60, name: 'Credit card', type: 'debt_paydown' });

  /**
   * `outcome` names which documented outcome the call produces, for a route with a body only
   * sometimes; `variant` names a case when a route has more than one.
   */
  const cases: { call: (household: Household) => Promise<{ body: unknown; headers: Record<string, string>; status: number }>; outcome?: 'body' | 'empty'; route: string; variant?: string }[] = [
    // -------------------------------------------------------------------------
    // Accounts
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get('/v1/account');
      },
      route: 'GET /v1/account',
    },
    {
      call: (household) => accounts.as(household.appuser).patch(`/v1/account/${household.account.accountKey}`).send({ accountName: 'Everyday' }),
      outcome: 'empty',
      route: 'PATCH /v1/account/:accountId',
    },
    {
      call: (household) => accounts.as(household.appuser).patch(`/v1/account/${household.account.accountKey}`).send({ openingBalance: 250.5, openingBalanceDate: '2026-01-01' }),
      outcome: 'body',
      route: 'PATCH /v1/account/:accountId',
    },
    {
      call: (household) =>
        accounts.as(household.appuser).post('/v1/account/offline').send({ currencyId: household.currency.currencyKey, currentBalance: 250, name: 'Savings' }),
      outcome: 'empty',
      route: 'POST /v1/account/offline',
    },
    {
      call: (household) =>
        accounts.as(household.appuser).post('/v1/account/offline').send({ currencyId: household.currency.currencyKey, currentBalance: 0, name: 'Cash', returnAccountKey: true }),
      outcome: 'body',
      route: 'POST /v1/account/offline',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/recent-transactions`);
      },
      route: 'GET /v1/account/:accountId/recent-transactions',
      variant: 'transactions',
    },
    {
      call: async (household) => {
        const cash = await addAccount(db.em(), household, { balance: 75, name: 'Cash' });
        return accounts.as(household.appuser).get(`/v1/account/${cash.accountKey}/recent-transactions`);
      },
      route: 'GET /v1/account/:accountId/recent-transactions',
      variant: 'opening balance',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get(`/v1/account/balance-series?fromDate=${new Date(Date.now() - 7 * 86_400_000).toISOString()}&timezone=Europe/Lisbon`);
      },
      route: 'GET /v1/account/balance-series',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/balance-series`);
      },
      route: 'GET /v1/account/:accountId/balance-series',
    },

    // -------------------------------------------------------------------------
    // Transactions
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get('/v1/account/transaction');
      },
      route: 'GET /v1/account/transaction',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get('/v1/account/transaction?limit=2&cursor=' + encodeURIComponent(`${Date.now() + 60_000}_1`));
      },
      route: 'GET /v1/account/transaction',
      variant: 'a later page',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get(`/v1/account/${household.account.accountKey}/transaction`);
      },
      route: 'GET /v1/account/:accountId/transaction',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get('/v1/account/transaction-merchants');
      },
      route: 'GET /v1/account/transaction-merchants',
    },
    {
      call: (household) => accounts.as(household.appuser).get('/v1/account/transaction-types'),
      route: 'GET /v1/account/transaction-types',
    },
    {
      call: async (household) => {
        const spent = await expense(household);
        const em = db.em();
        em.create(TransactionAttachment, { contentType: 'application/pdf', fileName: 'receipt.pdf', sizeBytes: 2048, storageKey: 'wmattachments/test/receipt.pdf', tenantKey: household.tenant, transactionKey: spent, uploadedByAppuserKey: household.appuser }, { partial: true });
        await em.flush();
        return accounts.as(household.appuser).get(`/v1/account/transaction/${spent.transactionKey}/attachments`);
      },
      route: 'GET /v1/account/transaction/:transactionId/attachments',
    },
    {
      call: async (household) => {
        const em = db.em();
        const entered = await expense(household);
        await addTransaction(em, household, { amount: -20, date: new Date(), enableBankingTransactionId: 'bank-1', status: 'BOOKED' });
        return accounts.as(household.appuser).get(`/v1/account/transaction/${entered.transactionKey}/match/candidates`);
      },
      route: 'GET /v1/account/transaction/:transactionId/match/candidates',
    },
    {
      call: async (household) => {
        const { spent } = await richLedger(household);
        return accounts.as(household.appuser).get(`/v1/account/transaction/${spent.transactionKey}/reimbursements`);
      },
      route: 'GET /v1/account/transaction/:transactionId/reimbursements',
    },
    {
      call: async (household) => {
        await richLedger(household);
        await addTransaction(db.em(), household, { amount: -15, date: new Date(Date.now() - 86_400_000), status: 'BOOKED' });
        const refund = await addTransaction(db.em(), household, { amount: 8, date: new Date(), status: 'BOOKED', type: household.types.income });
        return accounts.as(household.appuser).get(`/v1/account/transaction/${refund.transactionKey}/reimbursements/suggestions`);
      },
      route: 'GET /v1/account/transaction/:transactionId/reimbursements/suggestions',
    },
    {
      call: async (household) => {
        const { spent, transport } = await richLedger(household);
        await accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ categoryKey: String(transport.categoryKey) }).expect(200);
        return accounts.as(household.appuser).get(`/v1/account/transaction/${spent.transactionKey}/history`);
      },
      route: 'GET /v1/account/transaction/:transactionId/history',
    },
    {
      call: async (household) => {
        await richLedger(household);
        return accounts.as(household.appuser).get('/v1/account/transaction/category-spending');
      },
      route: 'GET /v1/account/transaction/category-spending',
    },
    {
      call: (household) => accounts.as(household.appuser).get('/v1/account/transaction/review-summary'),
      route: 'GET /v1/account/transaction/review-summary',
    },
    {
      call: async (household) => accounts.as(household.appuser).patch('/v1/account/transaction').send({ reviewed: true, transactionIds: [(await expense(household)).transactionKey] }),
      route: 'PATCH /v1/account/transaction',
    },
    {
      call: async (household) => {
        const { spent, transport } = await richLedger(household);
        return accounts.as(household.appuser).patch(`/v1/account/transaction/${spent.transactionKey}`).send({ categoryKey: String(transport.categoryKey), notes: 'Weekly shop', updatedAmount: -35 });
      },
      route: 'PATCH /v1/account/transaction/:transactionId',
    },
    {
      call: async (household) => accounts.as(household.appuser).patch(`/v1/account/transaction/${(await expense(household)).transactionKey}`).send({ notes: 'Coffee' }),
      route: 'PATCH /v1/account/transaction/:transactionId',
      variant: 'uncategorized, no merchant',
    },
    {
      call: (household) =>
        accounts.as(household.appuser).post(`/v1/account/${household.account.accountKey}/transaction`).send({ settlementAmount: -20, settlementCurrencyId: household.currency.currencyKey, transactionDate: '2026-11-02', transactionMerchantName: 'Corner shop', transactionTypeId: household.types.cardPayment.transactionTypeKey }),
      route: 'POST /v1/account/:accountId/transaction',
    },
    {
      call: async (household) => {
        const spent = await expense(household);
        const refund = await addTransaction(db.em(), household, { amount: 5, date: new Date(), status: 'BOOKED', type: household.types.income });
        return accounts.as(household.appuser).post(`/v1/account/transaction/${refund.transactionKey}/reimbursements`).send({ amount: 5, expenseTransactionId: spent.transactionKey });
      },
      route: 'POST /v1/account/transaction/:transactionId/reimbursements',
    },
    {
      call: async (household) => {
        const { spent, supermarket, transport } = await richLedger(household);
        return accounts.as(household.appuser).put(`/v1/account/transaction/${spent.transactionKey}/splits`).send([{ amount: -25, categoryId: supermarket.categoryKey, notes: 'Food' }, { amount: -15, categoryId: transport.categoryKey }]);
      },
      route: 'PUT /v1/account/transaction/:transactionId/splits',
    },
    {
      call: async (household) => {
        const { tag } = await richLedger(household);
        return accounts.as(household.appuser).put(`/v1/account/transaction/${(await expense(household)).transactionKey}/tags`).send({ tagIds: [tag.tagKey] });
      },
      route: 'PUT /v1/account/transaction/:transactionId/tags',
    },

    // -------------------------------------------------------------------------
    // Budgets
    // -------------------------------------------------------------------------
    {
      call: (household) => budgets.as(household.appuser).post('/v1/budget').send({ houseHoldSize: 1 }),
      route: 'POST /v1/budget',
    },
    {
      call: async (household) => {
        await fullBudget(household);
        return budgets.as(household.appuser).get('/v1/budget');
      },
      route: 'GET /v1/budget',
    },
    {
      call: async (household) => {
        await fullBudget(household);
        return budgets.as(household.appuser).get('/v1/budget/full');
      },
      route: 'GET /v1/budget/full',
    },
    {
      call: async (household) => budgets.as(household.appuser).get(`/v1/budget/${(await fullBudget(household)).budgetKey}`),
      route: 'GET /v1/budget/:budgetKey',
    },
    {
      call: async (household) => budgets.as(household.appuser).get(`/v1/budget/${(await fullBudget(household)).budgetKey}/${thisYear}/${new Date().getMonth() + 1}`),
      route: 'GET /v1/budget/:budgetKey/:year/:month',
    },
    {
      call: async (household) => {
        const category = await addCategory(db.em(), household, 'Groceries', await addCategory(db.em(), household, 'Food'));
        const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, category, year: thisYear - 1 }] });
        return budgets.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/${thisYear - 1}/6`);
      },
      route: 'GET /v1/budget/:budgetKey/:year/:month',
      variant: 'a past month, without accounts, incomes or goals',
    },
    {
      call: async (household) => budgets.as(household.appuser).get(`/v1/budget/${(await fullBudget(household)).budgetKey}/${thisYear}`),
      route: 'GET /v1/budget/:budgetKey/:year',
    },
    {
      call: async (household) => budgets.as(household.appuser).get(`/v1/budget/${(await fullBudget(household)).budgetKey}/${thisYear}/until/12`),
      route: 'GET /v1/budget/:budgetKey/:year/until/:month',
    },
    {
      call: async (household) => budgets.as(household.appuser).get(`/v1/budget/${(await fullBudget(household)).budgetKey}/forecast?months=3`),
      route: 'GET /v1/budget/:budgetKey/forecast',
    },
    {
      call: async (household) => {
        const category = await addCategory(db.em(), household, 'Groceries', await addCategory(db.em(), household, 'Food'));
        const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, category, year: thisYear }] });
        return budgets.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/suggestions?year=${thisYear}&month=1&months=3`);
      },
      route: 'GET /v1/budget/:budgetKey/suggestions',
    },
    {
      call: async (household) => {
        const { budget } = await budgetWithOneCategory(household);
        const category = await addCategory(db.em(), household, 'Transport', await addCategory(db.em(), household, 'Getting around'));
        return budgets.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/category`).send({ amountBudgeted: 60, categoryKey: category.categoryKey });
      },
      route: 'POST /v1/budget/:budgetKey/category',
    },
    {
      call: async (household) => {
        const { budget } = await budgetWithOneCategory(household);
        return budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}`).send({ name: 'Household' });
      },
      route: 'PATCH /v1/budget/:budgetKey',
    },
    {
      call: async (household) => {
        const { budget } = await budgetWithOneCategory(household);
        return budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/accounts`).send({ accountKeys: [household.account.accountKey] });
      },
      route: 'PATCH /v1/budget/:budgetKey/accounts',
    },
    {
      call: async (household) => {
        const { budget } = await budgetWithOneCategory(household);
        await budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/accounts`).send({ accountKeys: [household.account.accountKey] }).expect(200);
        return budgets.as(household.appuser).get(`/v1/budget/${budget.budgetKey}/accounts`);
      },
      route: 'GET /v1/budget/:budgetKey/accounts',
    },
    {
      call: async (household) => {
        const { budget, january } = await budgetWithOneCategory(household);
        return budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/${january.budgetTemplateCategoryKey}`).send({ accountKeys: [household.account.accountKey] });
      },
      route: 'PATCH /v1/budget/:budgetKey/:budgetTemplateCategoryKey',
    },
    {
      call: async (household) => {
        const { budget, category } = await budgetWithOneCategory(household);
        return budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/${thisYear}/3/${category.categoryKey}`).send({ amount: 120 });
      },
      route: 'PATCH /v1/budget/:budgetKey/:year/:month/:categoryKey',
    },
    {
      call: async (household) => {
        const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, name: 'Groceries', year: new Date().getFullYear() }] });
        return budgets.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [{ amount: 1850.5, isRecurrent: true, name: 'Net salary', recurrency: 'MONTHLY' }] });
      },
      route: 'POST /v1/budget/:budgetKey/incomes',
    },
    {
      call: async (household) => {
        const { budget } = await addBudget(db.em(), household, { lines: [{ amount: 100, name: 'Groceries', year: new Date().getFullYear() }] });
        const salary = { amount: 1850.5, isRecurrent: true, name: 'Net salary', recurrency: 'MONTHLY' };
        const added = await budgets.as(household.appuser).post(`/v1/budget/${budget.budgetKey}/incomes`).send({ incomes: [salary] });
        const [income] = (added.body as { incomes: { budgetTemplateIncomeKey: number; }[] }).incomes;
        return budgets.as(household.appuser).patch(`/v1/budget/${budget.budgetKey}/incomes/${income!.budgetTemplateIncomeKey}`).send({ ...salary, amount: 1700 });
      },
      route: 'PATCH /v1/budget/:budgetKey/incomes/:incomeKey',
    },

    // -------------------------------------------------------------------------
    // Categories
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        const em = db.em();
        const groceries = await addCategory(em, household, 'Groceries');
        await addCategory(em, household, 'Supermarket', groceries);
        return categories.as(household.appuser).get('/v1/category');
      },
      route: 'GET /v1/category',
    },
    {
      call: (household) => categories.as(household.appuser).post('/v1/category').send({ color: '#336699', name: 'Pets' }),
      route: 'POST /v1/category',
    },
    {
      call: async (household) => {
        const parent = await addCategory(db.em(), household, 'Home');
        return categories.as(household.appuser).post('/v1/category').send({ color: '#336699', countsAsSpending: false, icon: 'house', name: 'Repairs', parentCategoryKey: String(parent.categoryKey) });
      },
      route: 'POST /v1/category',
      variant: 'a child with an icon',
    },
    {
      call: async (household) => {
        const category = await addCategory(db.em(), household, 'Pets');
        return categories.as(household.appuser).patch(`/v1/category/${category.categoryKey}`).send({ countsAsSpending: false, name: 'Pet care' });
      },
      route: 'PATCH /v1/category/:categoryId',
    },
    {
      call: async (household) => {
        const em = db.em();
        const groceries = await addCategory(em, household, 'Groceries');
        await addCategory(em, household, 'Supermarket', groceries);
        return configs.as(household.appuser).get('/v1/configs');
      },
      route: 'GET /v1/configs',
    },

    // -------------------------------------------------------------------------
    // Goals
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await fundedGoal(household);
        await debtGoal(household);
        return goals.as(household.appuser).get('/v1/goals');
      },
      route: 'GET /v1/goals',
    },
    {
      call: async (household) => {
        await fundedGoal(household);
        return goals.as(household.appuser).get('/v1/goals/available-to-assign');
      },
      route: 'GET /v1/goals/available-to-assign',
    },
    {
      call: async (household) => {
        await debtGoal(household);
        return goals.as(household.appuser).get('/v1/goals/debt-strategy');
      },
      route: 'GET /v1/goals/debt-strategy',
    },
    {
      call: (household) => goals.as(household.appuser).get('/v1/goals/debt-strategy'),
      route: 'GET /v1/goals/debt-strategy',
      variant: 'no debts',
    },
    {
      call: async (household) => {
        const goalKey = await fundedGoal(household);
        const spent = await expense(household);
        await goals.as(household.appuser).post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 10, transactionKey: spent.transactionKey }).expect(200);
        return goals.as(household.appuser).get(`/v1/goals/${goalKey}/activity`);
      },
      route: 'GET /v1/goals/:goalKey/activity',
    },
    {
      call: (household) => goals.as(household.appuser).post('/v1/goals').send({ name: 'Holiday', targetAmount: 500 }),
      route: 'POST /v1/goals',
    },
    {
      call: (household) => goals.as(household.appuser).post('/v1/goals').send({ annualInterestRatePercent: 19.99, currentBalance: 1200, description: 'Store card', extraPayment: 25, minimumPayment: 60, monthlyContributionTarget: 80, name: 'Credit card', priority: 1, targetDate: nextYear, type: 'debt_paydown' }),
      route: 'POST /v1/goals',
      variant: 'a debt with every field',
    },
    {
      call: async (household) => goals.as(household.appuser).post(`/v1/goals/${await createGoal(household)}/assign`).send({ amount: 100 }),
      route: 'POST /v1/goals/:goalKey/assign',
    },
    {
      call: async (household) => goals.as(household.appuser).post(`/v1/goals/${await fundedGoal(household)}/move-out`).send({ amount: 40 }),
      route: 'POST /v1/goals/:goalKey/move-out',
    },
    {
      call: async (household) => goals.as(household.appuser).post(`/v1/goals/${await fundedGoal(household)}/fund-transaction`).send({ amount: 10, transactionKey: (await expense(household)).transactionKey }),
      route: 'POST /v1/goals/:goalKey/fund-transaction',
    },
    {
      call: async (household) => goals.as(household.appuser).post(`/v1/goals/${await createGoal(household)}/accounts`).send({ accountKey: household.account.accountKey }),
      route: 'POST /v1/goals/:goalKey/accounts',
    },
    {
      call: async (household) => {
        const goalKey = await createGoal(household);
        await goals.as(household.appuser).delete(`/v1/goals/${goalKey}`).expect(200);
        return goals.as(household.appuser).post(`/v1/goals/${goalKey}/restore`);
      },
      route: 'POST /v1/goals/:goalKey/restore',
    },
    {
      call: async (household) => goals.as(household.appuser).get(`/v1/goals/${await fundedGoal(household)}`),
      route: 'GET /v1/goals/:goalKey',
    },
    {
      call: async (household) => goals.as(household.appuser).get(`/v1/goals/${await debtGoal(household)}`),
      route: 'GET /v1/goals/:goalKey',
      variant: 'a debt',
    },
    {
      call: async (household) => goals.as(household.appuser).patch(`/v1/goals/${await fundedGoal(household)}`).send({ description: null, name: 'Summer holiday', targetAmount: 600 }),
      route: 'PATCH /v1/goals/:goalKey',
    },

    // -------------------------------------------------------------------------
    // Loans
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        const em = db.em();
        const loan = em.create(Loan, {
          amortizationMethod: LoanAmortizationMethod.FRENCH,
          annualInterestRateBps: 300,
          currencyKey: household.currency,
          includeInNetWorth: true,
          name: 'Mortgage',
          openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
          openingPrincipalBalance: 100_000,
          ownerAppuserKey: household.appuser,
          paymentDayOfMonth: 5,
          paymentFrequency: LoanPaymentFrequency.MONTHLY,
          providerName: 'Mortgage Bank',
          rateType: LoanRateType.FIXED,
          status: LoanStatus.ACTIVE,
          tenantKey: household.tenant,
          type: LoanType.MORTGAGE,
        }, { partial: true });
        await em.flush();
        await addTransaction(em, household, { amount: -450, date: new Date(), merchant: await addMerchant(em, household, 'Mortgage Bank'), status: 'BOOKED' });
        return loans.as(household.appuser).get(`/v1/loan/${loan.loanKey}/repayment-candidates`);
      },
      route: 'GET /v1/loan/:loanId/repayment-candidates',
    },
  ];

  const titled = cases.map((testCase) => {
    const qualifier = testCase.outcome ? (testCase.outcome === 'body' ? 'with a body' : 'no body') : testCase.variant;
    return { ...testCase, title: qualifier ? `${testCase.route} (${qualifier})` : testCase.route };
  });

  it.each(titled)('$title', async ({ call, outcome, route }) => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12.5, date: new Date(), status: 'BOOKED' });
    const definition = OPERATIONS[route];
    expect(definition, `${route} is not in the catalog`).toBeDefined();
    const sendsBody = outcome ? outcome === 'body' : !definition?.noContent;
    // Answering without the documented body is right only where the catalog says so.
    const documentsNoBody = Boolean(definition?.noContent) || definition?.bodyOnlyWhen !== undefined;
    expect(sendsBody || documentsNoBody, `${route} documents a body on every success`).toBe(true);

    const response = await call(household);

    const schema = sendsBody ? definition?.response : undefined;
    const sentJson = (response.headers['content-type'] ?? '').includes('application/json');
    // An error answer comes along, so a failing fixture says why.
    const error = response.status >= 400 ? response.body : undefined;
    expect({ error, json: sentJson, status: response.status }).toEqual({ error: undefined, json: schema !== undefined, status: definition?.status ?? 200 });
    if (!schema) return;
    expect(schema.safeParse(response.body).error?.issues ?? []).toEqual([]);
    expect([...new Set(undocumentedFields(schema, response.body))].sort(), 'fields the document does not name').toEqual([]);
  });
});
