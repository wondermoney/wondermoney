import { addMoney, subtractMoney } from '@utils/money';

import { contributionByDeadline } from './goal-summary.service';

/** A savings goal as its planned contributions read it, in its own currency. */
export interface ContributingGoal {
  /** What it holds now. */
  balance: number;
  /** What it held when the first month began. */
  balanceAtStart: number;
  /** What was put in since the first month began less what was moved back out; spending is not in it. */
  contributed: number;
  currency: string;
  monthlyTarget: null | number;
  /** From the first month to its deadline's: 0 when it is due in the first, below 0 once it has passed. Null without a deadline. */
  monthsToDeadline: null | number;
  targetAmount: number;
}

/**
 * What a savings goal is planned to receive in each of `months` months, the running one first: its
 * monthly target or, without one, what its deadline requires, never more than it was missing when
 * the month began. Money assigned during the running month therefore never changes that month.
 *
 * Later months assume the running one receives what is planned for it, if it has not already, so a goal
 * gets nothing once it will have reached its target. It gets nothing after its deadline either; the
 * running month still asks for what an overdue goal is missing, as the goal's own page does.
 */
export function plannedContributions(goal: ContributingGoal, months: number): number[] {
  const missingWith = (balance: number) => Math.max(subtractMoney(goal.targetAmount, balance), 0);
  let missing = missingWith(goal.balanceAtStart);
  return Array.from({ length: months }, (_, index) => {
    const monthsRemaining = goal.monthsToDeadline === null ? null : goal.monthsToDeadline - index;
    const hasEnded = index > 0 && monthsRemaining !== null && monthsRemaining < 0;
    const asked = goal.monthlyTarget ?? (monthsRemaining === null ? 0 : contributionByDeadline(missing, monthsRemaining, goal.currency));
    const planned = hasEnded ? 0 : Math.min(asked, missing);
    missing = index === 0
      ? missingWith(addMoney(goal.balance, Math.max(subtractMoney(planned, goal.contributed), 0)))
      : subtractMoney(missing, planned);
    return planned;
  });
}
