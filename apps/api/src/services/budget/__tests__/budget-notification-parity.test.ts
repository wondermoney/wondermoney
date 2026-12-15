import { describe, expect, it, vi } from 'vitest';

import { addBudget, budgetRows } from '@app/__tests__/__helpers__/budget-fixtures';
import { addAccount, addCategory, addTransaction, currencyFor, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { ExchangeRate } from '@entity/ExchangeRate';
import { FxStatus, Transaction } from '@entity/Transaction';
import { InsightsService } from '@service/insights/insights.service';
import { createInstallmentPlan, linkPostedInstallments } from '@service/installment/installment-plan.service';
import { Recurrency } from '@utils/budget';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { getBudgetRowSpending } from '../spending';
import { MikroOrmTenantAggregationRepository } from '../tenant-aggregation.repository';
import { TenantFinancialAggregationService } from '../tenant-financial-aggregation.service';

describe('budget notifications agree with the budget page', () => {
  const db = useTestDatabase();
  const FEBRUARY_LAST_DAY = new Date('2026-02-28T12:00:00Z');

  async function setup() {
    const em = db.em();
    const household = await seedHousehold(em);
    const shopping = await addCategory(em, household, 'Shopping');
    const electronics = await addCategory(em, household, 'Electronics', shopping);
    for (const category of [electronics, shopping]) category.appuserKey = household.appuser;
    await em.flush();

    const repository = new MikroOrmTenantAggregationRepository(em);
    const aggregation = new TenantFinancialAggregationService(repository);
    const scope = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const input = (when = FEBRUARY_LAST_DAY) => ({ ...scope, scheduledFor: when.toISOString() });
    const insights = async (now = FEBRUARY_LAST_DAY) => (await new InsightsService(repository).getInsights({ ...scope, currency: 'EUR', now })).insights;
    return { aggregation, electronics, em, household, input, insights };
  }

  it('uses the statement date for alerts and pace, and switches back to the transaction date when pending', async () => {
    const { aggregation, electronics, em, household, input, insights } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 95, category: electronics, months: [1, 2], year: 2026 }] });
    em.create(CreditCardDetail, { accountKey: household.account, paymentDueDay: 10, statementCloseDay: 31, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    const purchaseDate = new Date('2026-01-10T00:00:00Z');
    await createInstallmentPlan(em, {
      accountKey: household.account.accountKey, description: 'Laptop store', installmentCount: 3, purchaseDate, totalAmount: 300,
    }, { tenant: household.tenant, tenantKey: household.tenant.tenantKey, user: household.appuser });
    const payment = await addTransaction(em, household, { amount: -100, category: electronics, date: purchaseDate, status: 'BOOKED' });
    payment.description = 'LAPTOP STORE PARC 02/3';
    await em.flush();
    await linkPostedInstallments(em, { tenantKey: household.tenant.tenantKey });
    const rows = await budgetRows(em, budget.budgetKey);

    const amounts = await getBudgetRowSpending({
      accountKeys: [household.account.accountKey], currency: household.currency, periodStartDay: 1,
      templateKeys: rows.map((row) => row.budgetTemplateCategoryKey), tenantKey: household.tenant.tenantKey, viewerAppuserKey: household.appuser.appuserKey,
    });
    expect([...amounts.values()].map(({ spent }) => spent)).toEqual([0, 100]);

    const early = new Date('2026-02-09T12:00:00Z');
    expect((await aggregation.aggregateBudgetThresholds(input(early))).facts).toEqual([]);
    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([
      expect.objectContaining({ amountSpent: '100', month: 2, state: 'over' }),
    ]);
    expect((await aggregation.aggregateWeeklyInsights(input())).weeklyComponents?.activeBudgetStatus).toBe('over');
    expect(await insights()).toContainEqual(expect.objectContaining({ facts: expect.objectContaining({ amountSpent: '100' }), type: 'budget_pace' }));

    await em.nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionStatusKey: household.statuses.PENDING });
    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([]);
    expect(await insights()).toEqual([]);
  });

  it('compares a quarterly allocation against its monthly amount even without rollover', async () => {
    const { aggregation, electronics, em, household, input, insights } = await setup();
    await addBudget(em, household, { lines: [{
      accounts: [household.account], amount: 120, category: electronics, months: [2], recurrency: Recurrency.QUARTERLY, year: 2026,
    }] });
    await addTransaction(em, household, { amount: -50, category: electronics, date: new Date('2026-02-20T12:00:00Z'), status: 'BOOKED' });

    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([
      expect.objectContaining({ amountBudgeted: '40', amountSpent: '50', state: 'over' }),
    ]);
    expect(await insights()).toContainEqual(expect.objectContaining({ facts: expect.objectContaining({ amountBudgeted: '40' }), type: 'budget_pace' }));
  });

  it('measures a budget in its own currency, on the original transaction day', async () => {
    const { aggregation, electronics, em, household, input, insights } = await setup();
    const { budget } = await addBudget(em, household, { lines: [{ accounts: [household.account], amount: 120, category: electronics, months: [2], year: 2026 }] });
    const usd = await currencyFor(em, 'USD');
    budget.currencyKey = usd;
    em.create(ExchangeRate, { date: new Date('2026-02-20T00:00:00Z'), fromCurrency: household.currency, rate: 1.25, toCurrency: usd }, { partial: true });
    em.create(ExchangeRate, { date: new Date('2026-02-28T00:00:00Z'), fromCurrency: household.currency, rate: 1.1, toCurrency: usd }, { partial: true });
    await addTransaction(em, household, { amount: -100, category: electronics, date: new Date('2026-02-20T12:00:00Z'), status: 'BOOKED' });

    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([
      expect.objectContaining({ amountSpent: '125', currencyCode: 'USD', state: 'over' }),
    ]);
    expect(await insights()).toContainEqual(expect.objectContaining({ facts: expect.objectContaining({ amountSpent: '125', currencyCode: 'USD' }), type: 'budget_pace' }));
  });

  it('uses all the accounts attached to the budget month, including an account linked to a different category', async () => {
    const { aggregation, electronics, em, household, input } = await setup();
    const card = await addAccount(em, household, { name: 'Card' });
    const accessories = await addCategory(em, household, 'Accessories', electronics.parentCategory);
    accessories.appuserKey = household.appuser;
    await addBudget(em, household, { lines: [
      { accounts: [household.account], amount: 100, category: electronics, months: [2], year: 2026 },
      { accounts: [card], amount: 0, category: accessories, months: [2], year: 2026 },
    ] });
    await addTransaction(em, household, { account: card, amount: -90, category: electronics, date: new Date('2026-02-20T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { account: card, amount: 10, category: electronics, date: new Date('2026-02-22T12:00:00Z'), status: 'BOOKED' });

    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([
      expect.objectContaining({ amountSpent: '80', categoryName: 'Electronics', state: 'near' }),
    ]);
  });

  it('can show budget pace early in the calendar month when the budget month is already underway', async () => {
    const { electronics, em, household, insights } = await setup();
    await addBudget(em, household, {
      lines: [{ accounts: [household.account], amount: 100, category: electronics, months: [2], year: 2026 }],
      periodStartDay: 25,
    });
    await addTransaction(em, household, { amount: -90, category: electronics, date: new Date('2026-01-30T12:00:00Z'), status: 'BOOKED' });

    expect(await insights(new Date('2026-02-02T12:00:00Z'))).toContainEqual(
      expect.objectContaining({ facts: expect.objectContaining({ amountSpent: '90', daysElapsed: 9 }), type: 'budget_pace' }),
    );
  });

  it('uses the available rollover when no new money was allocated', async () => {
    const { aggregation, electronics, em, household, input, insights } = await setup();
    await addBudget(em, household, { lines: [
      { accounts: [household.account], amount: 100, category: electronics, months: [1], rolloverEnabled: true, year: 2026 },
      { accounts: [household.account], amount: 0, category: electronics, months: [2], rolloverEnabled: true, year: 2026 },
    ] });
    await addTransaction(em, household, { amount: -20, category: electronics, date: new Date('2026-01-20T12:00:00Z'), status: 'BOOKED' });
    await addTransaction(em, household, { amount: -90, category: electronics, date: new Date('2026-02-20T12:00:00Z'), status: 'BOOKED' });

    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([
      expect.objectContaining({ amountBudgeted: '80', amountSpent: '90', state: 'over' }),
    ]);
    expect(await insights()).toContainEqual(
      expect.objectContaining({ facts: expect.objectContaining({ amountBudgeted: '80' }), type: 'budget_pace' }),
    );
  });

  it.each(['current spending', 'carried spending'] as const)('leaves the status undecided when %s is missing a conversion', async (source) => {
    const { aggregation, electronics, em, household, input, insights } = await setup();
    await addBudget(em, household, { lines: [
      { accounts: [household.account], amount: 100, category: electronics, months: [1, 2], rolloverEnabled: source === 'carried spending', year: 2026 },
    ] });
    const foreign = await addTransaction(em, household, {
      amount: 90, category: electronics, currency: await currencyFor(em, 'USD'),
      date: new Date(source === 'carried spending' ? '2026-01-20T12:00:00Z' : '2026-02-20T12:00:00Z'), status: 'BOOKED',
    });
    foreign.appuserSettlementAmount = null;
    foreign.fxStatus = FxStatus.MISSING;
    await em.flush();
    await addTransaction(em, household, { amount: -250, category: electronics, date: new Date('2026-02-20T12:00:00Z'), status: 'BOOKED' });

    expect((await aggregation.aggregateBudgetThresholds(input())).facts).toEqual([]);
    expect((await aggregation.aggregateWeeklyInsights(input())).weeklyComponents?.activeBudgetStatus).toBeNull();
    expect(await insights()).toEqual([]);
  });
});
