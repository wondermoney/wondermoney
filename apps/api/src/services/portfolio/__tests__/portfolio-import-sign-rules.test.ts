import { describe, expect, it } from 'vitest';

import { contradictsDerivedDirection, withoutUnsupportedSignRules } from '../portfolio-import-sign-rules';

describe('a suggested sign rule against the file', () => {
  const columnMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', totalAmount: 'Total', transactionDate: 'Date' };
  /** Rows of a quantity and a total, and the label of the row where the file has one. */
  const file = (...rows: [quantity: number | string, total: number | string, type?: string][]) => rows.map(([Quantity, Total, Type = '']) => ({ Currency: 'EUR', Date: '2026-02-10', Quantity, Symbol: 'WRLD', Total, Type }));
  const kept = (rows: ReturnType<typeof file>, mapping: Partial<Parameters<typeof withoutUnsupportedSignRules>[1]> = {}) => {
    const rules = { negativeAmountMeansBuy: true, quantitySignIndicatesDirection: true };
    const left = withoutUnsupportedSignRules(rows, { columnMapping, transformations: rules, ...mapping });
    return [...(left.quantitySignIndicatesDirection ? ['quantity'] : []), ...(left.negativeAmountMeansBuy ? ['total'] : [])];
  };

  it.each([
    ['only the total has both signs', file(['10', '-1000'], ['4', '480']), ['total']],
    ['only the quantity has both signs', file(['10', '1000'], ['-4', '480']), ['quantity']],
    ['only the quantity has both signs, beside totals that are all negative', file(['10', '-1000'], ['-4', '-480']), ['quantity']],
    ['both have both signs', file(['10', '-1000'], ['-4', '480']), ['quantity', 'total']],
    ['only buys, on which both signs agree', file(['10', '-1000'], ['4', '-480']), ['quantity', 'total']],
    ['one sale, on which both signs agree', file(['-4', '480']), ['quantity', 'total']],
    ['one trade without a minus anywhere', file(['4', '480']), []],
    ['trades without a minus anywhere', file(['10', '1000'], ['4', '480']), []],
    ['a minus in every cell, which the two rules read as opposite directions', file(['-4', '-480']), []],
    ['empty and zero totals, which have no sign', file(['10', ''], ['4', '0.00'], ['3', '-0']), []],
    ['empty and zero totals beside quantities with both signs', file(['10', ''], ['-4', '0.00']), ['quantity']],
    ['trailing minus signs', file(['10', '1000.00-'], ['4', '480.00']), ['total']],
    ['brackets', file(['10', '(1,000.00)'], ['4', '480.00']), ['total']],
    ['a currency before the number', file(['10', 'EUR -1000'], ['4', 'EUR 480']), ['total']],
    ['number cells of a spreadsheet', file([10, -1000], [4, 480]), ['total']],
    ['rows without shares, such as a deposit', file(['10', '-1000'], ['', '5000'], ['0', '5']), ['quantity', 'total']],
    ['no trade at all', file(['', '5000']), ['quantity', 'total']],
  ])('%s', (_, rows, rules) => {
    expect(kept(rows)).toEqual(rules);
  });

  it('reads only the trades of a file that labels some rows', () => {
    const typed = { columnMapping: { ...columnMapping, transactionType: 'Type' } };

    // The dividend and the deposit are no evidence of a signed total.
    expect(kept(file(['10', '-1000'], ['10', '12', 'Dividend'], ['1', '500', 'Cash top-up']), typed)).toEqual(['quantity', 'total']);
    // A labelled sale is: the unlabelled row cannot be read by its quantity.
    expect(kept(file(['4', '480'], ['10', '-1000', 'Buy'], ['2', '240', 'Sell']), typed)).toEqual(['total']);
  });

  it('leaves the rules alone when they decide nothing', () => {
    const rows = file(['10', '-1000', 'Buy'], ['4', '480', 'Sell']);

    expect(kept(rows, { columnMapping: { ...columnMapping, transactionType: 'Type' } })).toEqual(['quantity', 'total']);
    expect(kept(rows, { derivedValues: { transactionType: 'quantitySign' } })).toEqual(['quantity', 'total']);
    expect(kept(rows, { fixedValues: { transactionType: 'BUY' } })).toEqual(['quantity', 'total']);
  });

  it('does not take a total the file does not map, or a positive quantity alone, for a direction', () => {
    const unmapped = { columnMapping: { ...columnMapping, totalAmount: undefined } };

    expect(kept(file(['10', '-1000'], ['4', '480']), unmapped)).toEqual([]);
    expect(kept(file(['10', ''], ['-4', '']), unmapped)).toEqual(['quantity']);
  });

  it.each([
    ['one sale', file(['4', '480']), []],
    ['one purchase', file(['10', '-1000']), []],
    ['both columns with both signs', file(['10', '-1000'], ['-4', '480']), []],
    ['positive quantities beside totals with both signs', file(['10', '-1000'], ['4', '480']), ['quantitySign']],
    ['positive totals beside quantities with both signs', file(['10', '1000'], ['-4', '480']), ['totalAmountSign']],
    ['empty totals beside quantities with both signs', file(['10', ''], ['-4', '']), ['totalAmountSign']],
  ] as const)('contradicts a sign the person chose only when the other column tells the trades apart: %s', (_, rows, contradicted) => {
    const signs = (['quantitySign', 'totalAmountSign'] as const).filter((transactionType) => contradictsDerivedDirection(rows, { columnMapping, derivedValues: { transactionType }, transformations: {} }));
    expect(signs).toEqual(contradicted);
  });

  it('contradicts no sign that decides nothing', () => {
    const rows = file(['10', '-1000', 'Buy'], ['4', '480', 'Sell']);
    const bySign = { columnMapping, derivedValues: { transactionType: 'quantitySign' as const }, transformations: {} };

    expect(contradictsDerivedDirection(rows, { ...bySign, columnMapping: { ...columnMapping, transactionType: 'Type' } })).toBe(false);
    expect(contradictsDerivedDirection(rows, { ...bySign, fixedValues: { transactionType: 'BUY' } })).toBe(false);
  });

  it('keeps the other formatting rules', () => {
    expect(withoutUnsupportedSignRules(file(['4', '480']), { columnMapping, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: ',', quantitySignIndicatesDirection: true } })).toEqual({ dateFormat: 'yyyy-MM-dd', decimalSeparator: ',' });
  });
});
