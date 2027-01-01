import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addMerchant, addPartner, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { CreditCardDetail } from '@entity/CreditCardDetail';
import { RecurringOccurrence } from '@entity/RecurringOccurrence';
import { RecurringSeries } from '@entity/RecurringSeries';
import { Tenant } from '@entity/Tenant';
import expenseGroupRoutes from '@route/expense-group';
import installmentPlanRoutes from '@route/installment-plan';
import recurringRoutes from '@route/recurring';
import { RecurringAmountType, RecurringCadence, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const DAY = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

describe('the recurring, installment plan and expense group responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const groups = tenantHttp('/v1/expense-groups', expenseGroupRoutes);
  const plans = tenantHttp('/v1/installment-plans', installmentPlanRoutes);
  const recurring = tenantHttp('/v1/recurring', recurringRoutes);

  /** A subscription whose last charge went up, a bill that varies, and an item found in no account or category. */
  const recurringItems = async (household: Household) => {
    const em = db.em();
    const common = { appuserKey: household.appuser, cadence: RecurringCadence.monthly, currencyKey: household.currency, status: RecurringSeriesStatus.confirmed, tenantKey: household.tenant };
    const now = new Date();
    const streaming = em.create(RecurringSeries, {
      ...common,
      accountKey: household.account,
      amountType: RecurringAmountType.fixed,
      averageAmount: 21,
      cadenceConfidence: 95,
      categoryKey: await addCategory(em, household, 'Streaming'),
      confidenceScore: 95,
      displayName: 'Streaming',
      expectedAmount: 20,
      lastAmount: 25,
      lastSeenAt: now,
      nextExpectedAt: new Date(now.getTime() + 5 * DAY),
      normalizedMerchantKey: 'streaming',
      occurrenceCount: 2,
      type: RecurringSeriesType.subscription,
    }, { partial: true });
    em.create(RecurringSeries, { ...common, amountType: RecurringAmountType.variable, displayName: 'Power', expectedAmount: 50, expectedAmountMax: 70, expectedAmountMin: 40, nextExpectedAt: new Date(now.getTime() + 2 * DAY), normalizedMerchantKey: 'power', type: RecurringSeriesType.bill }, { partial: true });
    em.create(RecurringSeries, { ...common, currencyKey: undefined, displayName: 'Gym', normalizedMerchantKey: 'gym', status: RecurringSeriesStatus.candidate }, { partial: true });
    for (const [monthsAgo, amount] of [[1, -20], [0, -25]] as const) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
      const transactionKey = await addTransaction(em, household, { amount, date, status: 'BOOKED' });
      em.create(RecurringOccurrence, { amount: Math.abs(amount), occurrenceDate: date, recurringSeriesKey: streaming, transactionKey }, { partial: true });
    }
    await em.flush();
    await em.nativeUpdate(Tenant, { tenantKey: household.tenant.tenantKey }, { recurringDetectionLastRunAt: now });
  };

  /** A purchase paid in six installments on a card, the first of them linked to its posted transaction. */
  const installmentPlan = async (household: Household) => {
    const em = db.em();
    const card = await addAccount(em, household, { balance: -100, name: 'Credit card' });
    em.create(CreditCardDetail, { accountKey: card, paymentDueDay: 15, statementCloseDay: 28, tenantKey: household.tenant }, { partial: true });
    const payment = await addTransaction(em, household, { account: card, amount: -100, date: new Date(), merchant: await addMerchant(em, household, 'Electronics shop'), status: 'BOOKED' });
    const { body } = await plans.as(household.appuser).post('/v1/installment-plans').send({
      accountKey: card.accountKey,
      categoryKey: (await addCategory(em, household, 'Electronics')).categoryKey,
      description: 'Laptop',
      installmentCount: 6,
      links: [{ installmentNumber: 1, transactionKey: payment.transactionKey }],
      purchaseDate: isoDay(new Date()),
      totalAmount: 600,
    }).expect(201);
    return (body as { installmentPlan: { installmentPlanKey: number } }).installmentPlan.installmentPlanKey;
  };

  /** A group of two members and someone outside the household, with a shared dinner and a payment back linked to its transaction. */
  const expenseGroup = async (household: Household) => {
    const em = db.em();
    const as = groups.as(household.appuser);
    const partner = await addPartner(em, household);
    const { body } = await as.post('/v1/expense-groups').send({ currencyCode: 'EUR', members: [{ householdMemberId: partner.appuserKey, name: 'Partner' }, { email: 'friend@example.test', name: 'Friend' }], name: 'Trip' }).expect(201);
    const { group } = body as { group: { expenseGroupKey: number; members: { expenseGroupMemberKey: number; name: string }[] } };
    const path = `/v1/expense-groups/${group.expenseGroupKey}`;
    const memberKeys = group.members.map((member) => member.expenseGroupMemberKey);
    const paidByMemberId = memberKeys[0];
    const friendId = group.members.find((member) => member.name === 'Friend')?.expenseGroupMemberKey;
    const dinner = await addTransaction(em, household, { amount: -90, date: new Date(), merchant: await addMerchant(em, household, 'Restaurant'), status: 'BOOKED' });
    const categoryId = (await addCategory(em, household, 'Eating out')).categoryKey;
    await as.post(`${path}/shares`).send({ categoryId, method: 'equal', paidByMemberId, shares: memberKeys.map((memberId) => ({ memberId })), transactionId: dinner.transactionKey }).expect(({ status, text }) => { if (status >= 300) throw new Error(text); });
    const repaid = await addTransaction(em, household, { amount: 10, date: new Date(), merchant: await addMerchant(em, household, 'Friend'), status: 'BOOKED' });
    await as.post(`${path}/settlements`).send({ amount: 10, fromMemberId: friendId, notes: 'First part', settledOn: isoDay(new Date()), toMemberId: paidByMemberId, transactionId: repaid.transactionKey }).expect(201);
    await as.post(`${path}/settlements`).send({ amount: 5, fromMemberId: friendId, settledOn: isoDay(new Date()), toMemberId: paidByMemberId }).expect(201);
    return { dinner, friendId, paidByMemberId, path };
  };

  const cases: DocumentedCase[] = [
    // -------------------------------------------------------------------------
    // Recurring
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await recurringItems(household);
        return recurring.as(household.appuser).get('/v1/recurring?includeChargeChanges=true');
      },
      route: 'GET /v1/recurring',
    },
    {
      call: async (household) => {
        await recurringItems(household);
        return recurring.as(household.appuser).get('/v1/recurring/summary');
      },
      route: 'GET /v1/recurring/summary',
    },
    {
      call: async (household) => {
        await recurringItems(household);
        await installmentPlan(household);
        return recurring.as(household.appuser).get(`/v1/recurring/occurrences?from=${isoDay(new Date(Date.now() - 20 * DAY))}&to=${isoDay(new Date(Date.now() + 40 * DAY))}`);
      },
      route: 'GET /v1/recurring/occurrences',
    },

    // -------------------------------------------------------------------------
    // Installment plans
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await installmentPlan(household);
        return plans.as(household.appuser).get('/v1/installment-plans');
      },
      route: 'GET /v1/installment-plans',
    },
    {
      call: async (household) => plans.as(household.appuser).get(`/v1/installment-plans/${await installmentPlan(household)}`),
      route: 'GET /v1/installment-plans/:installmentPlanId',
    },
    {
      call: async (household) => {
        await installmentPlan(household);
        return plans.as(household.appuser).get('/v1/installment-plans/commitments');
      },
      route: 'GET /v1/installment-plans/commitments',
    },
    {
      call: async (household) => {
        const em = db.em();
        for (const installment of [1, 2]) await addTransaction(em, household, { amount: -40, date: new Date(Date.now() - (2 - installment) * 30 * DAY), merchant: await addMerchant(em, household, `SHOES 0${installment}/03`), status: 'BOOKED' });
        return plans.as(household.appuser).get('/v1/installment-plans/suggestions');
      },
      route: 'GET /v1/installment-plans/suggestions',
    },

    // -------------------------------------------------------------------------
    // Expense groups
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await expenseGroup(household);
        return groups.as(household.appuser).get('/v1/expense-groups');
      },
      route: 'GET /v1/expense-groups',
    },
    {
      call: async (household) => groups.as(household.appuser).get((await expenseGroup(household)).path),
      route: 'GET /v1/expense-groups/:groupId',
    },
    {
      call: async (household) => groups.as(household.appuser).get(`${(await expenseGroup(household)).path}/balances`),
      route: 'GET /v1/expense-groups/:groupId/balances',
    },
    {
      call: async (household) => groups.as(household.appuser).get(`${(await expenseGroup(household)).path}/shares`),
      route: 'GET /v1/expense-groups/:groupId/shares',
    },
    {
      call: async (household) => {
        const { dinner, path } = await expenseGroup(household);
        return groups.as(household.appuser).get(`${path}/shares/${dinner.transactionKey}`);
      },
      route: 'GET /v1/expense-groups/:groupId/shares/:transactionId',
    },
    {
      call: async (household) => groups.as(household.appuser).get(`${(await expenseGroup(household)).path}/settlements`),
      route: 'GET /v1/expense-groups/:groupId/settlements',
    },
    {
      call: async (household) => {
        const em = db.em();
        const { friendId, paidByMemberId, path } = await expenseGroup(household);
        await addTransaction(em, household, { amount: 15, date: new Date(), merchant: await addMerchant(em, household, 'Friend transfer'), status: 'BOOKED' });
        return groups.as(household.appuser).get(`${path}/settlements/suggestions?fromMemberId=${friendId}&toMemberId=${paidByMemberId}`);
      },
      route: 'GET /v1/expense-groups/:groupId/settlements/suggestions',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
