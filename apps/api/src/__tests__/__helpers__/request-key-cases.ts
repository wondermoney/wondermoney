import { addBudget } from '@app/__tests__/__helpers__/budget-fixtures';
import { addCategory, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import type { TestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import type { PortfolioSetup } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { Goal, GoalType } from '@entity/Goal';
import { Loan } from '@entity/Loan';
import { LoanAdjustmentType, LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { Recurrency } from '@utils/budget';

/** What a request needs to be sent: the household and what earlier requests made in it. */
export interface KeyedRequestCase {
  /** The table its change adds a row to, or changes one in. */
  adds: string;
  /** Sets up what the request is about, and returns it. */
  request: (world: KeyedRequestWorld) => Promise<{ body: Record<string, unknown>; path: string }>;
}

export interface KeyedRequestWorld {
  db: TestDatabase;
  household: Household;
  portfolio: PortfolioSetup;
  post: (path: string, body: object) => Promise<{ body: unknown; status: number }>;
}

const today = () => new Date().toISOString().slice(0, 10);

async function addGoal({ db, household }: KeyedRequestWorld): Promise<Goal> {
  const em = db.em();
  const goal = em.create(Goal, { appuserKey: household.appuser, currencyKey: household.currency, name: 'Trip', priority: 1, targetAmount: 500, tenantKey: household.tenant, type: GoalType.SAVE_UP }, { partial: true });
  await em.flush();
  return goal;
}

async function addGroup({ post }: KeyedRequestWorld) {
  const { body } = await post('/v1/expense-groups', { currencyCode: 'EUR', members: [{ name: 'Ana' }], name: 'House' });
  const { group } = body as { group: { expenseGroupKey: number; members: { expenseGroupMemberKey: number }[] } };
  return { groupKey: group.expenseGroupKey, memberKeys: group.members.map((member) => member.expenseGroupMemberKey) };
}

async function addLoan({ db, household }: KeyedRequestWorld): Promise<Loan> {
  const em = db.em();
  const loan = em.create(Loan, {
    amortizationMethod: LoanAmortizationMethod.FRENCH, annualInterestRateBps: 300, currencyKey: household.currency, name: 'Mortgage', openingBalanceDate: new Date('2026-01-01T00:00:00Z'),
    openingPrincipalBalance: 1000, ownerAppuserKey: household.appuser, paymentFrequency: LoanPaymentFrequency.MONTHLY, rateType: LoanRateType.FIXED, status: LoanStatus.ACTIVE, tenantKey: household.tenant, type: LoanType.MORTGAGE,
  }, { partial: true });
  await em.flush();
  return loan;
}

/** Every route that takes an `Idempotency-Key`, each with one request it answers with a 2xx. */
export const KEYED_REQUESTS: Record<string, KeyedRequestCase> = {
  'POST /v1/account/:accountId/transaction': {
    adds: 'transaction',
    request: async ({ db, household }) => {
      const category = await addCategory(db.em(), household, 'Groceries');
      return {
        body: { categoryId: String(category.categoryKey), description: 'Lunch', settlementAmount: '12.5', settlementCurrencyId: household.currency.currencyKey, transactionDate: today(), transactionMerchantName: 'Corner shop', transactionTypeId: household.types.cardPayment.transactionTypeKey },
        path: `/v1/account/${household.account.accountKey}/transaction`,
      };
    },
  },
  'POST /v1/account/offline': {
    adds: 'account',
    request: ({ household }) => Promise.resolve({ body: { currencyId: household.currency.currencyKey, currentBalance: 80, name: 'Cash', returnAccountKey: true }, path: '/v1/account/offline' }),
  },
  'POST /v1/budget': {
    adds: 'budget',
    request: () => Promise.resolve({ body: { dependentsNum: 0, houseHoldSize: 1, incomes: [{ amount: 1000, isRecurrent: true, name: 'Pay', recurrency: Recurrency.MONTHLY }] }, path: '/v1/budget' }),
  },
  'POST /v1/budget/:budgetKey/:year/:month/move': {
    adds: 'budget_template_category',
    request: async ({ db, household }) => {
      const em = db.em();
      const food = await addCategory(em, household, 'Food');
      const source = await addCategory(em, household, 'Dining', food);
      const target = await addCategory(em, household, 'Groceries', food);
      const line = { accounts: [household.account], months: [7], recurrency: Recurrency.MONTHLY, year: 2025 };
      const { budget } = await addBudget(em, household, { lines: [{ ...line, amount: 60, category: source }, { ...line, amount: 100, category: target }] });
      await addTransaction(em, household, { amount: -20, category: source, date: new Date('2025-07-10T12:00Z'), status: 'BOOKED' });
      await addTransaction(em, household, { amount: -130, category: target, date: new Date('2025-07-10T12:00Z'), status: 'BOOKED' });
      return {
        body: {
          amount: 30, currencyCode: 'EUR', periodStartDay: 1,
          source: { categoryKey: source.categoryKey, planned: 60, rolledOver: 0, spent: 20 },
          target: { categoryKey: target.categoryKey, planned: 100, rolledOver: 0, spent: 130 },
        },
        path: `/v1/budget/${budget.budgetKey}/2025/7/move`,
      };
    },
  },
  'POST /v1/budget/:budgetKey/incomes': {
    adds: 'budget_template_income',
    request: async ({ db, household }) => {
      const { budget } = await addBudget(db.em(), household, { lines: [] });
      return { body: { incomes: [{ amount: 250, isRecurrent: false, name: 'Side job' }] }, path: `/v1/budget/${budget.budgetKey}/incomes` };
    },
  },
  'POST /v1/category': { adds: 'category', request: () => Promise.resolve({ body: { icon: 'cart', name: 'Books' }, path: '/v1/category' }) },
  'POST /v1/expense-groups': { adds: 'expense_group', request: () => Promise.resolve({ body: { currencyCode: 'EUR', members: [{ name: 'Ana' }], name: 'House' }, path: '/v1/expense-groups' }) },
  'POST /v1/expense-groups/:groupId/members': {
    adds: 'expense_group_member',
    request: async (world) => ({ body: { name: 'Rui' }, path: `/v1/expense-groups/${(await addGroup(world)).groupKey}/members` }),
  },
  'POST /v1/expense-groups/:groupId/settlements': {
    adds: 'expense_group_settlement',
    request: async (world) => {
      const { groupKey, memberKeys: [me, other] } = await addGroup(world);
      return { body: { amount: 20, fromMemberId: other, settledOn: today(), toMemberId: me }, path: `/v1/expense-groups/${groupKey}/settlements` };
    },
  },
  'POST /v1/goals': { adds: 'goal', request: () => Promise.resolve({ body: { name: 'Holiday', targetAmount: 500 }, path: '/v1/goals' }) },
  'POST /v1/goals/:goalKey/assign': {
    adds: 'goal_activity',
    request: async (world) => ({ body: { amount: 100 }, path: `/v1/goals/${(await addGoal(world)).goalKey}/assign` }),
  },
  'POST /v1/goals/:goalKey/fund-transaction': {
    adds: 'goal_transaction_funding',
    request: async (world) => {
      const { goalKey } = await addGoal(world);
      await world.post(`/v1/goals/${goalKey}/assign`, { amount: 100 });
      const expense = await addTransaction(world.db.em(), world.household, { amount: -40, date: new Date(), status: 'BOOKED' });
      return { body: { amount: 10, transactionKey: expense.transactionKey }, path: `/v1/goals/${goalKey}/fund-transaction` };
    },
  },
  'POST /v1/goals/:goalKey/move-out': {
    adds: 'goal_activity',
    request: async (world) => {
      const { goalKey } = await addGoal(world);
      await world.post(`/v1/goals/${goalKey}/assign`, { amount: 100 });
      return { body: { amount: 30 }, path: `/v1/goals/${goalKey}/move-out` };
    },
  },
  'POST /v1/installment-plans': {
    adds: 'installment_plan',
    request: ({ household }) => Promise.resolve({ body: { accountKey: household.account.accountKey, description: 'Phone', installmentCount: 3, purchaseDate: '2026-11-01', totalAmount: 300 }, path: '/v1/installment-plans' }),
  },
  'POST /v1/loan': {
    adds: 'loan',
    request: ({ household }) => Promise.resolve({
      body: { annualInterestRateBps: 300, currencyKey: household.currency.currencyKey, name: 'Car', openingBalanceDate: '2026-01-01', openingPrincipalBalance: 9000, termMonths: 48, type: LoanType.PERSONAL_LOAN },
      path: '/v1/loan',
    }),
  },
  'POST /v1/loan/:loanId/adjustments': {
    adds: 'loan_adjustment',
    request: async (world) => ({ body: { amount: 50, effectiveDate: '2026-02-01', type: LoanAdjustmentType.PRINCIPAL_INCREASE }, path: `/v1/loan/${(await addLoan(world)).loanKey}/adjustments` }),
  },
  'POST /v1/loan/:loanId/rate-periods': {
    adds: 'loan_rate_period',
    request: async (world) => ({ body: { annualInterestRateBps: 250, effectiveDate: '2026-03-01' }, path: `/v1/loan/${(await addLoan(world)).loanKey}/rate-periods` }),
  },
  'POST /v1/manual-assets': { adds: 'manual_asset', request: ({ household }) => Promise.resolve({ body: { currencyKey: household.currency.currencyKey, kind: 'vehicle', name: 'Van', value: 7000 }, path: '/v1/manual-assets' }) },
  'POST /v1/manual-assets/crypto-wallets': {
    adds: 'manual_asset',
    request: () => Promise.resolve({ body: { addresses: [{ address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', chain: 'bitcoin' }], name: 'Cold storage' }, path: '/v1/manual-assets/crypto-wallets' }),
  },
  'POST /v1/manual-assets/import': {
    adds: 'manual_asset',
    request: () => Promise.resolve({ body: { assets: [{ currencyCode: 'EUR', kind: 'vehicle', name: 'Bike', value: 300 }] }, path: '/v1/manual-assets/import' }),
  },
  'POST /v1/portfolio': { adds: 'portfolio', request: ({ household }) => Promise.resolve({ body: { currencyId: household.currency.currencyKey, name: 'Pension' }, path: '/v1/portfolio' }) },
  'POST /v1/portfolio/:portfolioId/transaction': {
    adds: 'financial_transaction',
    request: ({ portfolio }) => Promise.resolve({
      body: { assetSymbol: portfolio.asset.symbol, financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES.BUY, quantity: 2, settlementCurrencyId: portfolio.usd.currencyKey, transactionDate: '2026-07-01', unitPrice: 100 },
      path: `/v1/portfolio/${portfolio.portfolio.portfolioKey}/transaction`,
    }),
  },
  'POST /v1/rule': {
    adds: 'rule',
    request: () => Promise.resolve({ body: { actions: [{ type: 'hide' }], conditions: [{ field: 'description', operator: 'contains', value: 'gym' }], name: 'Hide the gym' }, path: '/v1/rule' }),
  },
};
