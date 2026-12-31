import { describe, expect, it } from 'vitest';

import { type ContributingGoal, plannedContributions } from '../planned-contributions';

const goal = (overrides: Partial<ContributingGoal> = {}): ContributingGoal => ({ balance: 0, balanceAtStart: 0, contributed: 0, currency: 'EUR', monthlyTarget: null, monthsToDeadline: null, targetAmount: 1000, ...overrides });

/*
 * What a savings goal is planned to receive each month, the running one first: its monthly target or
 * what its deadline requires, never more than it was missing when the month began.
 */
describe('planned contributions', () => {
  it('are the monthly target until the goal is reached, and the rest of it in its last month', () => {
    expect(plannedContributions(goal({ monthlyTarget: 400 }), 5)).toEqual([400, 400, 200, 0, 0]);
  });

  it('are what the deadline requires without a monthly target, and nothing with neither', () => {
    expect(plannedContributions(goal({ monthsToDeadline: 3 }), 5)).toEqual([333.34, 333.33, 333.33, 0, 0]);
    expect(plannedContributions(goal(), 3)).toEqual([0, 0, 0]);
    expect(plannedContributions(goal({ currency: 'JPY', monthsToDeadline: 3 }), 4)).toEqual([334, 333, 333, 0]);
  });

  it('prefer the monthly target to the deadline, which ends them', () => {
    expect(plannedContributions(goal({ monthlyTarget: 100, monthsToDeadline: 2 }), 5)).toEqual([100, 100, 100, 0, 0]);
  });

  it('do not change in the running month when money is assigned or moved out, and later months go by what the goal will hold', () => {
    const started = { balanceAtStart: 200, monthlyTarget: 300 };
    expect(plannedContributions(goal({ ...started, balance: 200 }), 4)).toEqual([300, 300, 200, 0]);
    // Half of this month's, then more than all of it.
    expect(plannedContributions(goal({ ...started, balance: 350, contributed: 150 }), 4)).toEqual([300, 300, 200, 0]);
    expect(plannedContributions(goal({ ...started, balance: 900, contributed: 700 }), 4)).toEqual([300, 100, 0, 0]);
    expect(plannedContributions(goal({ ...started, balance: 1000, contributed: 800 }), 4)).toEqual([300, 0, 0, 0]);
  });

  it('are nothing for a goal that already held its target when the month began', () => {
    expect(plannedContributions(goal({ balance: 1200, balanceAtStart: 1200, monthlyTarget: 300 }), 2)).toEqual([0, 0]);
  });

  it('ask an overdue goal for what is missing in the running month only', () => {
    expect(plannedContributions(goal({ balance: 400, balanceAtStart: 400, monthsToDeadline: -2 }), 3)).toEqual([600, 0, 0]);
    expect(plannedContributions(goal({ monthlyTarget: 50, monthsToDeadline: -1 }), 3)).toEqual([50, 0, 0]);
  });
});
