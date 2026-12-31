import Big from 'big.js';

import { type GoalActivity, GoalActivityType } from '@entity/GoalActivity';

/** Money leaving a goal for a payment, and coming back when the payment is unlinked. */
export const SPENDING_TYPES = [GoalActivityType.SPENT_FROM_GOAL, GoalActivityType.TRANSACTION_FUNDING_REVERSED];

const MONEY_IN = [GoalActivityType.ASSIGNED, GoalActivityType.MANUAL_ADJUSTMENT, GoalActivityType.MOVED_IN, GoalActivityType.TRANSACTION_FUNDING_REVERSED];
const MONEY_OUT = [GoalActivityType.MOVED_OUT, GoalActivityType.SPENT_FROM_GOAL];

/** What an entry adds to its goal's balance: below zero for money that leaves it, zero for one that moves none. */
export function goalActivityDelta(activity: GoalActivity): Big {
  const amount = new Big(activity.amount ?? 0);
  if (MONEY_IN.includes(activity.type)) return amount;
  if (MONEY_OUT.includes(activity.type)) return amount.times(-1);
  return new Big(0);
}

/** What a goal holds after `activities`. */
export function goalBalance(activities: readonly GoalActivity[]): Big {
  return activities.reduce((sum, activity) => sum.plus(goalActivityDelta(activity)), new Big(0));
}
