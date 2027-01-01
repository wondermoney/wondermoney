import { describe, expect, it } from 'vitest';

import { heldInCategories } from '../budget-held';
import { computeRollover } from '../budget-rollover';

/** A category planning 50 in its month, after a month that left `carried` over. */
function category({ adjustment = 0, budgeted = 50, carried = 0, carriedComplete = true, complete = true, spent = 0 }: { adjustment?: number; budgeted?: number; carried?: number; carriedComplete?: boolean; complete?: boolean; spent?: number }) {
  const rollover = computeRollover([
    { adjustment: carried, budgeted: 0, month: 12, rolloverEnabled: true, spendingComplete: carriedComplete, spent: 0, year: 2026 },
    { adjustment, budgeted, month: 1, rolloverEnabled: true, spendingComplete: true, spent: 0, year: 2027 },
  ], { carryOverspend: true }).at(-1)!;
  return { rollover, spending: { complete, spent } };
}

describe('what budget categories hold', () => {
  it.each([
    ['all that was carried in while nothing is spent', { carried: 300 }, 300],
    ['the same after spending within the plan, which is used first', { carried: 300, spent: 50 }, 300],
    ['what is left once spending passes the plan', { carried: 300, spent: 100 }, 250],
    ['nothing once the category is spent', { carried: 300, spent: 350 }, 0],
    ['nothing when it is overspent', { carried: 300, spent: 400 }, 0],
    ['nothing of this month\'s plan', { spent: 0 }, 0],
    ['a starting balance', { adjustment: 400 }, 400],
    ['what an adjustment adds', { adjustment: 25.5, carried: 300 }, 325.5],
    ['less than was carried in, when an adjustment takes some out', { adjustment: -100, carried: 300 }, 200],
    ['nothing when an adjustment takes the plan out too', { adjustment: -340, carried: 300 }, 0],
    ['nothing after an overspent month', { carried: -80 }, 0],
    ['what is left without a plan', { budgeted: 0, carried: 0.3, spent: 0.1 }, 0.2],
  ])('is %s', (_label, input, amount) => {
    expect(heldInCategories([category(input)])).toEqual({ amount, isComplete: true });
  });

  it('adds categories up, and an overspent one takes nothing off the others', () => {
    expect(heldInCategories([category({ carried: 300 }), category({ carried: 100, spent: 500 }), category({ carried: -80 }), category({ adjustment: 0.1 }), category({ adjustment: 0.2 })]))
      .toEqual({ amount: 300.3, isComplete: true });
    expect(heldInCategories([])).toEqual({ amount: 0, isComplete: true });
  });

  it('is incomplete when this month or an earlier one has spending that could not be converted', () => {
    expect(heldInCategories([category({ carried: 300 }), category({ carried: 20, complete: false })])).toEqual({ amount: 320, isComplete: false });
    expect(heldInCategories([category({ carried: 300, carriedComplete: false })])).toEqual({ amount: 300, isComplete: false });
  });
});
