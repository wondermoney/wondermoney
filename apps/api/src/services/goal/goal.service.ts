import { EntityManager, LockMode } from '@mikro-orm/core';
import { roundDownToCurrency } from '@wondermoney/shared';
import Big from 'big.js';

import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import type { TenantContext } from '@app/database/filters/tenant-filter';
import { HIDDEN_FILTER } from '@app/database/filters/tenant-filter';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { Goal, GoalStatus, GoalType } from '@entity/Goal';
import { GoalAccountLink } from '@entity/GoalAccountLink';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { Loan } from '@entity/Loan';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { type AccountActor, assertAccountWritable, writableTransactionKeys } from '@service/account/account-access';
import { ACCOUNT_BALANCE_POPULATE, accountBalanceIn, loadAccountRates } from '@service/currency/account-balance';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { lockGoals } from '@service/transaction/transaction-lock';
import { EXPIRED_TRANSACTION_STATUS, isExpiredStatusName } from '@service/transaction/transaction-status';
import { accountNameOrNull } from '@utils/account-name';
import { scrubDatabaseError } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import { BadRequestError, ERROR_CODE, NotFoundError } from '@utils/errors';
import { big, convertMoney, Money, roundDownDisplay, subtractMoney, sumMoney } from '@utils/money';

import { compareStrategies } from './debt-projection.service';
import { goalActivityDelta, goalBalance, SPENDING_TYPES } from './goal-balance';
import { balanceIncludesUntil, loadGoalSpending, type SpendingByGoal } from './goal-debt-spending';
import { isGoalMutable, returnMoneyOfPaymentsDeletedSinceArchived, reverseFunding } from './goal-funding-reversal';
import { leftToPay, type PaidByGoal, paidByGoals, payableIn, type StoredPayment, storedPaymentOf } from './goal-payment';
import { balanceIncludes, buildGoalSummary, remainingGoalDebt } from './goal-summary.service';

export interface ActivityPageInput extends AccountActor { goalKey: number; limit: number; offset: number }

export interface ArchiveGoalInput extends TenantContext { goalKey: number }
/** `amount` is in the goal's currency, whatever the person's own is; a `currency` that is sent has to be that one. */
export interface AssignMoneyToGoalInput extends TenantContext { amount: number; currency?: string; goalKey: number; note?: string }
export interface AvailableToAssignInput extends TenantContext { currency?: string }
export interface CreateGoalInput extends DebtGoalFields, TenantContext { currencyKey: number; description?: null | string; monthlyContributionTarget?: null | number; name: string; priority?: number; targetAmount: number; targetDate?: Date | null }
export interface DebtGoalFields {
  annualInterestRateBps?: null | number;
  currentBalance?: null | number;
  extraPayment?: null | number;
  loanKey?: null | number;
  minimumPayment?: null | number;
  /** The IANA time zone of whoever enters `currentBalance`: which day today is for them. */
  timeZone?: string;
  type?: GoalType;
}
/** `amount` is in the goal's currency. */
export interface FundTransactionFromGoalInput extends TenantContext { amount: number; goalKey: number; transactionKey: number }
export interface GetGoalInput extends TenantContext { goalKey: number; now?: Date }
export interface LeftToPayInput extends AccountActor { transactionKey: number }
export interface LinkGoalAccountInput extends TenantContext { accountKey: number; goalKey: number }
export interface ListGoalsInput extends TenantContext { includeArchived?: boolean }
/** `amount` is in the goal's currency, whatever the person's own is; a `currency` that is sent has to be that one. */
export interface MoveMoneyOutOfGoalInput extends TenantContext { amount: number; currency?: string; goalKey: number; note?: string }
export interface RestoreGoalInput extends TenantContext { goalKey: number }
export interface UndoTransactionFundingInput extends TenantContext { goalKey: number; goalTransactionFundingKey: number }
export interface UpdateGoalInput extends DebtGoalFields, TenantContext { currencyKey?: number; description?: null | string; goalKey: number; monthlyContributionTarget?: null | number; name?: string; priority?: number; targetAmount?: number; targetDate?: Date | null }

/** What a goal paid for still left it when the transaction is hidden. Who may see its account still applies. */
const HIDDEN_TOO = { filters: { [HIDDEN_FILTER]: false } };

/** What is left, as the largest amount of its currency a goal can pay. */
const mostToPay = (left: Big, code: string): number => roundDownToCurrency(left.round(4, Big.roundDown).toNumber(), code);

export class GoalService {
  constructor(private readonly em: EntityManager) {}

  async archiveGoal(input: ArchiveGoalInput): Promise<Goal> {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      const activities = await em.find(GoalActivity, { deletedAt: undefined, goalKey: goal, tenantKey: getRef(em, Tenant, input.tenantKey) }, HIDDEN_TOO);
      if (!goalBalance(activities).eq(0)) throw new BadRequestError('Goal must have zero balance before archiving');
      goal.status = GoalStatus.ARCHIVED;
      goal.archivedAt = new Date();
      const activity = new GoalActivity();
      activity.appuserKey = getRef(em, Appuser, input.appuserKey);
      activity.goalKey = goal;
      activity.tenantKey = getRef(em, Tenant, input.tenantKey);
      activity.type = GoalActivityType.ARCHIVED;
      em.persist([goal, activity]);
      await em.flush();
      return goal;
    });
  }

  async assignMoneyToGoal(input: AssignMoneyToGoalInput) {
    return this.em.transactional(async (em) => {
      // The available balance is shared across goals and members, even when the
      // individual goals and their currencies never share a row lock.
      await em.getConnection().execute('select pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.GOAL_ASSIGNMENT, input.tenantKey], 'all', em.getTransactionContext());
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      this.assertGoalIsMutable(goal);
      this.assertAmountInGoalCurrency(goal, input.currency);
      const existing = await this.getGoalActivities(goal, input, em);
      const amount = this.normalizeAndValidateAmount(input.amount);
      const activity = this.buildGoalActivity(em, goal, input, GoalActivityType.ASSIGNED, amount);
      const { available, exchangeRateMissing } = await this.loadAssignablePool(input, em, goal.currencyKey.code);
      if (new Big(input.amount).gt(available)) {
        if (exchangeRateMissing) throw new BadRequestError('An exchange rate from or to the goal currency is missing, so not all money can be assigned', ERROR_CODE.GOAL_EXCHANGE_RATE_MISSING);
        throw new BadRequestError('Assigned amount cannot exceed money available to assign', ERROR_CODE.GOAL_AMOUNT_NOT_AVAILABLE);
      }
      await this.saveMoneyEntry(em, goal, activity);
      return { goal, summary: await this.buildSummary(goal, [...existing, activity], new Date(), input, em) };
    });
  }

  async createGoal(input: CreateGoalInput): Promise<Goal> {
    const goal = new Goal();
    goal.appuserKey = getRef(this.em, Appuser, input.appuserKey);
    goal.currencyKey = getRef(this.em, Currency, input.currencyKey);
    goal.description = input.description ?? undefined;
    goal.name = input.name;
    goal.priority = input.priority ?? 0;
    goal.monthlyContributionTarget = input.monthlyContributionTarget ?? undefined;
    goal.status = GoalStatus.ACTIVE;
    goal.targetAmount = input.targetAmount;
    goal.targetDate = input.targetDate ?? undefined;
    goal.tenantKey = getRef(this.em, Tenant, input.tenantKey);
    goal.type = input.type ?? GoalType.SAVE_UP;
    if (goal.type === GoalType.DEBT_PAYDOWN) {
      this.enterCurrentBalance(goal, input.currentBalance, { isFirst: true, timeZone: input.timeZone });
      goal.annualInterestRateBps = input.annualInterestRateBps ?? undefined;
      goal.minimumPayment = input.minimumPayment ?? undefined;
      goal.extraPayment = input.extraPayment ?? undefined;
      goal.loanKey = await this.resolveLoan(input.loanKey, input);
    }

    const activity = new GoalActivity();
    activity.appuserKey = getRef(this.em, Appuser, input.appuserKey);
    activity.goalKey = goal;
    activity.tenantKey = getRef(this.em, Tenant, input.tenantKey);
    activity.type = GoalActivityType.GOAL_CREATED;
    this.em.persist([goal, activity]);
    await this.em.flush();
    return goal;
  }

  async fundTransactionFromGoal(input: FundTransactionFromGoalInput) {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      this.assertGoalIsMutable(goal);
      const transaction = await this.lockTransaction(input.transactionKey, input, em);
      const payment = this.expenseOf(transaction);
      const goalCurrency = goal.currencyKey.currencyKey;
      const payable = payableIn(transaction, goalCurrency);
      if (!payable) throw new BadRequestError('The transaction has no amount in the goal currency', ERROR_CODE.GOAL_CURRENCY_NOT_PAYABLE);

      const [paid, goalActivities] = await Promise.all([this.getStandingFundings(transaction, input, em), this.getGoalActivities(goal, input, em)]);
      const rawAmount = new Big(input.amount);
      const amount = this.normalizeAndValidateAmount(input.amount);
      const left = leftToPay(payment, payable, paid, goalCurrency);
      // What is left in a converted currency can end between two amounts that can be stored.
      if (rawAmount.gt(left) || big(amount).gt(left)) {
        const { code } = goal.currencyKey;
        throw new BadRequestError('Funding amount cannot exceed transaction remaining amount', ERROR_CODE.GOAL_FUNDING_EXCEEDS_TRANSACTION, { currency: code, max: String(mostToPay(left, code)) });
      }
      if (rawAmount.gt(goalBalance(goalActivities))) throw new BadRequestError('Funding amount cannot exceed goal available balance');

      const funding = new GoalTransactionFunding();
      funding.amount = amount;
      funding.currencyKey = goal.currencyKey;
      funding.goalKey = goal;
      const now = new Date();
      const spending = { amount, date: transaction.transactionDate ?? now, inBalanceWhenSpent: null, spent: amount, spentAt: now };
      funding.inBalanceWhenSpent = goal.currentBalanceIncludesUntil == null ? undefined : balanceIncludes({ currentBalanceEnteredAt: null, currentBalanceIncludesUntil: goal.currentBalanceIncludesUntil }, spending);
      funding.transactionKey = transaction;
      funding.tenantKey = getRef(em, Tenant, input.tenantKey);
      const activity = new GoalActivity();
      activity.amount = amount;
      activity.appuserKey = getRef(em, Appuser, input.appuserKey);
      activity.createdByAppuserKey = getRef(em, Appuser, input.appuserKey);
      activity.currencyKey = goal.currencyKey;
      activity.goalKey = goal;
      activity.tenantKey = getRef(em, Tenant, input.tenantKey);
      activity.transactionKey = transaction;
      activity.type = GoalActivityType.SPENT_FROM_GOAL;
      em.persist([funding, activity]);
      await em.flush();
      return funding;
    });
  }

  /**
   * Total real money the user can still assign to goals: the sum of their active account
   * balances minus what's already assigned across ALL of their goals (a pooled "ready to
   * assign" figure, not per-goal or per-linked-account — goal-account links are cosmetic
   * only and don't reserve balance), and how complete it is. In the viewer's currency, or in
   * `currency`: money is assigned to a goal in the goal's own.
   *
   * A converted balance is rarely whole cents, so the pool is rounded down to the decimals of its
   * currency: what is answered can always be assigned to a goal in it.
   */
  async getAvailableToAssignSummary(input: AvailableToAssignInput, em: EntityManager = this.em): Promise<{ availableToAssign: number; currency: string; exchangeRateMissing: boolean; isComplete: boolean; unconvertedAccounts: number }> {
    const { available, currency, exchangeRateMissing, isComplete, unconvertedAccounts } = await this.loadAssignablePool(input, em, input.currency);
    return { availableToAssign: roundDownDisplay(available, currency), currency, exchangeRateMissing, isComplete, unconvertedAccounts };
  }

  async getGoal(input: GetGoalInput) {
    const goal = await this.findGoal(input.goalKey, input, ['accountLinks', 'accountLinks.accountKey', 'currencyKey']);
    const activities = await this.em.find(GoalActivity, { deletedAt: undefined, goalKey: goal, tenantKey: getRef(this.em, Tenant, input.tenantKey) }, { ...HIDDEN_TOO, orderBy: { occurredAt: 'desc' } });
    return { goal: this.serializeGoal(goal), summary: await this.buildSummary(goal, activities, input.now ?? new Date(), input) };
  }

  /**
   * The most that goals can still pay toward a transaction, by currency: what
   * {@link fundTransactionFromGoal} would refuse more than. For who may pay it, as it tells what goals
   * already paid. Empty while the transaction has no amount a goal can pay.
   *
   * `isComplete` is false when a goal paid in a currency the transaction has no amount in any longer:
   * nothing more can be paid then, though goals may not have paid for all of it.
   */
  async getLeftToPay(input: LeftToPayInput): Promise<{ amounts: { currency: string; max: number }[]; isComplete: boolean }> {
    const transaction = await this.em.findOne(Transaction, { deletedAt: undefined, tenantKey: getRef(this.em, Tenant, input.tenantKey), transactionKey: input.transactionKey }, { populate: ['accountKey.currencyKey', 'appuserCurrencyKey', 'transactionStatusKey'] });
    const account = transaction?.accountKey;
    if (!transaction || !account) throw new NotFoundError('Transaction not found');
    await assertAccountWritable(this.em, account, input);
    const payment = this.expenseOf(transaction);
    const paid = await this.getStandingFundings(transaction, input);
    const currencies = new Map([transaction.appuserCurrencyKey, account.currencyKey].flatMap((currency) => (currency ? [[currency.currencyKey, currency.code] as const] : [])));
    const payables = [...currencies].flatMap(([currency, code]) => {
      const payable = payableIn(transaction, currency);
      return payable?.gt(0) ? [{ code, currency, payable }] : [];
    });
    return {
      amounts: payables.map(({ code, currency, payable }) => ({ currency: code, max: mostToPay(leftToPay(payment, payable, paid, currency), code) })),
      isComplete: payables.every(({ currency }) => paidByGoals(payment, paid, currency).complete),
    };
  }

  /**
   * Cross-goal debt payoff strategy comparison: avalanche (highest rate first) vs snowball
   * (lowest balance first) across the user's active debt-paydown goals, sharing a pooled
   * extra budget (the sum of each debt goal's extra payment).
   */
  async getDebtStrategy(input: TenantContext) {
    const viewer = await this.em.findOneOrFail(Appuser, { appuserKey: input.appuserKey }, { populate: ['currencyKey'] });
    const currencyCode = viewer.currencyKey.code;
    const goals = await this.em.find(Goal, {
      deletedAt: undefined,
      status: GoalStatus.ACTIVE,
      tenantKey: getRef(this.em, Tenant, input.tenantKey),
      type: GoalType.DEBT_PAYDOWN,
    }, { orderBy: { priority: 'desc' }, populate: ['currencyKey'] });

    const empty = { avalanche: null, currencyCode, debts: [], extraBudget: 0, snowball: null, unconvertedCurrencies: [] };
    if (goals.length === 0) return empty;

    const activities = await this.em.find(GoalActivity, {
      deletedAt: undefined,
      goalKey: { goalKey: { $in: goals.map((goal) => goal.goalKey) } },
      tenantKey: getRef(this.em, Tenant, input.tenantKey),
    }, HIDDEN_TOO);
    const activitiesByGoal = Map.groupBy(activities, (activity) => activity.goalKey.goalKey);
    const spending = await loadGoalSpending(this.em, input.tenantKey, goals.map((goal) => goal.goalKey));
    const balances = goals.map((goal) => {
      const ofGoal = activitiesByGoal.get(goal.goalKey) ?? [];
      return {
        balance: remainingGoalDebt({
          availableAmount: goalBalance(ofGoal).toNumber(),
          currentBalance: goal.currentBalance,
          currentBalanceEnteredAt: goal.currentBalanceEnteredAt,
          currentBalanceIncludesUntil: goal.currentBalanceIncludesUntil,
          originalAmount: goal.targetAmount,
          spending: spending.get(goal.goalKey) ?? [],
        }),
        goal,
      };
    });
    const eligible = ({ balance, goal }: (typeof balances)[number]) => balance > 0 && (goal.minimumPayment ?? 0) > 0;
    if (!balances.some(eligible)) return empty;

    const relevant = balances.filter((item) => eligible(item) || (item.goal.extraPayment ?? 0) > 0);
    const asOf = new Date();
    const pairs = relevant.map(({ goal }) => ({ from: goal.currencyKey.code, to: currencyCode }));
    const rates = await loadRateTable(this.em, pairs, { from: asOf, to: asOf }, rateScope(input.tenantKey));
    const missing = new Set<string>();
    const converted = relevant.flatMap((item) => {
      const from = item.goal.currencyKey.code;
      const rate = rates.rateOn(from, currencyCode, asOf);
      if (rate == null) {
        missing.add(from);
        return [];
      }
      return [{ ...item, rate }];
    });
    if (missing.size > 0) return { ...empty, unconvertedCurrencies: [...missing].sort() };

    const debts = converted.filter(eligible).map(({ balance, goal, rate }) => ({
      annualInterestRateBps: goal.annualInterestRateBps ?? 0,
      balance: convertMoney(balance, rate),
      id: goal.goalKey,
      minimumPayment: convertMoney(goal.minimumPayment ?? 0, rate),
      name: goal.name,
    }));
    const extraBudget = sumMoney(converted.map(({ goal, rate }) => convertMoney(goal.extraPayment ?? 0, rate)));

    const { avalanche, snowball } = compareStrategies({
      debts: debts.map((debt) => ({ annualInterestRateBps: debt.annualInterestRateBps, balance: debt.balance, id: debt.id, minimumPayment: debt.minimumPayment })),
      extraBudget,
    });
    return { avalanche, currencyCode, debts, extraBudget, snowball, unconvertedCurrencies: [] };
  }

  /** The transaction a funding of this goal paid toward; undefined when there is no such funding. */
  async getFundedTransactionKey(input: UndoTransactionFundingInput): Promise<number | undefined> {
    const funding = await this.em.findOne(
      GoalTransactionFunding,
      { deletedAt: undefined, goalKey: { goalKey: input.goalKey }, goalTransactionFundingKey: input.goalTransactionFundingKey, tenantKey: { tenantKey: input.tenantKey } },
      // Apart from the identity map, so that the undo reads the funding anew once it is locked.
      { ...HIDDEN_TOO, disableIdentityMap: true },
    );
    return funding?.transactionKey.transactionKey;
  }

  /**
   * A page of the goal's activity. Each entry carries `transactionExpired`: true on a
   * `spent_from_goal` entry whose transaction has since expired (the bank retracted it) while the
   * goal still pays for it, i.e. some funding of that transaction from this goal is not reversed.
   * Such fundings are kept, not unlinked: they are the user's record, and the flag lets a client
   * warn and offer the reversal. `goalTransactionFundingKey` names the funding to reverse while it
   * stands, to a member who can change the transaction's account.
   */
  async getGoalActivity(input: ActivityPageInput): Promise<{ activities: GoalActivityEntryDto[]; limit: number; offset: number; total: number }> {
    const goal = await this.findGoal(input.goalKey, input, ['currencyKey']);
    const [activities, total] = await this.em.findAndCount(
      GoalActivity,
      { deletedAt: undefined, goalKey: goal, tenantKey: getRef(this.em, Tenant, input.tenantKey) },
      // The key breaks ties between entries recorded at the same instant, so offset pages never
      // repeat one entry and skip another.
      { ...HIDDEN_TOO, limit: input.limit, offset: input.offset, orderBy: [{ occurredAt: 'desc' }, { goalActivityKey: 'desc' }], populate: ['currencyKey'] },
    );
    const [expiredFundedTransactionKeys, standingFundingKeys] = await Promise.all([this.getExpiredFundedTransactionKeys(goal, activities, input), this.getStandingFundingKeys(goal, activities, input)]);
    const entries = activities.map((activity) =>
      toGoalActivityEntryDto(activity, {
        goalTransactionFundingKey: standingFundingKeys.get(activity.goalActivityKey) ?? null,
        transactionExpired: activity.type === GoalActivityType.SPENT_FROM_GOAL && !!activity.transactionKey && expiredFundedTransactionKeys.has(activity.transactionKey.transactionKey),
      }),
    );
    return { activities: entries, limit: input.limit, offset: input.offset, total };
  }

  async linkGoalAccount(input: LinkGoalAccountInput) {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      this.assertGoalIsMutable(goal);
      const account = await em.findOne(Account, { accountKey: input.accountKey, deletedAt: undefined, tenantKey: getRef(em, Tenant, input.tenantKey) });
      if (!account) throw new NotFoundError('Account not found');
      const tenantKey = getRef(em, Tenant, input.tenantKey);
      const existing = await em.findOne(GoalAccountLink, { accountKey: account, deletedAt: undefined, goalKey: goal, tenantKey });
      if (existing) return existing;
      const link = new GoalAccountLink();
      link.accountKey = account;
      link.goalKey = goal;
      link.tenantKey = tenantKey;
      em.persist(link);
      await em.flush();
      return link;
    });
  }

  async listGoals(input: ListGoalsInput) {
    const where = {
      deletedAt: undefined,
      tenantKey: getRef(this.em, Tenant, input.tenantKey),
    };
    // Goals sort by priority descending (2=high first) so high-priority goals surface first.
    const goals = !input.includeArchived
      ? await this.em.find(Goal, { ...where, status: { $ne: GoalStatus.ARCHIVED } }, { orderBy: { priority: 'desc' }, populate: ['accountLinks', 'accountLinks.accountKey', 'currencyKey'] })
      : await this.em.find(Goal, where, { orderBy: { priority: 'desc' }, populate: ['accountLinks', 'accountLinks.accountKey', 'currencyKey'] });
    const activitiesByGoal = await Promise.all(goals.map(async (goal) => this.getGoalActivities(goal, input)));
    const spending = await loadGoalSpending(this.em, input.tenantKey, goals.filter((goal) => goal.type === GoalType.DEBT_PAYDOWN).map((goal) => goal.goalKey));
    return Promise.all(goals.map(async (goal, index) => ({ ...this.serializeGoal(goal), summary: await this.buildSummary(goal, activitiesByGoal[index] ?? [], new Date(), input, this.em, spending) })));
  }

  async moveMoneyOutOfGoal(input: MoveMoneyOutOfGoalInput) {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      this.assertGoalIsMutable(goal);
      this.assertAmountInGoalCurrency(goal, input.currency);
      const existing = await this.getGoalActivities(goal, input, em);
      const amount = this.normalizeAndValidateAmount(input.amount);
      const balance = goalBalance(existing);
      const rawAmount = new Big(input.amount);
      if (balance.lt(rawAmount)) throw new BadRequestError('Goal balance cannot go negative');
      const activity = this.buildGoalActivity(em, goal, input, GoalActivityType.MOVED_OUT, amount);
      await this.saveMoneyEntry(em, goal, activity);
      return { goal, summary: await this.buildSummary(goal, [...existing, activity], new Date(), input, em) };
    });
  }

  async restoreGoal(input: RestoreGoalInput): Promise<Goal> {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, ['currencyKey']);
      if (goal.status !== GoalStatus.ARCHIVED) throw new BadRequestError('Goal is not archived');
      await returnMoneyOfPaymentsDeletedSinceArchived(em, input, goal, new Date());
      goal.status = GoalStatus.ACTIVE;
      goal.archivedAt = undefined;
      em.persist(goal);
      await em.flush();
      return goal;
    });
  }

  async undoTransactionFunding(input: UndoTransactionFundingInput) {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, []);
      this.assertGoalIsMutable(goal);
      // Read without a lock of its own, which would take the goal and the transaction it joins `for update`
      // (`transaction-lock.ts`). Whoever spends from the goal or returns its money holds the goal, as this
      // does; matching a payment with the bank's moves only a funding already reversed.
      const funding = await em.findOne(GoalTransactionFunding, { deletedAt: undefined, goalKey: goal, goalTransactionFundingKey: input.goalTransactionFundingKey, tenantKey: getRef(em, Tenant, input.tenantKey) }, { ...HIDDEN_TOO, populate: ['currencyKey'], refresh: true });
      if (!funding) throw new NotFoundError('Goal transaction funding not found');
      if (funding.reversedAt) throw new BadRequestError('Goal transaction funding already reversed');
      reverseFunding(em, input, funding, new Date());
      await em.flush();
      return funding;
    });
  }

  async unlinkGoalAccount(input: LinkGoalAccountInput) {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, []);
      this.assertGoalIsMutable(goal);
      const account = await em.findOne(Account, { accountKey: input.accountKey, deletedAt: undefined, tenantKey: getRef(em, Tenant, input.tenantKey) });
      if (!account) throw new NotFoundError('Account not found');
      const link = await em.findOne(GoalAccountLink, { accountKey: account, deletedAt: undefined, goalKey: goal, tenantKey: getRef(em, Tenant, input.tenantKey) });
      if (!link) throw new NotFoundError('Goal account link not found');
      link.deletedAt = new Date();
      em.persist(link);
      await em.flush();
      return link;
    });
  }

  async updateGoal(input: UpdateGoalInput): Promise<Goal> {
    return this.em.transactional(async (em) => {
      const goal = await this.lockGoal(em, input, []);
      this.assertGoalIsMutable(goal);
      if (input.currencyKey !== undefined && input.currencyKey !== goal.currencyKey.currencyKey) {
        const activities = await this.getGoalActivities(goal, input, em);
        if (activities.some((activity) => !goalActivityDelta(activity).eq(0))) {
          throw new BadRequestError('Goal currency cannot change after recording monetary activity');
        }
        goal.currencyKey = getRef(em, Currency, input.currencyKey);
      }
      if (input.name !== undefined) goal.name = input.name;
      if (input.priority !== undefined) goal.priority = input.priority;
      if (input.targetAmount !== undefined) goal.targetAmount = input.targetAmount;
      if (input.description !== undefined) goal.description = input.description ?? undefined;
      if (input.monthlyContributionTarget !== undefined) goal.monthlyContributionTarget = input.monthlyContributionTarget ?? undefined;
      if (input.targetDate !== undefined) goal.targetDate = input.targetDate ?? undefined;
      if (input.currentBalance !== undefined) {
        // Under the goal's lock, which linking a payment takes too.
        const isFirst = goal.currentBalance == null && !(await this.hasSpending(goal, input, em));
        this.enterCurrentBalance(goal, input.currentBalance, { isFirst, timeZone: input.timeZone });
      }
      if (input.annualInterestRateBps !== undefined) goal.annualInterestRateBps = input.annualInterestRateBps ?? undefined;
      if (input.minimumPayment !== undefined) goal.minimumPayment = input.minimumPayment ?? undefined;
      if (input.extraPayment !== undefined) goal.extraPayment = input.extraPayment ?? undefined;
      if (input.loanKey !== undefined) goal.loanKey = await this.resolveLoan(input.loanKey, input, em);
      const activity = new GoalActivity();
      activity.appuserKey = getRef(em, Appuser, input.appuserKey);
      activity.goalKey = goal;
      activity.tenantKey = getRef(em, Tenant, input.tenantKey);
      activity.type = GoalActivityType.GOAL_UPDATED;
      em.persist([goal, activity]);
      await em.flush();
      return goal;
    });
  }

  private assertAmountInGoalCurrency(goal: Goal, currency?: string) {
    if (currency !== undefined && currency !== goal.currencyKey.code) throw new BadRequestError('Currency must match goal currency');
  }

  private assertGoalIsMutable(goal: Goal) {
    if (!isGoalMutable(goal)) throw new BadRequestError('Goal cannot be modified');
  }

  private buildGoalActivity(em: EntityManager, goal: Goal, input: TenantContext & { note?: string }, type: GoalActivityType, amount: number) {
    const activity = new GoalActivity();
    activity.amount = this.normalizeAmount(amount);
    activity.appuserKey = getRef(em, Appuser, input.appuserKey);
    activity.createdByAppuserKey = getRef(em, Appuser, input.appuserKey);
    activity.currencyKey = goal.currencyKey;
    activity.goalKey = goal;
    activity.note = input.note;
    activity.tenantKey = getRef(em, Tenant, input.tenantKey);
    activity.type = type;
    return activity;
  }

  private async buildSummary(goal: Goal, activities: GoalActivity[], now: Date, input: TenantContext, em: EntityManager = this.em, spending?: SpendingByGoal) {
    const thisMonth = activities.filter(({ occurredAt }) => occurredAt.getUTCFullYear() === now.getUTCFullYear() && occurredAt.getUTCMonth() === now.getUTCMonth());
    const isDebt = goal.type === GoalType.DEBT_PAYDOWN;
    return buildGoalSummary({
      assignedThisMonth: this.sumActivities(thisMonth, [GoalActivityType.ASSIGNED, GoalActivityType.MOVED_IN]),
      availableAmount: goalBalance(activities).toNumber(),
      contributedThisMonth: goalBalance(thisMonth.filter(({ type }) => !SPENDING_TYPES.includes(type))).toNumber(),
      currency: goal.currencyKey.code,
      debt: isDebt
        ? {
            annualInterestRateBps: goal.annualInterestRateBps ?? null,
            currentBalance: goal.currentBalance ?? null,
            currentBalanceEnteredAt: goal.currentBalanceEnteredAt ?? null,
            currentBalanceIncludesUntil: goal.currentBalanceIncludesUntil ?? null,
            extraPayment: goal.extraPayment ?? null,
            minimumPayment: goal.minimumPayment ?? null,
            spending: (spending ?? await loadGoalSpending(em, input.tenantKey, [goal.goalKey])).get(goal.goalKey) ?? [],
          }
        : undefined,
      isDebt,
      monthlyContributionTarget: goal.monthlyContributionTarget ?? null,
      now,
      paused: goal.status === GoalStatus.PAUSED,
      spentAmount: this.sumNetSpentActivities(activities),
      spentThisMonth: goalBalance(thisMonth.filter(({ type }) => SPENDING_TYPES.includes(type))).times(-1).toNumber(),
      targetAmount: goal.targetAmount,
      targetDate: goal.targetDate ?? null,
    });
  }

  /** A refused insert is thrown without the row: its text quotes the member's note, and the error is logged. */
  private async saveMoneyEntry(em: EntityManager, goal: Goal, activity: GoalActivity): Promise<void> {
    em.persist([goal, activity]);
    await em.flush().catch((error: unknown) => { throw scrubDatabaseError(error); });
  }

  /** A balance is always written with what it includes: everything spent by now, and payments until a day. */
  private enterCurrentBalance(goal: Goal, balance: null | number | undefined, options: { isFirst: boolean; timeZone?: string }) {
    const now = new Date();
    goal.currentBalance = balance ?? undefined;
    goal.currentBalanceEnteredAt = balance == null ? undefined : now;
    goal.currentBalanceIncludesUntil = balance == null ? undefined : balanceIncludesUntil(now, options);
  }

  private async findGoal(goalKey: number, input: TenantContext, populate: string[] = [], em: EntityManager = this.em, refresh = false): Promise<Goal> {
    const goal = await em.findOne(Goal, { deletedAt: undefined, goalKey, tenantKey: getRef(em, Tenant, input.tenantKey) }, { populate: Array.from(new Set(['currencyKey', ...populate])) as ('currencyKey' | keyof Goal)[], refresh });
    if (!goal) throw new NotFoundError('Goal not found');
    return goal;
  }

  /** The transaction as it is now, held for the rest of the database transaction. */
  private async lockTransaction(transactionKey: number, input: TenantContext, em: EntityManager): Promise<Transaction> {
    const transaction = await em.findOne(Transaction, { deletedAt: undefined, tenantKey: getRef(em, Tenant, input.tenantKey), transactionKey }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
    if (!transaction) throw new NotFoundError('Transaction not found');
    // Apart from the query that locks, which would lock these rows too: the account comes before its
    // transactions (`transaction-lock.ts`), and the status is every household's.
    await em.populate(transaction, ['accountKey', 'transactionStatusKey']);
    return transaction;
  }

  /** The goal as it is once nobody else is changing it, held for the rest of the database transaction. */
  private async lockGoal(em: EntityManager, input: TenantContext & { goalKey: number }, populate: string[] = []): Promise<Goal> {
    await lockGoals(em, input.tenantKey, [input.goalKey]);
    return this.findGoal(input.goalKey, input, populate, em, true);
  }

  /** Transactions on this page that this goal still funds (unreversed) and that have expired. */
  private async getExpiredFundedTransactionKeys(goal: Goal, activities: GoalActivity[], input: TenantContext): Promise<Set<number>> {
    const transactionKeys = [...new Set(activities.flatMap((activity) => (activity.type === GoalActivityType.SPENT_FROM_GOAL && activity.transactionKey ? [activity.transactionKey.transactionKey] : [])))];
    if (transactionKeys.length === 0) return new Set();
    const fundings = await this.em.find(GoalTransactionFunding, {
      deletedAt: undefined,
      goalKey: goal,
      reversedAt: null,
      tenantKey: getRef(this.em, Tenant, input.tenantKey),
      transactionKey: { transactionKey: { $in: transactionKeys }, transactionStatusKey: { name: EXPIRED_TRANSACTION_STATUS } },
    }, HIDDEN_TOO);
    return new Set(fundings.map((funding) => funding.transactionKey.transactionKey));
  }

  private async getGoalActivities(goal: Goal, input: TenantContext, em: EntityManager = this.em): Promise<GoalActivity[]> {
    return em.find(GoalActivity, { deletedAt: undefined, goalKey: goal, tenantKey: getRef(em, Tenant, input.tenantKey) }, { ...HIDDEN_TOO, orderBy: { occurredAt: 'desc' } });
  }

  /**
   * The funding each `spent_from_goal` entry recorded, by the entry's key, while it is not reversed
   * and the actor may reverse it.
   * Nothing stores the link. An entry and its funding are saved together, so the payments of one
   * transaction are paired in the order they were made, each with the first entry of its amount.
   */
  private async getStandingFundingKeys(goal: Goal, activities: GoalActivity[], input: AccountActor): Promise<Map<number, number>> {
    const spentOn = [...new Set(activities.flatMap((activity) => (activity.type === GoalActivityType.SPENT_FROM_GOAL && activity.transactionKey ? [activity.transactionKey.transactionKey] : [])))];
    const transactionKeys = [...(await writableTransactionKeys(this.em, spentOn, input, { includeDeleted: true }))];
    const standing = new Map<number, number>();
    if (transactionKeys.length === 0) return standing;
    const where = { deletedAt: undefined, goalKey: goal, tenantKey: getRef(this.em, Tenant, input.tenantKey), transactionKey: { transactionKey: { $in: transactionKeys } } };
    const [fundings, spent] = await Promise.all([
      this.em.find(GoalTransactionFunding, where, { ...HIDDEN_TOO, orderBy: { goalTransactionFundingKey: 'asc' } }),
      this.em.find(GoalActivity, { ...where, type: GoalActivityType.SPENT_FROM_GOAL }, { ...HIDDEN_TOO, orderBy: { goalActivityKey: 'asc' } }),
    ]);
    const unpaired = [...spent];
    for (const funding of fundings) {
      const activity = unpaired.find((entry) => entry.transactionKey?.transactionKey === funding.transactionKey.transactionKey && big(entry.amount).eq(big(funding.amount)));
      if (!activity) continue;
      unpaired.splice(unpaired.indexOf(activity), 1);
      if (!funding.reversedAt) standing.set(activity.goalActivityKey, funding.goalTransactionFundingKey);
    }
    return standing;
  }

  /** What goals paid toward a transaction and did not take back. */
  private async getStandingFundings(transaction: Transaction, input: TenantContext, em: EntityManager = this.em): Promise<PaidByGoal[]> {
    const fundings = await em.find(GoalTransactionFunding, {
      deletedAt: undefined,
      reversedAt: null,
      tenantKey: getRef(em, Tenant, input.tenantKey),
      transactionKey: transaction,
    }, HIDDEN_TOO);
    return fundings.map((funding) => ({ amount: funding.amount, currency: funding.currencyKey.currencyKey }));
  }

  /** What was paid, of a transaction goals can pay for; refuses any other. */
  private expenseOf(transaction: Transaction): StoredPayment {
    // A retracted charge never moved money, so a goal cannot pay for it. PENDING
    // can: it is committed spending, and its booking replaces it in place.
    if (isExpiredStatusName(transaction.transactionStatusKey?.name)) throw new BadRequestError('Transaction has expired and cannot be funded from a goal', ERROR_CODE.TRANSACTION_EXPIRED);
    const payment = storedPaymentOf(transaction);
    if (!big(payment.standing ?? payment.ownerAmount).lt(0)) throw new BadRequestError('Transaction must be an expense');
    return payment;
  }

  /** Whether anything the goal paid still counts. */
  private async hasSpending(goal: Goal, input: TenantContext, em: EntityManager): Promise<boolean> {
    const spending = (await loadGoalSpending(em, input.tenantKey, [goal.goalKey])).get(goal.goalKey) ?? [];
    return sumMoney(spending.map(({ amount }) => amount)) > 0;
  }

  /**
   * The pool in `poolCurrency`, else the viewer's, at the scale money is stored with. An account no
   * rate converts is left out and counted. An unvalued assignment can consume the whole pool, and
   * so would money in a currency no rate turns back into the viewer's: there is none of it to assign.
   *
   * `exchangeRateMissing` says that a rate is what is missing: an account without a balance yet
   * makes the pool incomplete too.
   */
  private async loadAssignablePool(input: TenantContext, em: EntityManager, poolCurrency?: string): Promise<{ available: number; currency: string; exchangeRateMissing: boolean; isComplete: boolean; unconvertedAccounts: number }> {
    // Household members each keep their own currency, and a goal the one it was created in, so every
    // account balance and every goal's assigned money is converted into one before anything is added.
    const viewerCurrency = (await em.findOneOrFail(Appuser, { appuserKey: input.appuserKey }, { populate: ['currencyKey'] })).currencyKey.code;
    const currency = poolCurrency ?? viewerCurrency;
    const asOf = new Date();

    const accounts = await em.find(Account, {
      closed: false,
      deletedAt: undefined,
      tenantKey: getRef(em, Tenant, input.tenantKey),
    }, { populate: ACCOUNT_BALANCE_POPULATE });
    const activities = await em.find(GoalActivity, {
      deletedAt: undefined,
      tenantKey: getRef(em, Tenant, input.tenantKey),
    }, { ...HIDDEN_TOO, populate: ['currencyKey'] });

    const accountRates = await loadAccountRates(em, accounts, currency, asOf, rateScope(input.tenantKey));
    const assignedByCurrency = new Map<string, Big>();
    for (const activity of activities) {
      const code = activity.currencyKey?.code ?? currency;
      assignedByCurrency.set(code, (assignedByCurrency.get(code) ?? new Big(0)).plus(goalActivityDelta(activity)));
    }
    const assignedCurrencies = [...assignedByCurrency].filter(([, amount]) => !amount.eq(0));
    const activityRates = await loadRateTable(em, [...assignedCurrencies.map(([from]) => ({ from, to: currency })), { from: currency, to: viewerCurrency }], { from: asOf, to: asOf }, rateScope(input.tenantKey));

    // An account no rate converts cannot be assigned in this currency, so it is left out.
    const converted = accounts.map((account) => accountBalanceIn(account, currency, accountRates, asOf));
    const balances = converted.filter((value): value is Money => value !== null);
    const unconvertedAccounts = converted.length - balances.length;
    const nothingToAssign = { available: 0, currency, exchangeRateMissing: true, isComplete: false, unconvertedAccounts };
    if (activityRates.rateOn(currency, viewerCurrency, asOf) == null) return nothingToAssign;
    const assigned: Money[] = [];
    for (const [code, amount] of assignedCurrencies) {
      const rate = activityRates.rateOn(code, currency, asOf);
      if (rate == null) return nothingToAssign;
      assigned.push(Money.convert(Money.of(amount, code), { rate, to: currency }));
    }

    // Rounded here, once, for the answer and the check on an assignment. A rate is itself a rounded
    // quotient, so 1,120 USD at 1 / 1.12 is 999.999999999999936 EUR, and cutting that to cents would
    // lose one of them.
    const available = Money.toNumber(Money.subtract(Money.sum(balances, currency), Money.sum(assigned, currency)));
    const exchangeRateMissing = accounts.some((account, index) => converted[index] === null && account.balance != null);
    return { available: Math.max(available, 0), currency, exchangeRateMissing, isComplete: unconvertedAccounts === 0, unconvertedAccounts };
  }

  private normalizeAmount(amount: number): number {
    return Number(new Big(amount).round(4).toFixed(4));
  }

  private normalizeAndValidateAmount(amount: number): number {
    if (new Big(amount).lte(0)) throw new BadRequestError('Amount must be greater than zero');
    const normalized = this.normalizeAmount(amount);
    if (new Big(normalized).lte(0)) throw new BadRequestError('Amount must be greater than zero');
    return normalized;
  }

  private async resolveLoan(loanKey: null | number | undefined, input: TenantContext, em: EntityManager = this.em): Promise<Loan | undefined> {
    if (loanKey == null) return undefined;
    const facility = await em.findOne(Loan, {
      deletedAt: undefined,
      loanKey,
      ownerAppuserKey: getRef(em, Appuser, input.appuserKey),
      tenantKey: getRef(em, Tenant, input.tenantKey),
    });
    if (!facility) throw new NotFoundError('Loan facility not found');
    return facility;
  }

  private serializeGoal(goal: Goal) {
    interface SerializedGoalShape {
      accountLinks?: { getItems?: () => GoalAccountLink[] };
      currencyKey?: { code?: string };
    }
    const serializedGoal: SerializedGoalShape = goal;
    const accountLinks = serializedGoal.accountLinks?.getItems?.().filter((link) => !link.deletedAt) ?? [];
    return {
      accountLinks: accountLinks.map((link) => ({ accountKey: { accountKey: link.accountKey.accountKey, accountName: accountNameOrNull(link.accountKey.accountName) }, goalAccountLinkKey: link.goalAccountLinkKey })),
      annualInterestRateBps: goal.annualInterestRateBps ?? null,
      currencyCode: serializedGoal.currencyKey?.code,
      currentBalance: goal.currentBalance ?? null,
      description: goal.description ?? null,
      extraPayment: goal.extraPayment ?? null,
      goalKey: goal.goalKey,
      loanKey: goal.loanKey ? goal.loanKey.loanKey : null,
      minimumPayment: goal.minimumPayment ?? null,
      monthlyContributionTarget: goal.monthlyContributionTarget,
      name: goal.name,
      priority: goal.priority,
      status: goal.status,
      targetAmount: goal.targetAmount,
      targetDate: goal.targetDate ?? null,
      type: goal.type,
    };
  }

  private sumActivities(activities: GoalActivity[], types: GoalActivityType[]): number {
    return sumMoney(activities.filter((activity) => types.includes(activity.type)).map((activity) => activity.amount));
  }

  private sumNetSpentActivities(activities: GoalActivity[]): number {
    const spentAmount = this.sumActivities(activities, [GoalActivityType.SPENT_FROM_GOAL]);
    const reversedAmount = this.sumActivities(activities, [GoalActivityType.TRANSACTION_FUNDING_REVERSED]);
    return Math.max(subtractMoney(spentAmount, reversedAmount), 0);
  }
}

/** A goal's funding of a transaction, by its keys, amount and dates. */
export interface GoalFundingDto {
  amount: number;
  createdAt: Date;
  currencyCode: string;
  goalKey: number;
  goalTransactionFundingKey: number;
  reversedAt: Date | null;
  transactionKey: number;
}

/** An account linked to a goal, as the goal's `accountLinks` list it, with the goal's key. */
export interface GoalAccountLinkDto {
  accountKey: { accountKey: number; accountName: null | string };
  goalAccountLinkKey: number;
  goalKey: number;
}

/** One entry of a goal's activity, its references by key. */
export interface GoalActivityEntryDto {
  amount: null | number;
  appuserKey: number;
  categoryKey: null | number;
  createdAt: Date;
  createdByAppuserKey: null | number;
  currencyCode: null | string;
  destinationKey: null | number;
  destinationType: null | string;
  goalActivityKey: number;
  goalKey: number;
  goalTransactionFundingKey: null | number;
  note: null | string;
  occurredAt: Date;
  sourceKey: null | number;
  sourceType: null | string;
  transactionExpired: boolean;
  transactionKey: null | number;
  type: GoalActivityType;
}

/** Populate the funding's `currencyKey` first. */
export function toGoalFundingDto(funding: GoalTransactionFunding): GoalFundingDto {
  return {
    amount: funding.amount,
    createdAt: funding.createdAt,
    currencyCode: funding.currencyKey.code,
    goalKey: funding.goalKey.goalKey,
    goalTransactionFundingKey: funding.goalTransactionFundingKey,
    reversedAt: funding.reversedAt ?? null,
    transactionKey: funding.transactionKey.transactionKey,
  };
}

/** Load the link's account first. */
export function toGoalAccountLinkDto(link: GoalAccountLink): GoalAccountLinkDto {
  return {
    accountKey: { accountKey: link.accountKey.accountKey, accountName: accountNameOrNull(link.accountKey.accountName) },
    goalAccountLinkKey: link.goalAccountLinkKey,
    goalKey: link.goalKey.goalKey,
  };
}

/** Populate the activity's `currencyKey` first. */
export function toGoalActivityEntryDto(activity: GoalActivity, { goalTransactionFundingKey, transactionExpired }: Pick<GoalActivityEntryDto, 'goalTransactionFundingKey' | 'transactionExpired'>): GoalActivityEntryDto {
  return {
    amount: activity.amount ?? null,
    appuserKey: activity.appuserKey.appuserKey,
    categoryKey: activity.categoryKey?.categoryKey ?? null,
    createdAt: activity.createdAt,
    createdByAppuserKey: activity.createdByAppuserKey?.appuserKey ?? null,
    currencyCode: activity.currencyKey?.code ?? null,
    destinationKey: activity.destinationKey ?? null,
    destinationType: activity.destinationType ?? null,
    goalActivityKey: activity.goalActivityKey,
    goalKey: activity.goalKey.goalKey,
    goalTransactionFundingKey,
    note: activity.note ?? null,
    occurredAt: activity.occurredAt,
    sourceKey: activity.sourceKey ?? null,
    sourceType: activity.sourceType ?? null,
    transactionExpired,
    transactionKey: activity.transactionKey?.transactionKey ?? null,
    type: activity.type,
  };
}
