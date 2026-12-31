import { describe, expect, it } from 'vitest';

import { budgetMoveOptions, budgetMoveRequest, previewBudgetMove } from '../lib/budget-recurrence';

const source = { adjustment: 0, categoryKey: 3, name: 'Dining', planned: 50, rolledOver: 0, spent: 13.41 };
const target = { adjustment: 0, categoryKey: 4, name: 'Food', planned: 100, rolledOver: 5, spent: 125.17 };
const choices = (from = source, to = target, currency = 'EUR') => budgetMoveOptions([from, to], to.categoryKey, currency);

describe('cover a category overrun', () => {
  it('starts with the shortfall or the source limit and shows the plans and money left after a move', () => {
    const [option] = choices();
    expect(option).toMatchObject({ amount: 20.17, limit: 36.59 });
    expect(previewBudgetMove(option!, 20.17)).toEqual({ sourceLeft: 16.42, sourcePlan: 29.83, targetLeft: 0, targetPlan: 120.17 });
    expect(choices({ ...source, spent: 46 })[0]?.amount).toBe(4);
  });

  it('excludes the target, a source with no plan, a source below a cent, and a target not over plan', () => {
    expect(choices({ ...source, planned: 0, rolledOver: 100 })).toEqual([]);
    expect(choices({ ...source, spent: 49.9999 })).toEqual([]);
    expect(choices(source, { ...target, spent: 101 })).toEqual([]);
    expect(choices({ ...source, rolledOver: 100 })[0]?.limit).toBe(50);
  });

  it('counts an adjustment in what is left and names it in the request, without moving it', () => {
    const [option] = choices({ ...source, adjustment: -20 }, { ...target, adjustment: 10 });
    expect(option).toMatchObject({ amount: 10.17, limit: 16.59 });
    expect(previewBudgetMove(option!, 10.17)).toMatchObject({ sourcePlan: 39.83, targetLeft: 0, targetPlan: 110.17 });
    expect(budgetMoveRequest(option!, 10.17, 1)).toMatchObject({ source: { adjustment: -20 }, target: { adjustment: 10 } });
    // An adjustment that adds cannot be moved: only the plan can.
    expect(choices({ ...source, adjustment: 400 })[0]?.limit).toBe(50);
  });

  it('rounds available funds down to whole yen and will not preview invalid amounts', () => {
    const [option] = choices(source, target, 'JPY');
    expect(option).toMatchObject({ limit: 36, amount: 21 });
    // Half a yen over shows as one, so it can be covered; the API measures it the same way.
    expect(choices(source, { ...target, rolledOver: 0, spent: 100.5 }, 'JPY')[0]?.amount).toBe(1);
    expect(choices(source, { ...target, rolledOver: 0, spent: 100.49 }, 'JPY')).toEqual([]);
    for (const amount of [0, -1, 0.1, 37, NaN]) expect(previewBudgetMove(option!, amount)).toBeNull();
  });
});
