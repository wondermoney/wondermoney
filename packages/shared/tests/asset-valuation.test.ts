import { describe, expect, it } from 'vitest';

import { valuationChanges } from '../lib/asset-valuation';

const changes = (values: number[], currency = 'EUR') => valuationChanges(values.map((value) => ({ value })), currency);

describe('valuationChanges', () => {
  it('compares each valuation, newest first, with the one before it, and the first with none', () => {
    expect(changes([250_000, 200_000, 210_000])).toEqual([50_000, -10_000, null]);
    expect(changes([200_000])).toEqual([null]);
    expect(changes([])).toEqual([]);
  });

  it('leaves no drift from subtracting floats', () => {
    expect(changes([0.3, 0.1])).toEqual([0.2, null]);
    expect(changes([1_234.56, 1_234.5])).toEqual([0.06, null]);
  });

  it("rounds to the currency's own decimals, half away from zero either way", () => {
    expect(changes([2.005, 1])).toEqual([1.01, null]);
    expect(changes([1, 2.005])).toEqual([-1.01, null]);
    expect(changes([1_500.6, 1_000], 'JPY')).toEqual([501, null]);
    expect(changes([1.2345, 1], 'KWD')).toEqual([0.235, null]);
  });

  it('says nothing of a valuation that did not change, or by less than can be shown', () => {
    expect(changes([100, 100])).toEqual([null, null]);
    expect(changes([100.004, 100])).toEqual([null, null]);
    expect(changes([100.4, 100], 'JPY')).toEqual([null, null]);
  });

  it('counts a value of zero as a valuation', () => {
    expect(changes([0, 500])).toEqual([-500, null]);
    expect(changes([500, 0])).toEqual([500, null]);
  });
});
