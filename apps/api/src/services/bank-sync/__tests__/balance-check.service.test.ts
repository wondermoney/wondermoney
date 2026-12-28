import { describe, expect, it } from 'vitest';

import { settleGaps } from '../balance-check.service';

const gaps = (...amounts: number[]) => amounts.map((amount) => ({ amount }));

describe('settleGaps', () => {
  it.each([
    ['nothing moved', [-20], 0, [], false],
    ['a first difference', [], -12.5, [], true],
    ['the payment behind the only gap arrives', [-12.5], 12.5, [-12.5], false],
    ['the payment behind one of several arrives', [-12.5, -30], 30, [-30], false],
    ['two gaps of one amount: the older closes', [-10, -10], 10, [-10], false],
    ['the first of two payments behind one gap arrives', [-30], 10, [], true],
    ['the last of them arrives', [-30, 10], 20, [-30, 10], false],
    ['a cent of difference is another payment', [-12.5], 12.49, [], true],
    ['amounts binary fractions cannot hold', [-0.1, -0.2], 0.3, [-0.1, -0.2], false],
  ])('%s', (_case, open, movement, closed, opens) => {
    expect(settleGaps(gaps(...open), movement)).toEqual({ closed: gaps(...closed), opens });
  });

  it('closes the older of two gaps alike', () => {
    const open = gaps(-10, -10);
    expect(settleGaps(open, 10).closed[0]).toBe(open[0]);
  });
});
