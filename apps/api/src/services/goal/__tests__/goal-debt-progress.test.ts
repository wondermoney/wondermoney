import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addTransaction, currencyFor, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { dataFiles, emptyHousehold, exportBytes } from '@app/__tests__/__helpers__/restore-fixtures';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Currency } from '@entity/Currency';
import { Goal, GoalType } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { Transaction } from '@entity/Transaction';
import { restoreHousehold } from '@service/data-restore/household-restore';
import { readRestoreArchive } from '@service/data-restore/restore-reader';
import { deleteTransactions } from '@service/transaction/transaction-deletion.service';
import { linkReimbursement } from '@service/transaction/transaction-reimbursement.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { balanceIncludesUntil, loadGoalSpending } from '../goal-debt-spending';
import type { GoalSummary } from '../goal-summary.service';
import { GoalService } from '../goal.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-10-01T12:00:00Z');
/** The random sequences begin on 26 October, and run into November. */
const FIRST_DAY = 25;
const NOVEMBER = 31;

/*
 * Money reserved in a debt goal and then spent has paid the debt, so what is owed must not go back
 * up. A balance the person enters already includes what they paid until that day.
 */
describe('what is still owed on a debt goal', () => {
  const db = useTestDatabase();
  const service = () => new GoalService(db.em());
  // Never back in time within a day: what was linked before a balance is told by the clock.
  const setDay = (day: number) => vi.setSystemTime(Math.max(START + day * DAY_MS, Date.now()));
  const dateOf = (day: number) => new Date(START + day * DAY_MS);

  beforeEach(() => {
    vi.useFakeTimers({ now: START, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function debtGoal(household: Household, input: { currentBalance?: number; targetDate?: Date; timeZone?: string } = {}) {
    await db.em().nativeUpdate(Account, { accountKey: household.account.accountKey }, { appuserCurrencyBalance: 1_000_000 });
    const context = { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
    const currency = { currencyKey: household.currency.currencyKey };
    const { goalKey } = await service().createGoal({ ...context, ...currency, currentBalance: 1000, minimumPayment: 100, name: 'Card', targetAmount: 1000, type: GoalType.DEBT_PAYDOWN, ...input });
    const payAt = (amount: number, date: Date, account?: Account): Promise<Transaction> => addTransaction(db.em(), household, { account, amount: -amount, date, status: 'BOOKED' });
    const pay = (amount: number, day: number, account?: Account) => payAt(amount, dateOf(day), account);
    return {
      assign: (amount: number) => service().assignMoneyToGoal({ ...context, amount, goalKey }),
      context,
      enterBalance: (currentBalance: null | number) => service().updateGoal({ ...context, currentBalance, goalKey, timeZone: input.timeZone }),
      goalKey,
      link: async (payment: Transaction, amount = -payment.settlementAmount!) => {
        // Time passes between two requests.
        vi.setSystemTime(Date.now() + 1000);
        const { goalTransactionFundingKey } = await service().fundTransactionFromGoal({ ...context, amount, goalKey, transactionKey: payment.transactionKey });
        vi.setSystemTime(Date.now() + 1000);
        return goalTransactionFundingKey;
      },
      moveOut: (amount: number) => service().moveMoneyOutOfGoal({ ...context, amount, goalKey }),
      pay,
      payAt,
      summary: async () => (await service().getGoal({ ...context, goalKey })).summary,
      unlink: (goalTransactionFundingKey: number) => service().undoTransactionFunding({ ...context, goalKey, goalTransactionFundingKey }),
    };
  }

  const redate = (payment: Transaction, day: number) => db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionDate: dateOf(day) });
  const correct = (payment: Transaction, amount: number) => db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { appuserSettlementAmount: -amount, settlementAmount: -amount });
  const remove = async (goal: Awaited<ReturnType<typeof debtGoal>>, payment: Transaction) => {
    const em = db.em();
    const rows = await em.find(Transaction, { transactionKey: payment.transactionKey }, { populate: ['accountKey'] });
    expect((await deleteTransactions(em, goal.context, rows)).deletedTransactionIds).toEqual([payment.transactionKey]);
  };

  /** The goal as another member of the household reads it. */
  const summaryFor = async (goalKey: number, viewer: { appuserKey: number; tenantKey: number }) => {
    const em = db.em();
    setTenantContext(em, viewer);
    return (await new GoalService(em).getGoal({ ...viewer, goalKey })).summary;
  };
  /** The goal after `member` exports the household and a new one restores the file, and after that one does the same. */
  const summaryAfterRestore = async (member: { appuserKey: number; tenantKey: number }, again = true): Promise<GoalSummary> => {
    const parsed = await readRestoreArchive(await exportBytes(db.em(), member), {});
    const target = await emptyHousehold(db.em());
    const context = { appuserKey: target.appuser.appuserKey, tenantKey: target.tenant.tenantKey };
    await restoreHousehold(db.em(), context, parsed, { dryRun: false });
    const [goal, ...others] = await service().listGoals(context);
    expect(others).toEqual([]);
    if (again) await expect(summaryAfterRestore(context, false)).resolves.toEqual(goal!.summary);
    return goal!.summary;
  };

  /** What the goal says is owed and how far along it is. */
  const standing = async (goal: Awaited<ReturnType<typeof debtGoal>>) => {
    const { progressPercentage, remainingToTarget } = await goal.summary();
    return { owed: remainingToTarget, progress: progressPercentage };
  };

  it('keeps the progress when the reserved money pays the debt, and once the balance is lowered', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(400);
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });

    await goal.link(await goal.pay(400, 3));
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });

    setDay(5);
    await goal.enterBalance(600);
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('keeps the progress when the debt is paid the day the goal is created', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    await goal.assign(400);
    await goal.link(await goal.pay(400, 0));
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it.each(['pay first', 'lower first'])('counts a payment and a lowered balance once, all on the day the goal is created (%s)', async (order) => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    await goal.assign(400);
    if (order === 'lower first') await goal.enterBalance(600);
    await goal.link(await goal.pay(400, 0));
    if (order === 'pay first') await goal.enterBalance(600);
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('takes a first balance entered later as today\'s only once the goal has paid something', async () => {
    const household = await seedHousehold(db.em());
    const unpaid = await debtGoal(household, { currentBalance: undefined });
    await unpaid.assign(400);
    await unpaid.unlink(await unpaid.link(await unpaid.pay(100, 0)));
    await unpaid.enterBalance(1000);
    await unpaid.link(await unpaid.pay(400, 0));
    await expect(standing(unpaid)).resolves.toEqual({ owed: 600, progress: 40 });

    const paid = await debtGoal(household, { currentBalance: undefined });
    await paid.assign(400);
    await paid.link(await paid.pay(400, 0));
    await paid.enterBalance(600);
    await expect(standing(paid)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('counts what a goal paid from an account the member cannot see before its first balance', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const goal = await debtGoal(household, { currentBalance: undefined });
    const account = await addAccount(db.em(), household, { isPrivate: true });
    await goal.assign(400);
    await goal.link(await goal.pay(400, 0, account));

    const viewer = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
    const em = db.em();
    setTenantContext(em, viewer);
    await new GoalService(em).updateGoal({ ...viewer, currentBalance: 600, goalKey: goal.goalKey });
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  // Both evenings and mornings when the person's day is not the UTC day. The bank sends today's date
  // with no time; a payment typed in carries the time.
  describe.each([
    { now: '2026-12-25T01:00:00Z', timeZone: 'America/Sao_Paulo', today: '2026-12-24', where: 'Sao Paulo at 22:00' },
    { now: '2026-12-24T19:00:00Z', timeZone: 'Pacific/Auckland', today: '2026-12-25', where: 'Auckland at 08:00' },
  ])('in $where', ({ now, timeZone, today }) => {
    it.each([
      ['from the bank', new Date(`${today}T00:00:00Z`)],
      ['typed in', new Date(Date.parse(now) + 60_000)],
    ])('keeps the progress of a payment made today, %s, and counts it once when the balance is lowered', async (_kind, date) => {
      vi.setSystemTime(now);
      const goal = await debtGoal(await seedHousehold(db.em()), { timeZone });
      await goal.assign(400);
      await goal.link(await goal.payAt(400, date));
      await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
      await goal.enterBalance(600);
      await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
    });
  });

  it('does not count a payment twice when it is imported after the balance was lowered', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    await goal.assign(400);
    setDay(5);
    await goal.enterBalance(600);
    setDay(6);
    await goal.link(await goal.pay(400, 3));

    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('owes a payment again once it is unlinked and its money leaves the goal', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(400);
    const funding = await goal.link(await goal.pay(400, 3));

    await goal.unlink(funding);
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
    await goal.moveOut(400);
    await expect(standing(goal)).resolves.toEqual({ owed: 1000, progress: 0 });
  });

  it('owes the refunded part of a payment again, by the share the goal paid', async () => {
    const household = await seedHousehold(db.em());
    const goal = await debtGoal(household);
    setDay(3);
    await goal.assign(400);
    const payment = await goal.pay(400, 3);
    await goal.link(payment, 200);
    const refund = await addTransaction(db.em(), household, { amount: 100, date: dateOf(4), status: 'BOOKED' });
    await linkReimbursement(db.em(), goal.context, refund.transactionKey, { amount: 100, expenseTransactionKey: payment.transactionKey });

    // 200 reserved, and 200 spent of which half of the 100 refund came back.
    await expect(standing(goal)).resolves.toEqual({ owed: 650, progress: 35 });
  });

  it('counts the larger of the lowered balance and the spending on a goal with no balance day', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    await goal.assign(500);
    await goal.link(await goal.pay(400, 0));
    await db.em().nativeUpdate(Goal, { goalKey: goal.goalKey }, { currentBalance: 700, currentBalanceIncludesUntil: null });

    await expect(standing(goal)).resolves.toEqual({ owed: 500, progress: 50 });
  });

  it('gives both members one figure when only one sees the account that paid', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const viewer = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
    const goal = await debtGoal(household, { targetDate: new Date('2026-10-31T00:00:00Z') });
    const account = await addAccount(db.em(), household, { isPrivate: true });
    const both = async (owed: number) => {
      const summary = await goal.summary();
      expect(summary.remainingToTarget + summary.availableAmount).toBe(owed);
      await expect(summaryFor(goal.goalKey, viewer)).resolves.toEqual(summary);
      await expect(summaryAfterRestore(goal.context)).resolves.toEqual(summary);
      await expect(summaryAfterRestore(viewer)).resolves.toEqual(summary);
    };
    setDay(4);
    await goal.assign(800);
    await goal.enterBalance(600);
    setDay(5);
    // The balance already included it.
    await goal.link(await goal.pay(400, 2, account));
    await both(600);

    const later = await goal.pay(400, 5, account);
    await goal.link(later);
    await both(200);
    const refund = await addTransaction(db.em(), household, { account, amount: 100, date: dateOf(5), status: 'BOOKED' });
    await linkReimbursement(db.em(), goal.context, refund.transactionKey, { amount: 100, expenseTransactionKey: later.transactionKey });
    await both(300);
    await remove(goal, later);
    await both(600);

    // What the other member reads of the entries: that money was spent, never on what.
    const em = db.em();
    setTenantContext(em, viewer);
    const { activities } = await new GoalService(em).getGoalActivity({ ...viewer, goalKey: goal.goalKey, limit: 50, offset: 0 });
    const spent = activities.filter((activity) => activity.type === GoalActivityType.SPENT_FROM_GOAL);
    expect(spent).toHaveLength(2);
    for (const entry of spent) {
      expect(entry).toMatchObject({ amount: 400, note: null, transactionExpired: false, transactionKey: null });
      expect(Object.keys(entry)).not.toEqual(expect.arrayContaining([expect.stringMatching(/counted|inBalance/u)]));
    }
  });

  it('needs no more than was missing when the month began, whatever was spent on what the balance included', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()), { targetDate: new Date('2026-10-31T00:00:00Z') });
    const needed = async () => (await goal.summary()).requiredMonthlyContribution;
    setDay(4);
    await goal.enterBalance(1000);
    await goal.assign(1200);
    await goal.link(await goal.pay(400, 3));
    await expect(needed()).resolves.toBe(1000);
    // Entered again, the balance includes nothing it did not before.
    setDay(5);
    await goal.enterBalance(1000);
    await expect(needed()).resolves.toBe(1000);

    const deleted = await goal.pay(400, 6);
    await goal.link(deleted);
    await expect(needed()).resolves.toBe(1000);
    await remove(goal, deleted);
    await expect(needed()).resolves.toBe(1000);

    await goal.link(await goal.pay(400, 6));
    setDay(6);
    await goal.enterBalance(600);
    await expect(needed()).resolves.toBe(1000);
  });

  it('needs the same after two exports and restores with an unlinked payment that is not in the file', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const goal = await debtGoal(household, { targetDate: new Date('2026-10-31T00:00:00Z') });
    const account = await addAccount(db.em(), household, { isPrivate: true });
    setDay(4);
    await goal.assign(400);
    await goal.unlink(await goal.link(await goal.pay(300, 4, account)));
    const summary = await goal.summary();
    expect(summary).toMatchObject({ monthlyShortfall: 600, requiredMonthlyContribution: 1000 });
    await expect(summaryAfterRestore({ appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey })).resolves.toEqual(summary);
  });

  it.each(['already included', 'refunded'])('is behind while money is owed this month, after spending on a payment that was %s', async (kind) => {
    const household = await seedHousehold(db.em());
    const goal = await debtGoal(household, { targetDate: new Date('2026-10-31T00:00:00Z') });
    setDay(4);
    await goal.assign(400);
    if (kind === 'already included') await goal.enterBalance(1000);
    const payment = await goal.pay(400, 4);
    await goal.link(payment);
    if (kind === 'refunded') {
      const refund = await addTransaction(db.em(), household, { amount: 400, date: dateOf(4), status: 'BOOKED' });
      await linkReimbursement(db.em(), goal.context, refund.transactionKey, { amount: 400, expenseTransactionKey: payment.transactionKey });
    }
    await goal.assign(600);
    await expect(goal.summary()).resolves.toMatchObject({ monthlyShortfall: 400, remainingToTarget: 400, requiredMonthlyContribution: 1000, status: 'behind' });
    await goal.assign(400);
    await expect(goal.summary()).resolves.toMatchObject({ monthlyShortfall: 0, remainingToTarget: 0, status: 'funded' });
  });

  it('reads as before the payment once it is deleted', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()), { targetDate: new Date('2026-10-31T00:00:00Z') });
    setDay(4);
    await goal.assign(400);
    const before = await goal.summary();
    const payment = await goal.pay(400, 4);
    await goal.link(payment);
    await remove(goal, payment);
    await expect(goal.summary()).resolves.toEqual(before);
  });

  it('restores spending without its payment from a file older than its amount as before', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    await db.em().nativeUpdate(Goal, { goalKey: goal.goalKey }, { currentBalanceEnteredAt: null, currentBalanceIncludesUntil: null });
    setDay(3);
    await goal.assign(800);
    for (const amount of [100, 250]) await goal.link(await goal.pay(amount, 3));
    await goal.unlink(await goal.link(await goal.pay(100, 3)));
    await db.em().nativeUpdate(GoalActivity, { goalKey: { goalKey: goal.goalKey } }, { transactionKey: null });
    await db.em().getConnection().execute('delete from goal_transaction_funding where goal_key = ?', [goal.goalKey]);
    // 1000 less 350 paid and 450 reserved.
    await expect(standing(goal)).resolves.toMatchObject({ owed: 200 });
    await goal.enterBalance(650);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 200 });
  });

  it('keeps a payment included that the balance included when it was linked, through later balances', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(4);
    await goal.assign(400);
    await goal.enterBalance(600);
    const payment = await goal.pay(400, 4);
    await goal.link(payment);
    for (const day of [6, 2, 9]) {
      await redate(payment, day);
      await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
    }
    // Without a balance, everything the goal paid counts off the original amount.
    await goal.enterBalance(null);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
    await goal.enterBalance(550);
    await redate(payment, 12);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 550 });
  });

  it('goes by the date of a payment that was new when it was linked, later or earlier', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(4);
    await goal.assign(400);
    await goal.enterBalance(1000);
    const payment = await goal.pay(400, 5);
    await goal.link(payment);
    for (const [day, owed] of [[5, 600], [8, 600], [3, 1000], [5, 600]] as const) {
      await redate(payment, day);
      await expect(standing(goal)).resolves.toMatchObject({ owed });
    }
  });

  it('exports of a hidden payment only what still counts and whether the balance included it', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const goal = await debtGoal(household);
    const account = await addAccount(db.em(), household, { isPrivate: true });
    await db.em().nativeUpdate(Account, { accountKey: account.accountKey }, { accountName: 'Secret account' });
    setDay(4);
    await goal.assign(400);
    const payment = await goal.pay(400, 2, account);
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { bankMerchantName: 'Secret lender', description: 'Secret payment', notes: 'Secret note' });
    await goal.link(payment);
    const refund = await addTransaction(db.em(), household, { account, amount: 100, date: dateOf(3), status: 'BOOKED' });
    await linkReimbursement(db.em(), goal.context, refund.transactionKey, { amount: 100, expenseTransactionKey: payment.transactionKey });

    const files = dataFiles(await exportBytes(db.em(), { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey }));
    const spent = files['goal-activities']?.filter((activity) => activity['type'] === 'spent_from_goal');
    expect(spent).toEqual([{
      amount: '400', categoryId: null, countedAmount: '300', createdByMemberId: expect.any(Number), currency: 'EUR', destinationType: null, goalId: 1,
      inBalanceWhenSpent: false, memberId: expect.any(Number), note: null, occurredAt: expect.stringMatching(/^2026-10-05T12:00/u), sourceType: null, transactionId: null, type: 'spent_from_goal',
    }]);
    expect(files['goal-transaction-fundings']).toEqual([]);
    const text = JSON.stringify(files);
    expect(text).not.toContain('Secret');
    // The days of the payment and its refund.
    expect(text).not.toMatch(/2026-10-0[34]/u);
  });

  it('gives every reader the same figure, in the detail, the list and the strategy', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(500);
    await goal.link(await goal.pay(400, 3));

    const [listed] = await service().listGoals(goal.context);
    const strategy = await service().getDebtStrategy(goal.context);
    expect((await goal.summary()).debtProjection?.currentBalance).toBe(500);
    expect(listed?.summary.debtProjection?.currentBalance).toBe(500);
    expect(strategy.debts.map((debt) => debt.balance)).toEqual([500]);
  });

  it('owes the same for a member who cannot see the account that paid', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const goal = await debtGoal(household);
    const account = await addAccount(db.em(), household, { isPrivate: true });
    setDay(3);
    await goal.assign(400);
    await goal.link(await goal.pay(400, 3, account));
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });

    const viewer = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
    const em = db.em();
    setTenantContext(em, viewer);
    const { summary } = await new GoalService(em).getGoal({ ...viewer, goalKey: goal.goalKey });
    expect(summary.remainingToTarget).toBe(600);
  });

  it('leaves another household out', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    const neighbour = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await neighbour.assign(400);
    await neighbour.link(await neighbour.pay(400, 3));

    await expect(standing(goal)).resolves.toEqual({ owed: 1000, progress: 0 });
    await expect(standing(neighbour)).resolves.toEqual({ owed: 600, progress: 40 });

    const keys = [goal.goalKey, neighbour.goalKey];
    await expect(loadGoalSpending(db.em(), neighbour.context.tenantKey, keys)).resolves.toEqual(new Map([[neighbour.goalKey, [expect.objectContaining({ amount: 400 })]]]));
    await expect(loadGoalSpending(db.em(), goal.context.tenantKey, keys)).resolves.toEqual(new Map());
  });

  it('needs the month\'s full amount once, before and after it pays the debt', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()), { targetDate: new Date('2026-10-31T00:00:00Z') });
    const needed = { monthlyShortfall: 500, requiredMonthlyContribution: 1000, status: 'behind' };
    setDay(3);
    await goal.assign(700);
    await goal.moveOut(200);
    await expect(goal.summary()).resolves.toMatchObject(needed);
    await goal.link(await goal.pay(500, 3));
    await expect(goal.summary()).resolves.toMatchObject(needed);
    setDay(4);
    await goal.enterBalance(500);
    await expect(goal.summary()).resolves.toMatchObject(needed);
  });

  it('includes what was spent before a changed balance for good, whatever date the payment gets', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(500);
    const payment = await goal.pay(400, 3);
    await goal.link(payment, 300);
    await goal.enterBalance(600);
    await redate(payment, 5);
    await expect(standing(goal)).resolves.toEqual({ owed: 400, progress: 60 });

    // The rest of the same payment is linked afterwards, so its date decides: it is new.
    const rest = await goal.link(payment, 100);
    await expect(standing(goal)).resolves.toEqual({ owed: 400, progress: 60 });
    // Unlinked, its money is reserved again; so is the part the balance includes.
    await goal.unlink(rest);
    await expect(standing(goal)).resolves.toEqual({ owed: 400, progress: 60 });
  });

  it('tells apart two equal parts of one payment, linked before and after the balance', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(400);
    const payment = await goal.pay(400, 3);
    const included = await goal.link(payment, 200);
    await goal.enterBalance(800);
    await redate(payment, 5);
    await goal.link(payment, 200);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
    await goal.unlink(included);
    await goal.moveOut(200);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
  });

  it('counts a typed payment once when it is deleted and the bank\'s copy is linked', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()));
    setDay(3);
    await goal.assign(400);
    const typed = await goal.pay(400, 3);
    await goal.link(typed);
    await remove(goal, typed);
    await goal.link(await goal.pay(400, 3));
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('takes a balance as the first one when the only payment was deleted', async () => {
    const goal = await debtGoal(await seedHousehold(db.em()), { currentBalance: undefined });
    await goal.assign(400);
    const typed = await goal.pay(400, 0);
    await goal.link(typed);
    await remove(goal, typed);
    await goal.enterBalance(1000);
    await goal.link(await goal.pay(400, 0));
    await expect(standing(goal)).resolves.toEqual({ owed: 600, progress: 40 });
  });

  it('counts no more than the payment is now, shared by the goals that paid it', async () => {
    const household = await seedHousehold(db.em());
    const goal = await debtGoal(household);
    const other = await debtGoal(household);
    setDay(3);
    await goal.assign(300);
    await other.assign(100);
    const payment = await goal.pay(400, 3);
    await goal.link(payment, 300);
    await other.link(payment, 100);
    await correct(payment, 40);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 970 });
    await expect(standing(other)).resolves.toMatchObject({ owed: 990 });

    // What was linked keeps counting as it was when the payment turns out larger.
    await correct(payment, 500);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 700 });
    await correct(payment, 0);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 1000 });
  });

  it('never lowers the debt when a refunded payment is deleted', async () => {
    const household = await seedHousehold(db.em());
    const goal = await debtGoal(household);
    setDay(3);
    await goal.assign(400);
    const payment = await goal.pay(400, 3);
    await goal.link(payment);
    const refund = await addTransaction(db.em(), household, { amount: 400, date: dateOf(4), status: 'BOOKED' });
    await linkReimbursement(db.em(), goal.context, refund.transactionKey, { amount: 400, expenseTransactionKey: payment.transactionKey });
    await expect(standing(goal)).resolves.toMatchObject({ owed: 1000 });
    await remove(goal, payment);
    // The goal has its money back: it lowers the debt only while it stays reserved.
    await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
    await goal.moveOut(400);
    await expect(standing(goal)).resolves.toMatchObject({ owed: 1000 });
  });

  it('counts nothing for a payment the bank retracted, and all of a hidden one', async () => {
    const household = await seedHousehold(db.em());
    const goal = await debtGoal(household);
    setDay(3);
    await goal.assign(400);
    const payment = await goal.pay(400, 3);
    await goal.link(payment);
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { hidden: true });
    await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
    await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { transactionStatusKey: household.statuses.EXPIRED }, { filters: false });
    await expect(standing(goal)).resolves.toMatchObject({ owed: 1000 });
  });

  // 400 in the goal's currency was 440 in the account's: neither may be compared with the other.
  describe('a payment settled in another currency', () => {
    async function foreignPayment(goalCurrency: 'member' | 'settlement') {
      const household = await seedHousehold(db.em());
      const goal = await debtGoal(household);
      setDay(3);
      await goal.assign(400);
      const payment = await goal.pay(400, 3);
      await goal.link(payment);
      const em = db.em();
      const other = (await em.findOne(Currency, { code: 'USD' })) ?? em.create(Currency, { code: 'USD', num: '840' }, { partial: true });
      await em.flush();
      const amounts = { appuserSettlementAmount: -400, settlementAmount: -440 };
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, goalCurrency === 'member'
        ? { ...amounts, appuserCurrencyKey: household.currency, settlementCurrencyKey: other }
        : { appuserCurrencyKey: other, appuserSettlementAmount: -360, settlementAmount: -400, settlementCurrencyKey: household.currency });
      return { goal, payment };
    }

    it('is compared in the member\'s currency when that is the goal\'s', async () => {
      const { goal, payment } = await foreignPayment('member');
      await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { appuserSettlementAmount: -200, settlementAmount: -220 });
      await expect(standing(goal)).resolves.toMatchObject({ owed: 800 });
    });

    it('is compared in the account\'s currency once the member\'s has changed', async () => {
      const { goal, payment } = await foreignPayment('settlement');
      await expect(standing(goal)).resolves.toMatchObject({ owed: 600 });
      await db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { appuserSettlementAmount: -180, settlementAmount: -200 });
      await expect(standing(goal)).resolves.toMatchObject({ owed: 800 });
    });
  });

  describe('a payment goals in both of its currencies pay', () => {
    /** A dollar and a euro debt of 1000, each half paid by one payment of 400 dollars, 360 euros to its owner, on a private account. */
    async function paidByBoth() {
      const household = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), household);
      const euros = await debtGoal(household);
      const em = db.em();
      const usd = await currencyFor(em, 'USD');
      const account = await addAccount(em, household, { currency: usd, isPrivate: true });
      const { goalKey } = await service().createGoal({ ...euros.context, currencyKey: usd.currencyKey, currentBalance: 1000, minimumPayment: 100, name: 'Dollar card', targetAmount: 1000, type: GoalType.DEBT_PAYDOWN });
      em.create(GoalActivity, { amount: 200, appuserKey: household.appuser, currencyKey: usd, goalKey: await em.findOneOrFail(Goal, { goalKey }), tenantKey: household.tenant, type: GoalActivityType.ASSIGNED }, { partial: true });
      setDay(3);
      await euros.assign(180);
      await em.flush();
      const payment = await addTransaction(db.em(), household, { account, amount: -400, currency: usd, date: dateOf(3), status: 'BOOKED' });
      const restate = (settled: number, inEuros: number) => db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, { appuserCurrencyKey: household.currency, appuserSettlementAmount: -inEuros, settlementAmount: -settled });
      await restate(400, 360);
      vi.setSystemTime(Date.now() + 1000);
      await service().fundTransactionFromGoal({ ...euros.context, amount: 200, goalKey, transactionKey: payment.transactionKey });
      await euros.link(payment, 180);
      const members = [euros.context, { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey }];
      const owedIn = async (context: { appuserKey: number; tenantKey: number }) => {
        const em = db.em();
        setTenantContext(em, context);
        return Object.fromEntries<number>((await new GoalService(em).listGoals(context)).map(({ currencyCode, summary }) => [String(currencyCode), summary.remainingToTarget] as const));
      };
      return { account, context: euros.context, household, members, owedIn, payment, restate };
    }

    it('counts for each goal in its own currency, and by its share once the bank books less', async () => {
      const { context, owedIn, restate } = await paidByBoth();
      await expect(owedIn(context)).resolves.toEqual({ EUR: 820, USD: 800 });
      // Half of it: each goal paid half, so each counts half of what it gave.
      await restate(200, 180);
      await expect(owedIn(context)).resolves.toEqual({ EUR: 910, USD: 900 });
      // The euro's rate alone moved: 180 of 300 euros and half of the dollars are more than all of it.
      await restate(400, 300);
      await expect(owedIn(context)).resolves.toEqual({ EUR: 836.3636, USD: 818.1818 });
      await restate(400, 450);
      await expect(owedIn(context)).resolves.toEqual({ EUR: 820, USD: 800 });
    });

    it('owes the refunded part again, by the share each goal paid', async () => {
      const { account, context, household, owedIn, payment } = await paidByBoth();
      const refund = await addTransaction(db.em(), household, { account, amount: 100, currency: account.currencyKey, date: dateOf(4), status: 'BOOKED' });
      await linkReimbursement(db.em(), context, refund.transactionKey, { amount: 100, expenseTransactionKey: payment.transactionKey });
      await expect(owedIn(context)).resolves.toEqual({ EUR: 865, USD: 850 });
    });

    it('reads the same for both members, and after either exports and restores it', async () => {
      const { context, members, owedIn, restate } = await paidByBoth();
      await restate(200, 180);
      for (const member of members) {
        await expect(owedIn(member)).resolves.toEqual({ EUR: 910, USD: 900 });
        const bytes = await exportBytes(db.em(), member);
        const fundings = dataFiles(bytes)['goal-transaction-fundings'] ?? [];
        // The other member cannot see the payment, so their file says only what it still counts.
        expect(fundings.map(({ amount, currency }) => [amount, currency])).toEqual(member === context ? [['200', 'USD'], ['180', 'EUR']] : []);
        const target = await emptyHousehold(db.em());
        const restored = { appuserKey: target.appuser.appuserKey, tenantKey: target.tenant.tenantKey };
        await restoreHousehold(db.em(), restored, await readRestoreArchive(bytes, {}), { dryRun: false });
        await expect(owedIn(restored)).resolves.toEqual({ EUR: 910, USD: 900 });
      }
    });
  });

  it('reads the payments of all goals of a list in one query', async () => {
    const household = await seedHousehold(db.em());
    const goals = [await debtGoal(household), await debtGoal(household), await debtGoal(household)];
    setDay(3);
    for (const [index, goal] of goals.entries()) {
      await goal.assign(100 * (index + 1));
      await goal.link(await goal.pay(100 * (index + 1), 3));
    }
    const em = db.em();
    const execute = vi.spyOn(em.getConnection(), 'execute');
    const listed = await new GoalService(em).listGoals(goals[0]!.context);
    const paymentQueries = execute.mock.calls.filter(([sql]) => String(sql).includes('from goal_transaction_funding f'));
    execute.mockRestore();
    expect(paymentQueries).toHaveLength(1);
    expect(new Map(listed.map((goal) => [goal.goalKey, goal.summary.remainingToTarget]))).toEqual(new Map(goals.map((goal, index) => [goal.goalKey, 900 - 100 * index])));
  });

  /*
   * The model is the lender's own book: every payment lowers it, whether or not the app knows yet,
   * and the balance a person enters is what the book says. So the goal must say what the book says,
   * plus payments it was not told about since, less the money still reserved. The app's row of a
   * payment may be wrong and be put right later: its date, its amount, or the row itself.
   */
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('agrees with the lender through any sequence of steps (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const pick = (max: number) => Math.floor(random() * max);
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const viewer = { appuserKey: partner.appuserKey, tenantKey: household.tenant.tenantKey };
    // The other member never sees what was paid from it.
    const hidden = await addAccount(db.em(), household, { isPrivate: true });
    // Made late in October, so that the month turns on the way. The deadline is this month's end or past: all of it is needed now.
    setDay(FIRST_DAY);
    const goal = await debtGoal(household, { targetDate: new Date('2026-10-31T00:00:00Z') });
    // `entered`: the balance a person entered includes it. `settled`: it was linked by then.
    // `known`: the balance included it before it was linked. `month`: the one it was linked in.
    interface Payment { amount: number; day: number; entered: boolean; funded: number; funding: null | number; known: boolean; month: number; row: Transaction; settled: boolean }
    const payments: Payment[] = [];
    // `includes` is the last day in the entered balance: the day before the goal was created, at first.
    let [book, day, includes, reserve] = [1000, FIRST_DAY, FIRST_DAY - 1, 0];
    // Of the month so far: what was put in, and what was missing when it began.
    let [month, putIn, missingAtStart] = [0, 0, 1000];
    const steps: string[] = [];
    const enter = async () => {
      includes = day;
      for (const payment of payments) Object.assign(payment, { entered: true, settled: payment.funding !== null });
      await goal.enterBalance(book);
    };
    const pay = (entered: boolean) => {
      const amount = Math.min(25 * (1 + pick(6)), book);
      book -= amount;
      const account = pick(2) === 0 ? hidden : undefined;
      const add = async () => payments.push({ amount, day, entered, funded: 0, funding: null, known: false, month: 0, row: await goal.pay(amount, day, account), settled: false });
      return { add, amount };
    };

    let before = { missing: 1000, owed: 1000 };
    const advance = (days: number) => {
      setDay(day += days);
      if (month === 0 && day >= NOVEMBER) [month, putIn, missingAtStart] = [1, 0, before.missing];
    };
    for (let step = 0; step < 60; step += 1) {
      // A payment the balance includes, re-dated after it was linked, would count as new if linked again.
      const linkable = payments.filter((payment) => payment.funding === null && payment.amount > 0 && reserve > 0 && (!payment.entered || payment.day <= includes));
      const linked = payments.filter((payment) => payment.funding !== null);
      // Rows a goal paid are changed more often than others, and linking is the likeliest step.
      const changed = linked.length > 0 && pick(4) > 0 ? linked : payments;
      const action = pick(13);
      let mustNotMove = false;
      if (action <= 1) {
        const amount = 25 * (1 + pick(5));
        await goal.assign(amount);
        reserve += amount;
        putIn += amount;
        steps.push(`assign ${amount}`);
      } else if (action === 2 && book > 0) {
        // The same day as the last step half of the time, unless a changed balance already took that day.
        advance(includes === day ? 1 : pick(2));
        const { add, amount } = pay(false);
        await add();
        steps.push(`pay ${amount} on day ${day}`);
      } else if ((action === 3 || action >= 10) && linkable.length > 0) {
        const payment = linkable[pick(linkable.length)]!;
        // The goal pays what it can of it.
        payment.funded = Math.min(payment.amount, reserve);
        payment.funding = await goal.link(payment.row, payment.funded);
        reserve -= payment.funded;
        Object.assign(payment, { known: payment.entered, month });
        mustNotMove = !payment.entered;
        steps.push(`spend ${payment.funded} of day ${payment.day}`);
      } else if (action === 4) {
        advance(pick(2));
        await enter();
        steps.push(`enter ${book} on day ${day}`);
      } else if (action === 5 && book > 0) {
        // The balance is lowered first, for a payment made later the same day.
        advance(pick(2));
        const { add, amount } = pay(true);
        await enter();
        await add();
        steps.push(`enter ${book}, then pay ${amount}, on day ${day}`);
      } else if (action === 6 && linked.length > 0) {
        const payment = linked[pick(linked.length)]!;
        await goal.unlink(payment.funding!);
        payment.funding = null;
        payment.settled = false;
        reserve += payment.funded;
        steps.push(`unlink ${payment.funded} of day ${payment.day}`);
      } else if (action === 7 && payments.length > 0) {
        const payment = changed[pick(changed.length)]!;
        // Included and not linked, it is known by its date alone, so that stays within the balance's days.
        if (payment.entered && payment.funding === null) payment.day -= pick(3);
        else payment.day += 1 + pick(3);
        await redate(payment.row, payment.day);
        mustNotMove = true;
        steps.push(`re-date ${payment.amount} to day ${payment.day}`);
      } else if (action === 8 && payments.length > 0) {
        const payment = changed[pick(changed.length)]!;
        const amount = 25 * pick(7);
        // The balance came from the lender, who had the right amount all along.
        if (!payment.entered) {
          if (book + payment.amount - amount < 0) continue;
          book += payment.amount - amount;
        }
        steps.push(`correct ${payment.amount} of day ${payment.day} to ${amount}`);
        payment.amount = amount;
        await correct(payment.row, amount);
      } else if (action === 9 && payments.length > 0) {
        const payment = changed[pick(changed.length)]!;
        payments.splice(payments.indexOf(payment), 1);
        if (payment.funding !== null) reserve += payment.funded;
        await remove(goal, payment.row);
        const kind = pick(2);
        if (kind === 0 && payment.amount > 0) {
          // The bank's copy replaces a typed row. Its money is back in the goal until that is linked.
          const copyDay = payment.entered ? Math.min(payment.day, includes) : payment.day + pick(2);
          payments.push({ ...payment, day: copyDay, funded: 0, funding: null, row: await goal.pay(payment.amount, copyDay, payment.row.accountKey), settled: false });
          steps.push(`replace ${payment.amount} of day ${payment.day} with day ${copyDay}`);
        } else {
          if (!payment.entered) book += payment.amount;
          steps.push(`delete ${payment.amount} of day ${payment.day}`);
        }
      } else continue;

      const told = (payment: Payment) => (payment.funding === null ? 0 : Math.min(payment.funded, payment.amount));
      const sum = (rows: Payment[], of: (payment: Payment) => number) => rows.reduce((total, payment) => total + of(payment), 0);
      const isNew = payments.filter((payment) => !payment.entered);
      const missing = book + sum(isNew, (payment) => payment.amount - told(payment)) - reserve;
      const owed = Math.max(missing, 0);
      const after = await goal.summary();
      // The steps are compared too, so that a failure prints them.
      const moved = mustNotMove && after.remainingToTarget !== before.owed;
      expect({ moved, owed: after.remainingToTarget, progress: after.progressPercentage, steps }).toEqual({ moved: false, owed, progress: expect.closeTo((1000 - owed) / 10, 6), steps });

      // What the month needs: the debt before its payments, less the reserve it began with.
      const ofMonth = payments.filter((payment) => payment.funding !== null && payment.month === month);
      const reserveAtStart = reserve + sum(ofMonth, (payment) => payment.funded) - putIn;
      const debtAtStart = book + sum(isNew, (payment) => payment.amount - (payment.month === month ? 0 : told(payment)))
        + sum(ofMonth.filter((payment) => payment.settled && !payment.known), told);
      // A row put right shows that more was missing all along.
      if (action === 8 || action === 9) missingAtStart += Math.max(missing - before.missing, 0);
      expect({ needed: after.requiredMonthlyContribution, steps }).toEqual({ needed: Math.max(debtAtStart - reserveAtStart, 0), steps });
      // It is all needed this month, so what is short is what is owed.
      expect({ short: after.monthlyShortfall, status: after.status, steps }).toEqual({ short: owed, status: owed > 0 ? 'behind' : 'funded', steps });
      expect(after.requiredMonthlyContribution).toBeLessThanOrEqual(Math.max(missingAtStart, 0));
      await expect(summaryFor(goal.goalKey, viewer)).resolves.toEqual(after);
      before = { missing, owed };
    }
    expect(steps.length).toBeGreaterThan(12);

    const summary = await goal.summary();
    await expect(summaryAfterRestore(goal.context)).resolves.toEqual(summary);
    await expect(summaryAfterRestore(viewer)).resolves.toEqual(summary);
  });
});

describe('balanceIncludesUntil', () => {
  // The clocks change at midnight there: that evening, 23:00 to 23:59 comes twice, or 00:00 is skipped or comes twice.
  it.each([
    ['America/Santiago', '2026-04-04', '2026-04-05T04:00:00.000Z', '-04:00'],
    ['America/Santiago', '2026-09-05', '2026-09-06T04:00:00.000Z', '-04:00'],
    ['America/Godthab', '2026-10-24', '2026-10-25T02:00:00.000Z', '-02:00'],
    ['America/Scoresbysund', '2026-10-24', '2026-10-25T02:00:00.000Z', '-02:00'],
    ['Africa/Cairo', '2026-04-23', '2026-04-23T22:00:00.000Z', '+02:00'],
    ['America/Havana', '2026-10-31', '2026-11-01T04:00:00.000Z', '-04:00'],
    ['Atlantic/Azores', '2026-10-24', '2026-10-25T00:00:00.000Z', '+00:00'],
  ])('ends a day in %s on %s when the next one starts', (timeZone, day, nextDay, offset) => {
    const stored = balanceIncludesUntil(new Date(`${day}T15:00:00Z`), { isFirst: false, timeZone });
    expect(stored).toBe(`${day}T23:59:59.999${offset}`);
    expect(Date.parse(stored)).toBe(Date.parse(nextDay) - 1);
    // A goal's first balance the day after includes the same.
    expect(balanceIncludesUntil(new Date(Date.parse(nextDay) + 12 * 60 * 60 * 1000), { isFirst: true, timeZone })).toBe(stored);
  });
});

/** Mulberry32: the same steps for the same seed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
