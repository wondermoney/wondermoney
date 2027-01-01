import { big, toNumber } from '@utils/money';

import type { RolloverMonthResult } from './budget-rollover';
import type { BudgetRowSpending } from './spending';

/** One category with rollover on, in one budget month. */
export interface HeldAmount {
  amount: number;
  /** False when some spending behind the amount, this month's or an earlier one's, could not be converted. */
  isComplete: boolean;
}

export interface HeldCategoryInput {
  rollover: Pick<RolloverMonthResult, 'adjustment' | 'available' | 'rolledOver' | 'rolledOverIncomplete'>;
  spending: BudgetRowSpending;
}

/**
 * The money a budget month's categories hold: what they kept from earlier months, adjustments
 * included, that is still unspent. The month's plan is used first, so for each category it is the
 * lower of (carried in + adjustment) and what is left. A category that is overspent, or that
 * carried in less than nothing, holds zero and takes nothing off the others.
 */
export function heldInCategories(categories: readonly HeldCategoryInput[]): HeldAmount {
  let total = big(0);
  for (const { rollover, spending } of categories) {
    const kept = big(rollover.rolledOver).plus(rollover.adjustment);
    const left = big(rollover.available).minus(spending.spent);
    const held = kept.lt(left) ? kept : left;
    if (held.gt(0)) total = total.plus(held);
  }
  return {
    amount: toNumber(total),
    isComplete: categories.every(({ rollover, spending }) => !rollover.rolledOverIncomplete && spending.complete),
  };
}
