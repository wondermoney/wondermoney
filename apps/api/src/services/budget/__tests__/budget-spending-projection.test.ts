import { describe, expect, it } from 'vitest';

import type { ClassifiedThreshold } from '../aggregation-classifier';
import { buildBudgetPressure } from '../budget-spending-projection';

describe('buildBudgetPressure', () => {
  const near: ClassifiedThreshold = { claimThresholds: [80], state: 'near', threshold: 80 };
  const over: ClassifiedThreshold = { claimThresholds: [80, 100], state: 'over', threshold: 100 };
  const atLimit: ClassifiedThreshold = { claimThresholds: [80, 100], state: 'at_limit', threshold: 100 };

  it('returns null for an empty threshold set', () => {
    expect(buildBudgetPressure([])).toBeNull();
  });

  it('returns over when any allocation is over budget', () => {
    expect(buildBudgetPressure([null, over, null])).toBe('over');
  });

  it('treats at_limit as over', () => {
    expect(buildBudgetPressure([near, atLimit])).toBe('over');
  });

  it('returns near when near is present and nothing is over', () => {
    expect(buildBudgetPressure([null, near, null])).toBe('near');
  });

  it('lets over take priority over near', () => {
    expect(buildBudgetPressure([near, over, atLimit])).toBe('over');
  });

  it('returns within_plan when every allocation is below the near threshold', () => {
    expect(buildBudgetPressure([null, null])).toBe('within_plan');
  });
});
