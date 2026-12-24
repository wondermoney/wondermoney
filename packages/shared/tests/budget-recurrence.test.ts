import { describe, expect, it } from 'vitest';

import { amountPerOccurrence, currencyDecimals, currencyFractionDigits, isOverPlan, unitPriceDigits, zeroIfUnshown } from '../lib/budget-recurrence';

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
    // ISO 4217, where the runtime's Intl says none.
    ['HUF', 2],
    ['COP', 2],
    ['IDR', 2],
    ['PKR', 2],
    ['IQD', 3],
    ['CLF', 4],
    ['UYW', 4],
    ['UYI', 0],
    ['toString', 2],
  ])('reads %s as %i', (currency, expected) => {
    expect(currencyDecimals(currency)).toBe(expected);
  });
});

describe('currencyFractionDigits', () => {
  it.each([
    ['its own decimals', 'KWD', {}, 3, 3],
    ['none for yen', 'JPY', {}, 0, 0],
    ['two for an unknown currency', null, {}, 2, 2],
    ['a whole figure', 'EUR', { maximumFractionDigits: 0 }, 0, 0],
    ['a unit price', 'JPY', { maximumFractionDigits: 2 }, 0, 2],
    ['a longer unit price', 'EUR', { maximumFractionDigits: 6 }, 2, 6],
    ['a floor above its own', 'JPY', { minimumFractionDigits: 2 }, 2, 2],
  ])('gives %s', (_label, currency, options, minimumFractionDigits, maximumFractionDigits) => {
    expect(currencyFractionDigits(currency, options)).toEqual({ maximumFractionDigits, minimumFractionDigits });
  });
});

describe('isOverPlan', () => {
  it('is not over for what floating point leaves of an exact plan', () => {
    const spent = 0.1 + 0.2;
    expect(spent > 0.3).toBe(true);
    expect(isOverPlan(spent, 0.3, 'EUR')).toBe(false);
  });

  it.each([
    ['EUR', 100.01, true],
    ['EUR', 100.004, false],
    ['EUR', 99.99, false],
    ['KWD', 100.001, true],
    ['KWD', 100.0004, false],
    ['JPY', 101, true],
    ['JPY', 100.33, false],
  ])('in %s, %f of 100 is over: %s', (currency, spent, over) => {
    expect(isOverPlan(spent, 100, currency)).toBe(over);
  });

  it('keeps an amount that shows and drops one that would show as a signed zero', () => {
    expect(zeroIfUnshown(-0.001, 'KWD')).toBe(-0.001);
    expect(zeroIfUnshown(-0.001, 'EUR')).toBe(0);
  });
});

describe('unitPriceDigits', () => {
  it.each([
    ['JPY', 3250.5, { maximumFractionDigits: 2 }],
    ['EUR', 3250.5, {}],
    ['KWD', 1.234, {}],
    [null, 3250.5, {}],
    ['JPY', 0.000012, { maximumFractionDigits: 8 }],
    ['EUR', -0.012, { maximumFractionDigits: 5 }],
    ['EUR', 0, {}],
    ['EUR', null, {}],
  ])('gives a %s price of %s the decimals it is quoted with', (currency, price, expected) => {
    expect(unitPriceDigits(price, currency)).toEqual(expected);
  });
});
