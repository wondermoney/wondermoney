import { describe, expect, it } from 'vitest';

import { amountPerOccurrence, currencyDecimals } from '../lib/budget-recurrence';

describe('amountPerOccurrence', () => {
  it.each([
    ['monthly', 12, 105],
    ['14 times a year', 14, 90],
    ['quarterly', 4, 315],
    ['twice a year', 2, 630],
    ['yearly', 1, 1260],
  ])('plans 105 a month as the same yearly total %s', (_label, occurrences, expected) => {
    expect(amountPerOccurrence(105, occurrences, 'EUR')).toBe(expected);
  });

  it('rounds to the decimals the currency has', () => {
    expect(amountPerOccurrence(100, 14, 'EUR')).toBe(85.71);
    expect(amountPerOccurrence(100, 14, 'JPY')).toBe(86);
    expect(amountPerOccurrence(100, 14, 'KWD')).toBe(85.714);
  });

  it('counts two decimals for a code it cannot read', () => {
    expect(amountPerOccurrence(100, 14, '')).toBe(85.71);
  });
});

describe('currencyDecimals', () => {
  it.each([
    ['EUR', 2],
    ['JPY', 0],
    ['KWD', 3],
    ['', 2],
    ['NOTACODE', 2],
  ])('reads %s as %i', (currency, expected) => {
    expect(currencyDecimals(currency)).toBe(expected);
    // The second read is remembered.
    expect(currencyDecimals(currency)).toBe(expected);
  });
});
