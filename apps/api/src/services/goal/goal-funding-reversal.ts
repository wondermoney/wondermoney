import { type EntityManager, LockMode } from '@mikro-orm/core';

import { Appuser } from '@entity/Appuser';
import { Goal, GoalStatus } from '@entity/Goal';
import { GoalActivity, GoalActivityType } from '@entity/GoalActivity';
import { GoalTransactionFunding } from '@entity/GoalTransactionFunding';
import { Tenant } from '@entity/Tenant';
import type { Transaction } from '@entity/Transaction';
import { getRef } from '@utils/em-helpers';
import { ConflictError } from '@utils/errors';

interface Actor {
  appuserKey: number;
  tenantKey: number;
}

/** An archived or completed goal keeps its figures until it is restored. */
export const isGoalMutable = (goal: Goal): boolean => goal.status !== GoalStatus.ARCHIVED && goal.status !== GoalStatus.COMPLETED;

/** Give a funding's money back to its goal, with the entry that says so. The caller holds the goal and flushes. */
export function reverseFunding(em: EntityManager, actor: Actor, funding: GoalTransactionFunding, now: Date): void {
  funding.reversedAt = now;
  const activity = new GoalActivity();
  activity.amount = funding.amount;
  activity.appuserKey = getRef(em, Appuser, actor.appuserKey);
  activity.createdByAppuserKey = getRef(em, Appuser, actor.appuserKey);
  activity.currencyKey = funding.currencyKey;
  activity.goalKey = funding.goalKey;
  activity.tenantKey = getRef(em, Tenant, actor.tenantKey);
  activity.transactionKey = funding.transactionKey;
  activity.type = GoalActivityType.TRANSACTION_FUNDING_REVERSED;
  em.persist([funding, activity]);
}

/**
 * Lock the goals that pay for these transactions, in key order, and return their keys. Called before
 * the transactions' accounts are locked (`transaction-lock.ts`).
 */
export async function lockGoalsPayingFor(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<ReadonlySet<number>> {
  const fundings = await liveFundings(em, tenantKey, transactionKeys);
  const goalKeys = [...new Set(fundings.map((funding) => funding.goalKey.goalKey))];
  if (goalKeys.length === 0) return new Set();
  await em.find(Goal, { goalKey: { $in: goalKeys }, tenantKey: { tenantKey } }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE, orderBy: { goalKey: 'asc' }, refresh: true });
  return new Set(goalKeys);
}

/**
 * Return what goals spent on transactions being deleted. `locked` is what {@link lockGoalsPayingFor}
 * returned. The caller holds the transactions too, so no goal can start paying for one now. One that
 * did in between is not locked, and locking it this late could deadlock: the deletion is refused.
 */
export async function returnMoneyToGoals(em: EntityManager, actor: Actor, transactions: readonly Transaction[], locked: ReadonlySet<number>, now: Date): Promise<void> {
  const fundings = await liveFundings(em, actor.tenantKey, transactions.map((row) => row.transactionKey));
  for (const funding of fundings) {
    if (!locked.has(funding.goalKey.goalKey)) throw new ConflictError('A goal started paying for this transaction meanwhile. Try again.');
    if (isGoalMutable(funding.goalKey)) reverseFunding(em, actor, funding, now);
  }
}

/** Household-wide: a member who may delete a payment returns its money to whichever goals paid. */
function liveFundings(em: EntityManager, tenantKey: number, transactionKeys: readonly number[]): Promise<GoalTransactionFunding[]> {
  return em.find(
    GoalTransactionFunding,
    { deletedAt: null, reversedAt: null, tenantKey: { tenantKey }, transactionKey: { transactionKey: { $in: [...transactionKeys] } } },
    { filters: false, orderBy: { goalTransactionFundingKey: 'asc' }, populate: ['goalKey'], refresh: true },
  );
}
