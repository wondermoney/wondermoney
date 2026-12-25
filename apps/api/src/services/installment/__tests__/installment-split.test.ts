import { describe, expect, it } from 'vitest';

import { canSplitInstallments, drawableDecimals, isInstallmentCharge, splitInstallmentAmounts } from '../installment-split';

const centsOf = (amounts: number[]) => amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0);

describe('splitting a purchase into installments', () => {
  it.each([
    { count: 3, expected: [33.33, 33.33, 33.34], total: 100 },
    { count: 12, expected: [...Array<number>(11).fill(83.33), 83.37], total: 1000 },
    { count: 2, expected: [0.5, 0.51], total: 1.01 },
    { count: 4, expected: [25, 25, 25, 25], total: 100 },
    { count: 3, expected: [0.33, 0.33, 0.34], total: 1 },
    { count: 7, expected: [...Array<number>(6).fill(142.85), 142.9], total: 1000 },
  ])('splits $total into $count with the rounding on the last one', ({ count, expected, total }) => {
    const amounts = splitInstallmentAmounts(total, count);

    expect(amounts).toEqual(expected);
    expect(centsOf(amounts)).toBe(Math.round(total * 100));
  });

  it('sums exactly to the total for every count up to 120', () => {
    for (const total of [9.99, 1234.56, 99_999.99, 7]) {
      for (let count = 1; count <= 120; count += 1) {
        const amounts = splitInstallmentAmounts(total, count);
        expect(amounts).toHaveLength(count);
        expect(centsOf(amounts)).toBe(Math.round(total * 100));
        // Every installment but the last is the same amount.
        expect(new Set(amounts.slice(0, -1)).size).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each([
    { count: 3, currency: 'JPY', decimals: 0, expected: [3333, 3333, 3334], total: 10_000 },
    { count: 12, currency: 'JPY', decimals: 0, expected: [...Array<number>(11).fill(8), 12], total: 100 },
    { count: 3, currency: 'EUR', decimals: 2, expected: [33.33, 33.33, 33.34], total: 100 },
    { count: 3, currency: 'KWD', decimals: 3, expected: [33.333, 33.333, 33.334], total: 100 },
    { count: 2, currency: 'KWD', decimals: 3, expected: [0.617, 0.618], total: 1.235 },
  ])('splits $total $currency into $count in its smallest amounts', ({ count, decimals, expected, total }) => {
    expect(splitInstallmentAmounts(total, count, decimals)).toEqual(expected);
  });

  it('keeps the last installment exact when the total holds part of a smallest amount', () => {
    // A yen plan made when every currency was split in hundredths.
    expect(splitInstallmentAmounts(100.51, 3, 0)).toEqual([33, 33, 34.51]);
  });

  it('needs a smallest amount for every installment', () => {
    expect(canSplitInstallments(5, 6, 0)).toBe(false);
    expect(canSplitInstallments(6, 6, 0)).toBe(true);
    expect(canSplitInstallments(0.006, 6, 3)).toBe(true);
    expect(() => splitInstallmentAmounts(5, 6, 0)).toThrow(RangeError);
  });

  it('draws a stored yen plan too small for whole yen in hundredths', () => {
    expect(drawableDecimals(5, 12, 0)).toBe(2);
    expect(drawableDecimals(12, 12, 0)).toBe(0);
    expect(drawableDecimals(0.012, 12, 3)).toBe(3);
    expect(drawableDecimals(100, 12, 2)).toBe(2);
  });

  it('answers whether a charge fits a plan its currency cannot split, rather than throwing', () => {
    // 11.6 rounds to 12 yen, a yen each, but only hundredths split it.
    const old = { count: 12, decimals: 0, number: 2, scheduled: 0.96, total: 11.6 };
    expect(isInstallmentCharge({ ...old, charge: 5 })).toBe(false);
    expect(isInstallmentCharge({ ...old, charge: 1 })).toBe(true);
    expect(isInstallmentCharge({ ...old, charge: 5, scheduled: 0, total: 0.05 })).toBe(false);
    expect(isInstallmentCharge({ ...old, charge: 5, scheduled: 0, total: 0.116 })).toBe(false);
  });

  it('rejects a count it cannot split into', () => {
    expect(() => splitInstallmentAmounts(100, 0)).toThrow(RangeError);
    expect(() => splitInstallmentAmounts(100, 1.5)).toThrow(RangeError);
    expect(() => splitInstallmentAmounts(0.02, 3)).toThrow(RangeError);
  });
});
