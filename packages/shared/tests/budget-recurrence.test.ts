import { describe, expect, it } from 'vitest';

import { annualBudgetIncome, amountPerOccurrence, amountToUse, currencyDecimals, currencyFractionDigits, incomePayment, isBelowSmallestAmount, isOverPlan, leftToPlan, monthlyIncomeAmount, roundDownToCurrency, roundUpToCurrency, shareInSmallestAmounts, smallestAmount, unitPriceDigits, zeroIfUnshown } from '../lib/budget-recurrence';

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

describe('roundDownToCurrency', () => {
  it.each([
    ['a converted balance', 3503.1648, 'EUR', 3503.16],
    ['never up to a cent that is not there', 3503.1668, 'EUR', 3503.16],
    ['all of an amount in cents', 8.29, 'EUR', 8.29],
    ['the last cent of a float subtraction', 1.2 - 1.1, 'EUR', 0.1],
    ['whole yen', 666.67, 'JPY', 666],
    ['three decimals', 1.2349, 'KWD', 1.234],
    ['four decimals', 1.2349, 'CLF', 1.2349],
    ['a large amount', 123_456_789.9999, 'EUR', 123_456_789.99],
    ['less than a cent', 0.0099, 'EUR', 0],
    ['two decimals for an unknown currency', 3503.1668, '', 3503.16],
  ])('keeps %s', (_label, amount, currency, expected) => {
    expect(roundDownToCurrency(amount, currency)).toBe(expected);
  });

  it('gives back every amount already in the smallest unit', () => {
    for (let cents = 0; cents < 20_000; cents += 1) expect(roundDownToCurrency(cents / 100, 'EUR')).toBe(cents / 100);
  });
});

describe('roundUpToCurrency', () => {
  it.each([
    ['a third of a yen amount', 1000 / 3, 'JPY', 334],
    ['a third of a euro amount', 1000 / 3, 'EUR', 333.34],
    ['a third of a dinar amount', 1000 / 3, 'KWD', 333.334],
    ['less than a cent', 0.0001, 'EUR', 0.01],
    ['an amount the next cent carries over', 9.991, 'EUR', 10],
    ['the last cent of a float subtraction', 1.2 - 1.1, 'EUR', 0.1],
    ['nothing', 0, 'JPY', 0],
  ])('takes %s to the next amount there is', (_label, amount, currency, expected) => {
    expect(roundUpToCurrency(amount, currency)).toBe(expected);
  });

  it('gives back every amount already in the smallest unit', () => {
    for (let cents = 0; cents < 20_000; cents += 1) expect(roundUpToCurrency(cents / 100, 'EUR')).toBe(cents / 100);
  });
});

describe('isBelowSmallestAmount', () => {
  it.each([
    ['JPY', 1, 0.99],
    ['EUR', 0.01, 0.0068],
    ['KWD', 0.001, 0.0009],
  ])('is something, but less than the smallest %s amount', (currency, smallest, less) => {
    expect(smallestAmount(currency)).toBe(smallest);
    expect(isBelowSmallestAmount(less, currency)).toBe(true);
    expect(isBelowSmallestAmount(smallest, currency)).toBe(false);
    expect(isBelowSmallestAmount(0, currency)).toBe(false);
  });
});

describe('amountToUse', () => {
  it.each([
    ['part of the limit', 5, 6.0068, 'EUR', 5],
    ['all of it when the limit is typed as it is shown', 6, 6.0068, 'EUR', 6.0068],
    ['all of a yen limit', 666, 666.67, 'JPY', 666.67],
    ['all of a limit in cents', 12.34, 12.34, 'EUR', 12.34],
    ['the exact limit, which can be less than a cent', 0.0068, 0.0068, 'EUR', 0.0068],
    ['nothing with more decimals than the currency', 12.3399, 12.34, 'EUR', null],
    ['nothing in hundredths of a yen', 12.5, 666.67, 'JPY', null],
    ['three decimals of a dinar', 1.234, 5, 'KWD', 1.234],
    ['an amount above the limit, for the caller to refuse', 7, 6.0068, 'EUR', 7],
  ])('uses %s', (_label, typed, limit, currency, expected) => {
    expect(amountToUse(typed, limit, currency)).toBe(expected);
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
    ['EUR', 1e-30, { maximumFractionDigits: 20 }],
    ['EUR', 0, {}],
    ['EUR', null, {}],
  ])('gives a %s price of %s the decimals it is quoted with', (currency, price, expected) => {
    expect(unitPriceDigits(price, currency)).toEqual(expected);
  });
});

describe('shareInSmallestAmounts', () => {
  const share = (total: number, weights: number[], decimals: number) =>
    shareInSmallestAmounts(BigInt(Math.round(total * 10_000)), weights.map(BigInt), decimals).map((part) => Number(part) / 10_000);

  it('gives one leftover smallest amount to the largest weight, the first of equals', () => {
    expect(share(10, [1, 1, 1], 2)).toEqual([3.34, 3.33, 3.33]);
    expect(share(10, [1, 2], 2)).toEqual([3.33, 6.67]);
    expect(share(90.01, [3333, 6667], 2)).toEqual([30, 60.01]);
  });

  it('keeps what is below a smallest amount on the largest weight', () => {
    expect(share(100.25, [1, 1], 0)).toEqual([50.25, 50]);
  });

  it('adds up exactly and never goes below zero', () => {
    for (const decimals of [0, 2, 3]) {
      const unit = 10 ** -decimals;
      for (const weights of [[1, 1, 1, 1, 1, 1, 1], [70, 6, 6, 6, 6, 6], [1, 2, 3, 4, 5, 6, 7, 8], [999, 1, 1, 1, 1, 1]]) {
        for (let units = weights.length; units <= 300; units++) {
          const parts = shareInSmallestAmounts(BigInt(Math.round(units * unit * 10_000)), weights.map(BigInt), decimals);
          expect(Number(parts.reduce((sum, part) => sum + part, BigInt(0)))).toBe(Math.round(units * unit * 10_000));
          expect(parts.every((part) => part >= BigInt(0))).toBe(true);
        }
      }
    }
  });
});

describe('a budget income, kept as its monthly equivalent', () => {
  it.each([
    [1200.01, null, 'EUR', 1200.01],
    [2200, 1, 'EUR', 183.33],
    [1000, 14, 'EUR', 1166.67],
    [2200, 1, 'JPY', 183.33],
    [2200, 1, 'KWD', 183.333],
    [1.005, 12, 'EUR', 1.01],
  ])('keeps %s paid %s times a year in %s as %s a month', (payment, times, currency, monthly) => {
    expect(monthlyIncomeAmount(payment, times, currency)).toBe(monthly);
  });

  it.each([
    [183.33, 1, 'EUR', 2200],
    [1166.67, 14, 'EUR', 1000],
    [1234.56, 12, 'EUR', 1234.56],
    [183.333, 1, 'KWD', 2200],
  ])('reads %s a month, paid %s times a year in %s, back as %s', (monthly, times, currency, payment) => {
    expect(incomePayment(monthly, times, currency)).toBe(payment);
  });

  it('keeps the same amount when an income is saved unchanged, whatever was typed', () => {
    for (const times of [1, 2, 4, 12, 14]) {
      for (let cents = 1; cents < 400_000; cents += 137) {
        const kept = monthlyIncomeAmount(cents / 100, times, 'EUR');
        expect(monthlyIncomeAmount(incomePayment(kept, times, 'EUR'), times, 'EUR')).toBe(kept);
      }
    }
  });
});

describe('annualBudgetIncome', () => {
  it('counts a one-time income once and a monthly equivalent twelve times', () => {
    expect(annualBudgetIncome([{ amount: 2000 }, { amount: 100, oneTimeMonth: null }, { amount: 1200.01, oneTimeMonth: 202612 }])).toBe(26400.01);
  });
});

describe('leftToPlan', () => {
  it('is what the plan leaves of the income, negative when it asks for more', () => {
    expect(leftToPlan([{ amount: 2000 }, { amount: 300 }], 1800, 'EUR')).toBe(500);
    expect(leftToPlan([{ amount: 2000 }], 2150, 'EUR')).toBe(-150);
    expect(leftToPlan([{ amount: 2000 }], 1800, 'EUR', 150)).toBe(50);
    expect(leftToPlan([{ amount: 2000 }], 1800, 'EUR', 250)).toBe(-50);
    expect(leftToPlan([], 0, 'EUR', 250)).toBeNull();
  });

  it('says nothing without an income', () => {
    expect(leftToPlan([], 500, 'EUR')).toBeNull();
    expect(leftToPlan([{ amount: 0 }], 500, 'EUR')).toBeNull();
  });

  it('does not call a plan over for what rounding the incomes left out', () => {
    // Three incomes of 100 a year are kept as 8.33 each; the plan spends the same 300 a year.
    expect(leftToPlan([{ amount: 8.33 }, { amount: 8.33 }, { amount: 8.33 }], 300 / 12, 'EUR')).toBe(0);
    expect(leftToPlan([{ amount: 25 }], 25.01, 'EUR')).toBeLessThan(0);
  });
});
