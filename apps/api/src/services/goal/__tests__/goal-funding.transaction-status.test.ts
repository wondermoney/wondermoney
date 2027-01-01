import { describe, expect, it, vi } from 'vitest';

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Goal, GoalStatus } from '@entity/Goal';
import { GoalActivityType } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { Transaction } from '@entity/Transaction';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { GoalService } from '../goal.service';

/*
 * A goal pays for an expense by funding it. An EXPIRED transaction is a charge the bank retracted:
 * the money never left, so there is nothing to pay for. A funding made before the charge expired
 * is the user's own record and stays, flagged, so they can decide; reversing it still works.
 */
describe('goal funding and transaction status', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const today = new Date('2026-10-01T12:00:00Z');

  async function seedGoalWithMoney(household: Household, assigned = 100) {
    const service = new GoalService(db.em());
    const context = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const goal = await service.createGoal({ ...context, currencyKey: household.currency.currencyKey, name: 'Holiday', targetAmount: 1000 });
    await new GoalService(db.em()).assignMoneyToGoal({ ...context, amount: assigned, goalKey: goal.goalKey });
    return { context, goalKey: goal.goalKey };
  }

  const available = async (household: Household, goalKey: number) => {
    const { summary } = await new GoalService(db.em()).getGoal({ appuserKey: household.appuser.appuserKey, goalKey, tenantKey: household.tenant.tenantKey });
    return summary.availableAmount;
  };

  it('refuses to fund an expired transaction and leaves the goal balance alone', async () => {
    const household = await seedHousehold(db.em());
    const { context, goalKey } = await seedGoalWithMoney(household);
    const retracted = await addTransaction(db.em(), household, { amount: -40, date: today, status: 'EXPIRED' });

    const attempt = new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: retracted.transactionKey });

    await expect(attempt).rejects.toMatchObject({ code: 'transaction_expired', status: 400 });
    await expect(db.em().count(GoalTransactionFunding, {})).resolves.toBe(0);
    await expect(available(household, goalKey)).resolves.toBe(100);
  });

  it.each(['BOOKED', 'PENDING', null] as const)('funds a %s transaction', async (status) => {
    const household = await seedHousehold(db.em());
    const { context, goalKey } = await seedGoalWithMoney(household);
    const charge = await addTransaction(db.em(), household, { amount: -40, date: today, status });

    await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: charge.transactionKey });

    await expect(available(household, goalKey)).resolves.toBe(60);
  });

  async function fundThenExpire(household: Household) {
    const { context, goalKey } = await seedGoalWithMoney(household);
    const charge = await addTransaction(db.em(), household, { amount: -40, date: today, status: 'PENDING' });
    const funding = await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: charge.transactionKey });
    const em = db.em();
    await em.nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { transactionStatusKey: household.statuses.EXPIRED });
    return { charge, context, fundingKey: funding.goalTransactionFundingKey, goalKey };
  }

  it('keeps a funding whose transaction expired afterwards, and reverses it on request', async () => {
    const household = await seedHousehold(db.em());
    const { context, fundingKey, goalKey } = await fundThenExpire(household);
    await expect(available(household, goalKey)).resolves.toBe(60);

    await new GoalService(db.em()).undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey: fundingKey });

    await expect(available(household, goalKey)).resolves.toBe(100);
    const funding = await db.em().findOneOrFail(GoalTransactionFunding, { goalTransactionFundingKey: fundingKey });
    expect(funding.reversedAt).toBeInstanceOf(Date);
  });

  it('keeps counting a funding whose transaction is hidden, and reverses it on request', async () => {
    const household = await seedHousehold(db.em());
    const { context, goalKey } = await seedGoalWithMoney(household);
    const charge = await addTransaction(db.em(), household, { amount: -80, date: today, status: 'BOOKED' });
    const other = await addTransaction(db.em(), household, { amount: -80, date: today, status: 'BOOKED' });
    const funding = await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 80, goalKey, transactionKey: charge.transactionKey });
    await db.em().nativeUpdate(Transaction, { transactionKey: charge.transactionKey }, { hidden: true });

    await expect(available(household, goalKey)).resolves.toBe(20);
    await expect(new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 80, goalKey, transactionKey: other.transactionKey })).rejects.toMatchObject({ status: 400 });
    const page = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 });
    expect(page.activities.some((activity) => activity.type === GoalActivityType.SPENT_FROM_GOAL)).toBe(true);

    await new GoalService(db.em()).undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey: funding.goalTransactionFundingKey });
    await expect(available(household, goalKey)).resolves.toBe(100);
  });

  it('flags the activity of a still-active funding whose transaction expired', async () => {
    const household = await seedHousehold(db.em());
    const { charge, context, goalKey } = await fundThenExpire(household);
    const booked = await addTransaction(db.em(), household, { amount: -10, date: today, status: 'BOOKED' });
    await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 10, goalKey, transactionKey: booked.transactionKey });

    const page = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 });

    // What the client receives: the entities as `res.json` serialises them.
    const { activities } = JSON.parse(JSON.stringify(page)) as { activities: { transactionExpired?: boolean; transactionKey?: number; type: GoalActivityType }[] };
    const spent = activities.filter((activity) => activity.type === GoalActivityType.SPENT_FROM_GOAL);
    const flagOf = (transactionKey: number) => spent.find((activity) => activity.transactionKey === transactionKey)?.transactionExpired;
    expect(flagOf(charge.transactionKey)).toBe(true);
    expect(flagOf(booked.transactionKey)).toBe(false);
    expect(activities.find((activity) => activity.type === GoalActivityType.ASSIGNED)?.transactionExpired).toBe(false);
  });

  it('stops flagging once the funding is reversed', async () => {
    const household = await seedHousehold(db.em());
    const { context, fundingKey, goalKey } = await fundThenExpire(household);
    await new GoalService(db.em()).undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey: fundingKey });

    const { activities } = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 });

    expect(activities.some((activity) => activity.transactionExpired)).toBe(false);
  });

  it('names the funding of each payment still to be undone, also when one transaction was paid twice', async () => {
    const household = await seedHousehold(db.em());
    const { context, goalKey } = await seedGoalWithMoney(household);
    const payment = await addTransaction(db.em(), household, { amount: -70, date: today, status: 'BOOKED' });
    const pay = async (amount: number) => (await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount, goalKey, transactionKey: payment.transactionKey })).goalTransactionFundingKey;
    const undo = (goalTransactionFundingKey: number) => new GoalService(db.em()).undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey });
    const named = async () => {
      const { activities } = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 });
      expect(activities.filter(({ type }) => type !== GoalActivityType.SPENT_FROM_GOAL).every((entry) => entry.goalTransactionFundingKey === null)).toBe(true);
      return activities.filter(({ type }) => type === GoalActivityType.SPENT_FROM_GOAL).map((entry) => [entry.amount, entry.goalTransactionFundingKey]);
    };
    const first = await pay(10);
    const second = await pay(25);
    const third = await pay(10);

    // Newest first.
    await expect(named()).resolves.toEqual([[10, third], [25, second], [10, first]]);

    await undo(first);
    await expect(named()).resolves.toEqual([[10, third], [25, second], [10, null]]);
    // The payment it was paired with is the page's oldest: a page without it names the others the same.
    const page = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 2, offset: 1 });
    expect(page.activities.map((entry) => entry.goalTransactionFundingKey)).toEqual([third, second]);

    await undo(second);
    await undo(third);
    await expect(named()).resolves.toEqual([[10, null], [25, null], [10, null]]);
    await expect(available(household, goalKey)).resolves.toBe(100);
  });

  describe('when the payment is deleted', () => {
    const remove = async (context: { appuserKey: number; tenantKey: number }, ...transactions: Transaction[]) => {
      const em = db.em();
      const rows = await em.find(Transaction, { transactionKey: { $in: transactions.map((row) => row.transactionKey) } }, { populate: ['accountKey'] });
      return deleteTransactions(em, context, rows);
    };

    it('returns the money to each goal that paid, once, and says so in their activity', async () => {
      const household = await seedHousehold(db.em());
      const { context, goalKey } = await seedGoalWithMoney(household);
      const other = await seedGoalWithMoney(household, 50);
      const payment = await addTransaction(db.em(), household, { amount: -70, date: today, status: 'BOOKED' });
      const kept = await addTransaction(db.em(), household, { amount: -10, date: today, status: 'BOOKED' });
      const undone = await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 5, goalKey, transactionKey: payment.transactionKey });
      await new GoalService(db.em()).undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey: undone.goalTransactionFundingKey });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: payment.transactionKey });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 30, goalKey: other.goalKey, transactionKey: payment.transactionKey });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 10, goalKey, transactionKey: kept.transactionKey });

      await remove(context, payment);

      const { summary } = await new GoalService(db.em()).getGoal({ ...context, goalKey });
      expect(summary).toMatchObject({ availableAmount: 90, spentAmount: 10 });
      await expect(available(household, other.goalKey)).resolves.toBe(50);
      const { activities } = await new GoalService(db.em()).getGoalActivity({ ...context, goalKey, limit: 50, offset: 0 });
      expect(activities.filter((activity) => activity.type === GoalActivityType.TRANSACTION_FUNDING_REVERSED).map((activity) => activity.amount).sort()).toEqual([40, 5]);
    });

    it('returns it to an archived goal once that is restored', async () => {
      const household = await seedHousehold(db.em());
      const { context, goalKey } = await seedGoalWithMoney(household, 40);
      const payment = await addTransaction(db.em(), household, { amount: -30, date: today, status: 'BOOKED' });
      const kept = await addTransaction(db.em(), household, { amount: -10, date: today, status: 'BOOKED' });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 30, goalKey, transactionKey: payment.transactionKey });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 10, goalKey, transactionKey: kept.transactionKey });
      await new GoalService(db.em()).archiveGoal({ ...context, goalKey });

      await expect(remove(context, payment)).resolves.toMatchObject({ deletedTransactionIds: [payment.transactionKey] });
      await expect(available(household, goalKey)).resolves.toBe(0);

      await new GoalService(db.em()).restoreGoal({ ...context, goalKey });
      await expect(available(household, goalKey)).resolves.toBe(30);
      await new GoalService(db.em()).moveMoneyOutOfGoal({ ...context, amount: 30, goalKey });
      await new GoalService(db.em()).archiveGoal({ ...context, goalKey });
      await new GoalService(db.em()).restoreGoal({ ...context, goalKey });
      await expect(available(household, goalKey)).resolves.toBe(0);
    });

    it('returns it to a completed goal', async () => {
      const household = await seedHousehold(db.em());
      const { context, goalKey } = await seedGoalWithMoney(household, 40);
      const payment = await addTransaction(db.em(), household, { amount: -40, date: today, status: 'BOOKED' });
      await new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 40, goalKey, transactionKey: payment.transactionKey });
      await db.em().nativeUpdate(Goal, { goalKey }, { status: GoalStatus.COMPLETED });

      await remove(context, payment);

      await expect(available(household, goalKey)).resolves.toBe(40);
    });

    it.skipIf(!process.env['TEST_POSTGRES_URL'])('never leaves money spent on it when both happen at once', async () => {
      const household = await seedHousehold(db.em());
      const { context, goalKey } = await seedGoalWithMoney(household, 400);
      const refusals: (number | undefined)[] = [];
      for (let round = 0; round < 15; round += 1) {
        const payment = await addTransaction(db.em(), household, { amount: -20, date: today, status: 'BOOKED' });
        const [, deletion] = await Promise.allSettled([
          new GoalService(db.em()).fundTransactionFromGoal({ ...context, amount: 20, goalKey, transactionKey: payment.transactionKey }),
          remove(context, payment),
        ]);
        // Refused with nothing changed, it can be asked for again.
        if (deletion.status === 'rejected') {
          refusals.push((deletion.reason as { status?: number }).status);
          await remove(context, payment);
        }
        await expect(available(household, goalKey)).resolves.toBe(400);
      }
      expect(refusals.filter((status) => status !== 409)).toEqual([]);
    });
  });
});
