import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addPartner, addShare, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { FxStatus, Transaction } from '@entity/Transaction';
import goalRoutes from '@route/goal';
import reportRoutes from '@route/reports';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';

/*
 * A transaction stores its amount in its account's currency and in its owner's main one. A goal in
 * either can pay for it, in its own money and at no rate of its own.
 */
describe('paying for a transaction from a goal in one of its currencies', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const goals = tenantHttp('/v1/goals', goalRoutes);
  const reports = tenantHttp('/v1/reports', reportRoutes);

  /** A goal holding `amount` of `code`. Any member's goal is the household's. */
  async function goalWith(household: Household, code: string, amount: number, input: { owner?: Appuser; type?: GoalType } = {}): Promise<number> {
    const em = db.em();
    const currency = await currencyFor(em, code);
    const owner = input.owner ?? household.appuser;
    const goal = em.create(Goal, { appuserKey: owner, currencyKey: currency, name: `${code} goal`, status: GoalStatus.ACTIVE, targetAmount: amount * 2, tenantKey: household.tenant, type: input.type ?? GoalType.SAVE_UP }, { partial: true });
    em.create(GoalActivity, { amount, appuserKey: owner, currencyKey: currency, goalKey: goal, tenantKey: household.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
    await em.flush();
    return goal.goalKey;
  }

  /** A payment on `account`, in its currency, and what it is in euros, its owner's. */
  async function payment(household: Household, account: Account, settled: number, inEuros: null | number, category?: Parameters<typeof addTransaction>[2]['category']): Promise<number> {
    const em = db.em();
    const row = await addTransaction(em, household, { account, amount: -settled, category, currency: account.currencyKey, date: new Date(), status: 'BOOKED' });
    await em.nativeUpdate(Transaction, { transactionKey: row.transactionKey }, { appuserCurrencyKey: household.currency, appuserSettlementAmount: inEuros === null ? null : -inEuros, fxStatus: inEuros === null ? FxStatus.MISSING : FxStatus.EXACT });
    return row.transactionKey;
  }

  const restate = (transactionKey: number, amounts: Partial<Transaction>) => db.em().nativeUpdate(Transaction, { transactionKey }, amounts);

  function as(person: Appuser) {
    const pay = (goalKey: number, transactionKey: number, amount: number) => goals.as(person).post(`/v1/goals/${goalKey}/fund-transaction`).send({ amount, transactionKey });
    return {
      held: async (goalKey: number) => ((await goals.as(person).get(`/v1/goals/${goalKey}`).expect(200)).body as { summary: { availableAmount: number } }).summary.availableAmount,
      left: async (transactionKey: number) => {
        const { body, status } = await goals.as(person).get(`/v1/goals/left-to-pay?transactionKey=${transactionKey}`);
        return status === 200 ? Object.fromEntries((body as { amounts: { currency: string; max: number }[] }).amounts.map(({ currency, max }) => [currency, max])) : { code: (body as { code?: string }).code, status };
      },
      pay,
      refused: async (goalKey: number, transactionKey: number, amount: number) => {
        const { body, status } = await pay(goalKey, transactionKey, amount);
        const { code, details } = body as { code: string; details?: unknown };
        return { code, details, status };
      },
    };
  }

  /** A euro household with an account in `code`. */
  async function household(code = 'USD') {
    const em = db.em();
    const seeded = await seedHousehold(em);
    const account = await addAccount(em, seeded, { balance: 5000, currency: await currencyFor(em, code), name: 'Abroad' });
    return { account, me: as(seeded.appuser), seeded };
  }

  const shareKnown = async (person: Appuser, transactionKey: number) => ((await goals.as(person).get(`/v1/goals/left-to-pay?transactionKey=${transactionKey}`).expect(200)).body as { isComplete: boolean }).isComplete;

  const exceeds = (max: string, currency: string) => ({ code: 'goal_funding_exceeds_transaction', details: { currency, max }, status: 400 });

  it('takes a goal in the account\'s currency, up to what the account paid', async () => {
    const { account, me, seeded } = await household();
    const dollars = await goalWith(seeded, 'USD', 500);
    const bought = await payment(seeded, account, 100, 90);

    await expect(me.refused(dollars, bought, 100.01)).resolves.toEqual(exceeds('100', 'USD'));
    const paid = await me.pay(dollars, bought, 60).expect(200);
    expect(paid.body).toMatchObject({ funding: { amount: 60, currencyCode: 'USD', transactionKey: bought } });
    await expect(me.refused(dollars, bought, 40.01)).resolves.toEqual(exceeds('40', 'USD'));
    await me.pay(dollars, bought, 40).expect(200);
    await expect(me.held(dollars)).resolves.toBe(400);
  });

  it('takes a goal in the main currency, up to the converted amount, as before', async () => {
    const { account, me, seeded } = await household();
    const euros = await goalWith(seeded, 'EUR', 500);
    const bought = await payment(seeded, account, 100, 90);

    await expect(me.refused(euros, bought, 90.01)).resolves.toEqual(exceeds('90', 'EUR'));
    await me.pay(euros, bought, 90).expect(200);
    await expect(me.held(euros)).resolves.toBe(410);
  });

  it.each([
    // What the first goal pays in the account's currency, and the most a euro goal can add.
    { code: 'USD', first: 50, inEuros: 90, left: 45, settled: 100 },
    { code: 'USD', first: 1, inEuros: 9, left: 6, settled: 3 },
    { code: 'USD', first: 3.33, inEuros: 9.33, left: 6.22, settled: 10 },
    { code: 'USD', first: 99.99, inEuros: 89.29, left: 0, settled: 100 },
    { code: 'JPY', first: 5000, inEuros: 61.37, left: 30.68, settled: 10_000 },
    { code: 'KWD', first: 0.001, inEuros: 3.27, left: 3.26, settled: 1 },
  ])('lets goals in both currencies pay for no more than all of it ($first of $settled $code)', async ({ code, first, inEuros, left, settled }) => {
    const { account, me, seeded } = await household(code);
    const [abroad, euros] = [await goalWith(seeded, code, 20_000), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, settled, inEuros);
    await expect(me.left(bought)).resolves.toEqual({ [code]: settled, EUR: inEuros });
    await me.pay(abroad, bought, first).expect(200);

    // The same most as the refusal names.
    await expect(me.left(bought)).resolves.toMatchObject({ EUR: left });
    await expect(me.refused(euros, bought, Number((left + 0.01).toFixed(2)))).resolves.toEqual(exceeds(String(left), 'EUR'));
    if (left === 0) return;
    await me.pay(euros, bought, left).expect(200);
    // Less than a cent of it can be left, for either of them.
    await expect(me.refused(euros, bought, 0.01)).resolves.toEqual(exceeds('0', 'EUR'));
    await expect(me.left(bought)).resolves.toMatchObject({ EUR: 0 });
    await expect(me.refused(abroad, bought, code === 'JPY' ? 2 : 0.02)).resolves.toMatchObject({ code: 'goal_funding_exceeds_transaction' });
  });

  it('works the other way round, and gives a share back when a goal stops paying', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 100, 90);
    const first = await me.pay(euros, bought, 30).expect(200);
    await expect(me.refused(dollars, bought, 66.67)).resolves.toEqual(exceeds('66.66', 'USD'));

    const { funding } = first.body as { funding: { goalTransactionFundingKey: number } };
    await goals.as(seeded.appuser).delete(`/v1/goals/${euros}/fund-transaction/${funding.goalTransactionFundingKey}`).expect(200);
    await expect(me.left(bought)).resolves.toEqual({ EUR: 90, USD: 100 });
    await me.pay(dollars, bought, 100).expect(200);
    await expect(me.left(bought)).resolves.toEqual({ EUR: 0, USD: 0 });
  });

  it('names one amount for a payment in the main currency', async () => {
    const { me, seeded } = await household();
    const euros = await goalWith(seeded, 'EUR', 500);
    const bought = await payment(seeded, seeded.account, 42.5, 42.5);
    await me.pay(euros, bought, 10).expect(200);
    await expect(me.left(bought)).resolves.toEqual({ EUR: 32.5 });
  });

  it('names nothing left of money in, or of a charge that never happened', async () => {
    const { account, me, seeded } = await household();
    const refund = await payment(seeded, account, -100, -90);
    await expect(me.left(refund)).resolves.toMatchObject({ status: 400 });
    const expired = await addTransaction(db.em(), seeded, { account, amount: -100, currency: account.currencyKey, date: new Date(), status: 'EXPIRED' });
    await expect(me.left(expired.transactionKey)).resolves.toEqual({ code: 'transaction_expired', status: 400 });
  });

  it('refuses a goal in a currency the transaction has no amount in, and says so', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros, pounds] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500), await goalWith(seeded, 'GBP', 500)];
    const refusal = { code: 'goal_currency_not_payable', details: undefined, status: 400 };
    const bought = await payment(seeded, account, 100, 90);
    await expect(me.refused(pounds, bought, 10)).resolves.toEqual(refusal);

    // No rate for its day yet: the account's amount is known, the converted one is not.
    const waiting = await payment(seeded, account, 100, null);
    await expect(me.refused(euros, waiting, 10)).resolves.toEqual(refusal);
    await me.pay(dollars, waiting, 25).expect(200);
    await expect(me.left(waiting)).resolves.toEqual({ USD: 75 });
    await restate(waiting, { appuserSettlementAmount: -90, fxStatus: FxStatus.EXACT });
    await expect(me.refused(euros, waiting, 67.51)).resolves.toEqual(exceeds('67.5', 'EUR'));

    // Typed in dollars on the euro account and not converted: dollars are not what the account paid.
    const unsettled = await payment(seeded, seeded.account, 100, null);
    await restate(unsettled, { settlementCurrencyKey: account.currencyKey, settlementExchangeRate: 0 });
    await expect(me.refused(dollars, unsettled, 10)).resolves.toEqual(refusal);
    await expect(me.refused(euros, unsettled, 10)).resolves.toEqual(refusal);
    await expect(me.left(unsettled)).resolves.toEqual({});
  });

  it('keeps what a goal paid when an amount is restated, and moves only its share', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 100, 90);
    await restate(bought, { fxStatus: FxStatus.PROVISIONAL });
    await me.pay(euros, bought, 45).expect(200);

    // A better rate: 45 euros are now more than half of it, and the goal is still 45 down.
    await restate(bought, { appuserSettlementAmount: -75, fxStatus: FxStatus.EXACT });
    await expect(me.held(euros)).resolves.toBe(455);
    await expect(me.refused(dollars, bought, 40.01)).resolves.toEqual(exceeds('40', 'USD'));
    // The bank books less than goals already paid: nothing is left, and nothing below it.
    await restate(bought, { appuserSettlementAmount: -37.5, settlementAmount: -50 });
    await expect(me.refused(dollars, bought, 0.01)).resolves.toEqual(exceeds('0', 'USD'));
  });

  it('counts an edited amount only as far as the bank still stands by it', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 80, 72);
    await restate(bought, { editedSettlementAmount: -80, uneditedSettlementAmount: -40 });
    await expect(me.refused(dollars, bought, 40.01)).resolves.toEqual(exceeds('40', 'USD'));
    await expect(me.refused(euros, bought, 36.01)).resolves.toEqual(exceeds('36', 'EUR'));
  });

  it('adds no more once the share another goal paid is no longer known', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 100, 90);
    await me.pay(euros, bought, 10).expect(200);
    await expect(shareKnown(seeded.appuser, bought)).resolves.toBe(true);
    // Their main currency became the pound, and a sync wrote the row again.
    await restate(bought, { appuserCurrencyKey: await currencyFor(db.em(), 'GBP'), appuserSettlementAmount: -80 });
    await expect(me.refused(dollars, bought, 1)).resolves.toEqual(exceeds('0', 'USD'));
    await expect(me.left(bought)).resolves.toEqual({ GBP: 0, USD: 0 });
    await expect(shareKnown(seeded.appuser, bought)).resolves.toBe(false);
  });

  it('leaves spending as it was, split or not, and gives back what each goal paid when it is deleted', async () => {
    const { account, me, seeded } = await household();
    const em = db.em();
    const [food, home] = [await addCategory(em, seeded, 'Food'), await addCategory(em, seeded, 'Home')];
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 100, 90, food);
    const spent = async () => {
      const day = 86_400_000;
      const period = `fromDate=${new Date(Date.now() - day).toISOString()}&toDate=${new Date(Date.now() + day).toISOString()}&timezone=UTC`;
      const { body } = await reports.as(seeded.appuser).get(`/v1/reports/spending-by-category?${period}`).expect(200);
      return (body as { data: { categoryKey: string; totalAmount: number }[] }).data.map(({ categoryKey, totalAmount }) => [Number(categoryKey), totalAmount]).toSorted();
    };
    await expect(spent()).resolves.toEqual([[food.categoryKey, 90]]);
    await me.pay(dollars, bought, 50).expect(200);
    await me.pay(euros, bought, 45).expect(200);
    await expect(spent()).resolves.toEqual([[food.categoryKey, 90]]);

    const actor = { appuserKey: seeded.appuser.appuserKey, tenantKey: seeded.tenant.tenantKey };
    await setTransactionSplits(db.em(), actor, bought, [{ amount: -50, categoryKey: food.categoryKey }, { amount: -50, categoryKey: home.categoryKey }]);
    await expect(spent()).resolves.toEqual([[food.categoryKey, 45], [home.categoryKey, 45]]);
    await expect(me.refused(dollars, bought, 0.01)).resolves.toEqual(exceeds('0', 'USD'));

    await deleteTransactions(db.em(), actor, await db.em().find(Transaction, { transactionKey: bought }, { populate: ['accountKey'] }));
    await expect(Promise.all([me.held(dollars), me.held(euros)])).resolves.toEqual([500, 500]);
    await expect(spent()).resolves.toEqual([]);
  });

  it('pays once when two goals in different currencies pay at the same moment', async () => {
    const { account, me, seeded } = await household();
    const [dollars, euros] = [await goalWith(seeded, 'USD', 500), await goalWith(seeded, 'EUR', 500)];
    const bought = await payment(seeded, account, 100, 90);
    const answers = await Promise.all([me.pay(dollars, bought, 100), me.pay(euros, bought, 90)]);
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 400]);
    await expect(db.em().count(GoalTransactionFunding, { transactionKey: { transactionKey: bought } }, { filters: false })).resolves.toBe(1);
  });

  it('says nothing of a payment on an account the member cannot see, or of another household', async () => {
    const { seeded } = await household();
    const em = db.em();
    const usd = await currencyFor(em, 'USD');
    const partner = await addPartner(em, seeded, { currency: usd });
    const hidden = await addAccount(em, seeded, { balance: 5000, currency: usd, isPrivate: true, name: 'Secret' });
    const readable = await addAccount(em, seeded, { balance: 5000, currency: usd, isPrivate: true });
    await addShare(em, seeded, readable, partner);
    const [dollars, pounds] = [await goalWith(seeded, 'USD', 500, { owner: partner }), await goalWith(seeded, 'GBP', 500)];
    const secret = await payment(seeded, hidden, 100, 90);
    const owner = as(seeded.appuser);
    await owner.pay(dollars, secret, 30).expect(200);

    const unknown = await as(partner).pay(dollars, 999_999, 1);
    for (const [goalKey, amount] of [[dollars, 1], [dollars, 9999], [pounds, 1]] as const) {
      const { body, status } = await as(partner).pay(goalKey, secret, amount);
      expect([status, body]).toEqual([404, unknown.body]);
    }
    const nowhere = await as(partner).left(999_999);
    expect(nowhere).toMatchObject({ status: 404 });
    await expect(as(partner).left(secret)).resolves.toEqual(nowhere);
    const shared = await payment(seeded, readable, 100, 90);
    await expect(as(partner).refused(dollars, shared, 1)).resolves.toMatchObject({ code: 'account_read_only', status: 403 });
    // That a goal paid some of it is for those who can pay it.
    await expect(as(partner).left(shared)).resolves.toEqual({ code: 'account_read_only', status: 403 });
    await expect(owner.left(secret)).resolves.toEqual({ EUR: 63, USD: 70 });
    const viewer = await addPartner(em, seeded, { role: HouseholdRole.VIEWER });
    await expect(as(viewer).left(await payment(seeded, seeded.account, 100, 90))).resolves.toEqual({ code: 'account_read_only', status: 403 });
    // The goal is the household's: what left it shows, never what it paid.
    await expect(as(partner).held(dollars)).resolves.toBe(470);

    const stranger = await seedHousehold(em);
    await expect(as(stranger.appuser).refused(dollars, secret, 1)).resolves.toMatchObject({ status: 404 });
    await expect(as(stranger.appuser).left(secret)).resolves.toEqual(nowhere);
    const theirs = await goalWith(stranger, 'USD', 500);
    await expect(as(stranger.appuser).refused(theirs, secret, 1)).resolves.toMatchObject({ status: 404 });
  });
});
