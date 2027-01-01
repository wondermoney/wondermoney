import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { storedRowFieldsIn } from '@app/__tests__/__helpers__/response-keys';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Goal } from '@entity/Goal';
import goalRoutes from '@route/goal';

/*
 * The goal writes answer the goal as `GET /v1/goals/{goalKey}` reads it, and their small results
 * (a funding, an account link, an activity entry) as plain keys and amounts: never a stored row
 * with the rows it refers to. Each write here is made by a second member on a goal the owner
 * created, so the goal's references point at someone other than the caller.
 */

describe('goal writes answer the shapes the goal reads answer', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const goals = tenantHttp('/v1/goals', goalRoutes);

  const setUp = async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const created = await goals.as(household.appuser).post('/v1/goals').send({ description: 'Two weeks away', monthlyContributionTarget: 50, name: 'Holiday', priority: 2, targetAmount: 500, targetDate: '2030-06-30' }).expect(201);
    const goalKey = (created.body as { goal: { goalKey: number } }).goal.goalKey;
    return { goalKey, household, partner };
  };
  const read = async (member: Appuser, goalKey: number) => (await goals.as(member).get(`/v1/goals/${goalKey}`).expect(200)).body as { goal: unknown; summary: unknown };
  const expense = (household: Household) => addTransaction(db.em(), household, { amount: -12.5, date: new Date(), status: 'BOOKED' });

  it('create answers the goal GET answers', async () => {
    const { goalKey, household } = await setUp();
    const created = await goals.as(household.appuser).post('/v1/goals').send({ name: 'Car', targetAmount: 900 }).expect(201);
    const { goal } = created.body as { goal: { goalKey: number } };
    expect(goal).toEqual((await read(household.appuser, goal.goalKey)).goal);
    expect(goalKey).not.toBe(goal.goalKey);
  });

  it('update, archive and restore answer the goal GET answers', async () => {
    const { goalKey, household, partner } = await setUp();
    const as = goals.as(partner);

    const updated = await as.patch(`/v1/goals/${goalKey}`).send({ name: 'Summer holiday' }).expect(200);
    expect(updated.body).toEqual({ goal: (await read(partner, goalKey)).goal });

    const archived = await as.delete(`/v1/goals/${goalKey}`).expect(200);
    expect(archived.body).toEqual({ goal: (await read(household.appuser, goalKey)).goal });
    expect((archived.body as { goal: { status: string } }).goal.status).toBe('archived');

    const restored = await as.post(`/v1/goals/${goalKey}/restore`).expect(200);
    expect(restored.body).toEqual({ goal: (await read(household.appuser, goalKey)).goal });
    expect((restored.body as { goal: { status: string } }).goal.status).toBe('active');
  });

  it('assign and move-out answer the goal and summary GET answers', async () => {
    const { goalKey, partner } = await setUp();
    const as = goals.as(partner);

    const assigned = await as.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    expect(assigned.body).toEqual(await read(partner, goalKey));

    const movedOut = await as.post(`/v1/goals/${goalKey}/move-out`).send({ amount: 40 }).expect(200);
    expect(movedOut.body).toEqual(await read(partner, goalKey));
    expect((movedOut.body as { summary: { availableAmount: number } }).summary.availableAmount).toBe(60);
  });

  it('reads the day a debt balance is entered in the time zone the request names', async () => {
    const { household } = await setUp();
    const as = goals.as(household.appuser);
    const debt = { annualInterestRatePercent: 10, currentBalance: 1000, minimumPayment: 50, name: 'Card', timezone: 'Pacific/Kiritimati', type: 'debt_paydown' };
    const { goalKey } = ((await as.post('/v1/goals').send(debt).expect(201)).body as { goal: { goalKey: number } }).goal;
    const stored = async () => (await db.em().findOneOrFail(Goal, { goalKey })).currentBalanceIncludesUntil;

    await expect(stored()).resolves.toMatch(/T23:59:59\.999\+14:00$/);
    await as.patch(`/v1/goals/${goalKey}`).send({ currentBalance: 900, timezone: 'Pacific/Pago_Pago' }).expect(200);
    await expect(stored()).resolves.toMatch(/T23:59:59\.999-11:00$/);
    await as.patch(`/v1/goals/${goalKey}`).send({ currentBalance: 900, timezone: 'Nowhere/Land' }).expect(400);
  });

  it('clears a saved target date when the edit explicitly sends null', async () => {
    const { goalKey, partner } = await setUp();
    expect((await read(partner, goalKey)).goal).toMatchObject({ targetDate: expect.any(String) });

    const updated = await goals.as(partner).patch(`/v1/goals/${goalKey}`).send({ targetDate: null }).expect(200);

    expect(updated.body).toMatchObject({ goal: { targetDate: null } });
    expect((await read(partner, goalKey)).goal).toMatchObject({ targetDate: null });
  });

  it('records a zero balance when a debt is paid off', async () => {
    const household = await seedHousehold(db.em());
    const as = goals.as(household.appuser);
    const created = await as.post('/v1/goals').send({ annualInterestRatePercent: 5, currentBalance: 700, minimumPayment: 100, name: 'Card debt', type: 'debt_paydown' }).expect(201);
    const { goal } = created.body as { goal: { goalKey: number } };

    await as.patch(`/v1/goals/${goal.goalKey}`).send({ currentBalance: -1 }).expect(400);
    await as.patch(`/v1/goals/${goal.goalKey}`).send({ currentBalance: 0 }).expect(200);

    expect(await read(household.appuser, goal.goalKey)).toMatchObject({
      goal: { currentBalance: 0 },
      summary: { debtProjection: { currentBalance: 0, months: 0, paidOffAmount: 700, paysOff: true }, status: 'funded' },
    });
  });

  it('compares debts and pools payments in the viewer currency', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const usd = await currencyFor(em, 'USD');
    const partner = await addPartner(em, household, { currency: usd });
    const eurView = goals.as(household.appuser);
    const debt = { annualInterestRatePercent: 5, extraPayment: 10, minimumPayment: 20, type: 'debt_paydown' };
    const eurDebt = await eurView.post('/v1/goals').send({ ...debt, currentBalance: 90, name: 'Euro debt' }).expect(201);
    const usdDebt = await goals.as(partner).post('/v1/goals').send({ ...debt, currentBalance: 100, name: 'Dollar debt' }).expect(201);
    const [eurKey, usdKey] = [eurDebt.body.goal.goalKey, usdDebt.body.goal.goalKey];

    const unavailable = await eurView.get('/v1/goals/debt-strategy').expect(200);
    expect(unavailable.body).toMatchObject({ avalanche: null, snowball: null, unconvertedCurrencies: ['USD'] });

    em.create(ExchangeRate, { date: new Date('2026-01-01'), fromCurrency: usd, rate: 0.8, toCurrency: household.currency }, { partial: true });
    await em.flush();

    await eurView.post(`/v1/goals/${eurKey}/assign`).send({ amount: 20 }).expect(200);
    const response = await eurView.get('/v1/goals/debt-strategy').expect(200);
    expect(response.body).toMatchObject({
      currencyCode: 'EUR',
      debts: expect.arrayContaining([
        expect.objectContaining({ balance: 70, id: eurKey, minimumPayment: 20 }),
        expect.objectContaining({ balance: 80, id: usdKey, minimumPayment: 16 }),
      ]),
      extraBudget: 18,
      snowball: { order: [eurKey, usdKey] },
      unconvertedCurrencies: [],
    });
  });

  it('reuses the existing account link when a goal link request is retried', async () => {
    const { goalKey, household, partner } = await setUp();
    const as = goals.as(partner);
    const link = () => as.post(`/v1/goals/${goalKey}/accounts`).send({ accountKey: household.account.accountKey }).expect(201);

    const first = await link();
    const retry = await link();

    expect(retry.body).toEqual(first.body);
    expect((await read(partner, goalKey)).goal).toMatchObject({ accountLinks: [{ accountKey: { accountKey: household.account.accountKey } }] });
  });

  it('funding a transaction and undoing it answer the funding by its keys and amount', async () => {
    const { goalKey, household, partner } = await setUp();
    const as = goals.as(partner);
    await as.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    const spent = await expense(household);

    const funded = await as.post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 10, transactionKey: spent.transactionKey }).expect(200);
    const { funding } = funded.body as { funding: { goalTransactionFundingKey: number } };
    expect(funding).toEqual({ amount: 10, createdAt: expect.any(String), currencyCode: 'EUR', goalKey, goalTransactionFundingKey: expect.any(Number), reversedAt: null, transactionKey: spent.transactionKey });

    const undone = await as.delete(`/v1/goals/${goalKey}/fund-transaction/${funding.goalTransactionFundingKey}`).expect(200);
    expect(undone.body).toEqual({ funding: { ...funding, reversedAt: expect.any(String) } });
  });

  it('activity names the funding to undo, and the goal has its money back after it', async () => {
    const { goalKey, household, partner } = await setUp();
    const as = goals.as(partner);
    await as.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    const spent = await expense(household);
    await as.post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 10, transactionKey: spent.transactionKey }).expect(200);
    const newest = async () => ((await as.get(`/v1/goals/${goalKey}/activity`).expect(200)).body as { activities: { goalTransactionFundingKey: null | number; type: string }[] }).activities[0];
    const paid = await newest();
    expect(paid).toMatchObject({ goalTransactionFundingKey: expect.any(Number), type: 'spent_from_goal' });

    await as.delete(`/v1/goals/${goalKey}/fund-transaction/${paid?.goalTransactionFundingKey}`).expect(200);
    expect(await newest()).toMatchObject({ goalTransactionFundingKey: null, type: 'transaction_funding_reversed' });
    expect(await read(partner, goalKey)).toMatchObject({ summary: { availableAmount: 100 } });
  });

  describe('undoing a payment from a private account', () => {
    const payFrom = async (access: 'read' | 'write') => {
      const { goalKey, household, partner } = await setUp();
      const account = await addAccount(db.em(), household, { isPrivate: true });
      await addShare(db.em(), household, account, partner, access);
      const spent = await addTransaction(db.em(), household, { account, amount: -12.5, date: new Date(), status: 'BOOKED' });
      const owner = goals.as(household.appuser);
      await owner.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
      const { funding } = (await owner.post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 10, transactionKey: spent.transactionKey }).expect(200)).body as { funding: { goalTransactionFundingKey: number } };
      const key = funding.goalTransactionFundingKey;
      const named = async (member: Appuser) => ((await goals.as(member).get(`/v1/goals/${goalKey}/activity`).expect(200)).body as { activities: { goalTransactionFundingKey: null | number; type: string }[] })
        .activities.find(({ type }) => type === 'spent_from_goal')?.goalTransactionFundingKey;
      const undo = (member: Appuser) => goals.as(member).delete(`/v1/goals/${goalKey}/fund-transaction/${key}`);
      return { account, goalKey, household, key, named, partner, undo };
    };

    it('follows who can change the account, as paying does, and names the payment to them only', async () => {
      const { goalKey, household, key, named, partner, undo } = await payFrom('read');
      await expect(named(partner)).resolves.toBeNull();
      await expect(named(household.appuser)).resolves.toBe(key);

      expect((await undo(partner).expect(403)).body).toMatchObject({ code: 'account_read_only' });
      expect(await read(partner, goalKey)).toMatchObject({ summary: { availableAmount: 90 } });
      await undo(household.appuser).expect(200);
      expect(await read(partner, goalKey)).toMatchObject({ summary: { availableAmount: 100 } });
    });

    it('is open to a member with edit access', async () => {
      const { key, named, partner, undo } = await payFrom('write');
      await expect(named(partner)).resolves.toBe(key);
      await undo(partner).expect(200);
    });

    it.each([['closed', { closed: true }], ['deleted', { deletedAt: new Date() }]])('stays open to the owner once the account is %s, and to nobody else', async (_state, change) => {
      const { account, household, key, named, partner, undo } = await payFrom('read');
      await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, change);

      await expect(named(partner)).resolves.toBeNull();
      await undo(partner).expect(403);
      await expect(named(household.appuser)).resolves.toBe(key);
      await undo(household.appuser).expect(200);
    });
  });

  it('linking an account answers the link by its keys', async () => {
    const { goalKey, household, partner } = await setUp();
    const linked = await goals.as(partner).post(`/v1/goals/${goalKey}/accounts`).send({ accountKey: household.account.accountKey }).expect(201);
    const { link } = linked.body as { link: { accountKey: unknown; goalAccountLinkKey: number } };
    expect(link).toEqual({ accountKey: { accountKey: household.account.accountKey, accountName: 'Current account' }, goalAccountLinkKey: expect.any(Number), goalKey });
    // The goal lists the same link.
    expect((await read(partner, goalKey)).goal).toMatchObject({ accountLinks: [{ accountKey: link.accountKey, goalAccountLinkKey: link.goalAccountLinkKey }] });
  });

  it('goal responses are made of goal fields at any depth', async () => {
    const { goalKey, household, partner } = await setUp();
    const as = goals.as(partner);
    const spent = await expense(household);
    const bodies = [
      (await as.patch(`/v1/goals/${goalKey}`).send({ name: 'Summer holiday' }).expect(200)).body,
      (await as.post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200)).body,
      (await as.post(`/v1/goals/${goalKey}/move-out`).send({ amount: 10 }).expect(200)).body,
      (await as.post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 5, transactionKey: spent.transactionKey }).expect(200)).body,
      (await as.post(`/v1/goals/${goalKey}/accounts`).send({ accountKey: household.account.accountKey }).expect(201)).body,
      (await as.get(`/v1/goals/${goalKey}/activity`).expect(200)).body,
      (await goals.as(household.appuser).post('/v1/goals').send({ name: 'Car', targetAmount: 900 }).expect(201)).body,
    ];
    for (const body of bodies) expect(storedRowFieldsIn(body)).toEqual([]);
    // Not even the caller's own row.
    expect(JSON.stringify(bodies)).not.toContain('emailAddress');
  });

  it('activity names each entry member, currency and transaction by key or code', async () => {
    const { goalKey, household, partner } = await setUp();
    await goals.as(partner).post(`/v1/goals/${goalKey}/assign`).send({ amount: 100 }).expect(200);
    const spent = await expense(household);
    await goals.as(partner).post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount: 10, transactionKey: spent.transactionKey }).expect(200);
    const activity = (await goals.as(household.appuser).get(`/v1/goals/${goalKey}/activity`).expect(200)).body as { activities: Record<string, unknown>[] };
    expect(activity.activities.map(({ amount, appuserKey, currencyCode, goalKey: entryGoalKey, transactionExpired, transactionKey, type }) => ({ amount, appuserKey, currencyCode, goalKey: entryGoalKey, transactionExpired, transactionKey, type }))).toEqual([
      { amount: 10, appuserKey: partner.appuserKey, currencyCode: 'EUR', goalKey, transactionExpired: false, transactionKey: spent.transactionKey, type: 'spent_from_goal' },
      { amount: 100, appuserKey: partner.appuserKey, currencyCode: 'EUR', goalKey, transactionExpired: false, transactionKey: null, type: 'assigned' },
      { amount: null, appuserKey: household.appuser.appuserKey, currencyCode: null, goalKey, transactionExpired: false, transactionKey: null, type: 'goal_created' },
    ]);
  });
});
