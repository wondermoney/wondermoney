import { describe, expect, it } from 'vitest';

import { buildInstallmentSuggestions, type SuggestionTransaction } from '../installment-suggestions';

const utc = (day: string) => new Date(`${day}T12:00:00.000Z`);
let key = 0;
const row = (description: string, amount: number, day: string, accountKey = 1): SuggestionTransaction => ({ accountKey, amount, description, transactionDate: utc(day), transactionKey: ++key });

describe('installment plan suggestions', () => {
  it('groups the posted installments of one purchase and proposes its plan', () => {
    const suggestions = buildInstallmentSuggestions([
      row('LOJAS X PARC 01/03', -33.33, '2026-01-12'),
      row('LOJAS X PARC 02/03', -33.33, '2026-02-12'),
      row('SUPERMERCADO', -50, '2026-02-13'),
    ]);

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      accountKey: 1,
      description: 'LOJAS X',
      installmentAmount: 33.33,
      installmentCount: 3,
      purchaseDate: '2026-01-12',
      totalAmount: 99.99,
    });
    expect(suggestions[0]?.transactions.map((transaction) => transaction.installmentNumber)).toEqual([1, 2]);
  });

  it('takes the last installment’s own amount into the total', () => {
    const [suggestion] = buildInstallmentSuggestions([row('Loja PARC 2/3', -33.33, '2026-02-01'), row('Loja PARC 3/3', -33.34, '2026-03-01')]);

    expect(suggestion).toMatchObject({ installmentAmount: 33.33, purchaseDate: '2026-01-01', totalAmount: 100 });
  });

  it('reads a bank that dates every installment on the purchase day', () => {
    const [suggestion] = buildInstallmentSuggestions([row('NUBANK LOJA 3/10', -20, '2026-01-05'), row('NUBANK LOJA 4/10', -20, '2026-01-05')]);

    expect(suggestion).toMatchObject({ installmentCount: 10, purchaseDate: '2026-01-05', totalAmount: 200 });
  });

  it('keeps two identical purchases apart', () => {
    const suggestions = buildInstallmentSuggestions([
      row('SHOP PARC 1/2', -10, '2026-01-10'),
      row('SHOP PARC 1/2', -10, '2026-01-20'),
      row('SHOP PARC 2/2', -10, '2026-02-10'),
    ]);

    expect(suggestions).toHaveLength(2);
    expect(suggestions.map((suggestion) => suggestion.transactions.length).sort()).toEqual([1, 2]);
  });

  it('keeps purchases on different accounts and of different amounts apart', () => {
    const suggestions = buildInstallmentSuggestions([
      row('SHOP PARC 1/4', -10, '2026-01-10', 1),
      row('SHOP PARC 2/4', -10, '2026-02-10', 2),
      row('SHOP PARC 3/4', -55, '2026-03-10', 1),
    ]);

    expect(suggestions).toHaveLength(3);
  });

  it('wants two matching rows before trusting a bare n/N, which may be a date', () => {
    expect(buildInstallmentSuggestions([row('TRF 03/12', -50, '2026-12-03')])).toEqual([]);
    expect(buildInstallmentSuggestions([row('TRF 03/12', -50, '2026-12-03'), row('TRF 05/12', -80, '2026-12-05')])).toEqual([]);
    expect(buildInstallmentSuggestions([row('APPLE 1/12', -83.33, '2026-01-03'), row('APPLE 2/12', -83.33, '2026-02-03')])).toHaveLength(1);
  });

  it('ignores refunds and rows without a marker', () => {
    expect(buildInstallmentSuggestions([row('LOJA PARC 1/3', 33.33, '2026-01-10'), row('LOJA', -10, '2026-01-10')])).toEqual([]);
  });

  describe('two purchases at one shop', () => {
    const posted = (currency: string, rows: [string, number, string][]) =>
      buildInstallmentSuggestions(rows.map(([number, amount, day]) => ({ ...row(`SHOP PARC ${number}`, -amount, day), currency })))
        .map((suggestion) => suggestion.transactions.map((transaction) => transaction.amount)).sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));

    it.each([
      { currency: 'JPY', high: 1008, low: 1000 },
      { currency: 'EUR', high: 10.08, low: 10 },
      { currency: 'KWD', high: 10.008, low: 10 },
    ])('keeps $currency amounts that agree together, whatever was posted first', ({ currency, high, low }) => {
      expect(posted(currency, [['1/12', low, '2026-01-10'], ['2/12', high, '2026-02-01'], ['2/12', low, '2026-02-10'], ['3/12', high, '2026-03-01']]))
        .toEqual([[low, low], [high, high]]);
    });

    it.each([
      { currency: 'JPY', expected: 5000, high: 417, low: 416 },
      { currency: 'EUR', expected: 50.03, high: 4.17, low: 4.16 },
      { currency: 'KWD', expected: 5.003, high: 0.417, low: 0.416 },
    ])('suggests a distributed remainder in $currency', ({ currency, expected, high, low }) => {
      const rows = Array.from({ length: 12 }, (_, index) => ({
        ...row(`SHOP PARC ${index + 1}/12`, index < 8 ? -high : -low, '2026-01-10'),
        currency,
      }));
      expect(buildInstallmentSuggestions(rows)).toMatchObject([{ installmentAmount: high, totalAmount: expected }]);
    });

    it('fills only the missing yen installments with the most common amount', () => {
      const rows = [417, 417, 417, 416].map((amount, index) => ({
        ...row(`SHOP PARC ${index + 1}/12`, -amount, '2026-01-10'),
        currency: 'JPY',
      }));
      expect(buildInstallmentSuggestions(rows)).toMatchObject([{ installmentAmount: 417, totalAmount: 5003 }]);
    });

    it('does not take yen amounts apart by more than a rounding as one purchase', () => {
      expect(posted('JPY', [['2/12', 1000, '2026-02-10'], ['3/12', 1008, '2026-03-10']])).toEqual([[1000], [1008]]);
      expect(posted('JPY', [['1/12', 1008, '2026-01-10'], ['2/12', 1000, '2026-02-10'], ['12/12', 1008, '2026-03-10']])).toHaveLength(2);
      expect(posted('JPY', [['119/120', 9, '2026-02-10'], ['120/120', 129, '2026-03-10']])).toEqual([[9], [129]]);
    });

    it.each([
      { currency: 'JPY', installmentAmount: 138, name: 'a larger first part', rows: [['1/36', 170], ['2/36', 138], ['3/36', 138]], totalAmount: 5000 },
      { currency: 'JPY', installmentAmount: 138, name: 'a larger first part and one more', rows: [['1/36', 170], ['2/36', 138]], totalAmount: 5000 },
      { currency: 'JPY', installmentAmount: 1667, name: 'a lower last part', rows: [['10/12', 1667], ['11/12', 1667], ['12/12', 1663]], totalAmount: 20_000 },
      { currency: 'EUR', installmentAmount: 8.34, name: 'a lower last part', rows: [['10/12', 8.34], ['11/12', 8.34], ['12/12', 8.26]], totalAmount: 100 },
      // Euro totals still count the first part like the others.
      { currency: 'EUR', installmentAmount: 1.38, name: 'a larger first part', rows: [['1/36', 1.7], ['2/36', 1.38], ['3/36', 1.38]], totalAmount: 49.68 },
    ] as { currency: string; installmentAmount: number; name: string; rows: [string, number][]; totalAmount: number }[])('suggests one $currency purchase with $name', ({ currency, installmentAmount, rows, totalAmount }) => {
      const suggestions = buildInstallmentSuggestions(rows.map(([number, amount], index) => ({ ...row(`SHOP PARC ${number}`, -amount, `2026-0${index + 1}-10`), currency })));

      expect(suggestions).toEqual([expect.objectContaining({ installmentAmount, totalAmount })]);
      expect(suggestions[0]?.transactions).toHaveLength(rows.length);
    });

    it.each([
      { name: 'the first of a later purchase', result: [[1000, 1000], [1008]], rows: [['4/12', 1000, '2026-04-10'], ['5/12', 1000, '2026-05-10'], ['1/12', 1008, '2026-04-12']] },
      { name: 'the last of an earlier purchase', result: [[995], [1000]], rows: [['12/12', 995, '2026-04-10'], ['2/12', 1000, '2026-04-12']] },
      { name: 'the first of a purchase begun when another was under way', result: [[12], [45]], rows: [['1/36', 45, '2026-04-10'], ['7/36', 12, '2026-04-12']] },
      { name: 'numbers a month out of step', result: [[1000], [1008]], rows: [['1/12', 1008, '2026-04-10'], ['2/12', 1000, '2026-04-12']] },
    ] as { name: string; result: number[][]; rows: [string, number, string][] }[])('keeps yen purchases apart when the dates do not fit one: $name', ({ result, rows }) => {
      expect(posted('JPY', rows)).toEqual(result);
    });

    it.each([
      { name: 'all dated on the purchase day', rows: [['1/36', 170, '2026-01-10'], ['2/36', 138, '2026-01-10'], ['36/36', 138, '2026-01-10']] },
      { name: 'months apart, moved by a weekend', rows: [['1/36', 170, '2026-01-10'], ['4/36', 138, '2026-04-13'], ['7/36', 138, '2026-07-08']] },
      { name: 'at the end of a month', rows: [['1/36', 170, '2026-01-31'], ['2/36', 138, '2026-02-28'], ['3/36', 138, '2026-03-31']] },
      { name: 'a last one whose earlier parts are missing', rows: [['2/12', 1000, '2026-02-10'], ['12/12', 995, '2026-12-10']] },
    ] as { name: string; rows: [string, number, string][] }[])('keeps a yen purchase together when the dates fit one: $name', ({ rows }) => {
      expect(posted('JPY', rows)).toEqual([rows.map(([, amount]) => amount)]);
    });

    it.each([
      { amounts: [833, 834, 837], currency: 'JPY', name: 'a yen of rounding and the remainder on the last one' },
      { amounts: [10, 10.12, 10.05], currency: 'EUR', name: 'up to a cent per installment' },
      { amounts: [10, 10.12, 10.05], currency: 'KWD', name: 'up to ten fils per installment' },
    ])('takes $currency amounts as one purchase with $name', ({ amounts: [first = 0, second = 0, last = 0], currency }) => {
      expect(posted(currency, [['10/12', first, '2026-01-10'], ['11/12', second, '2026-02-10'], ['12/12', last, '2026-03-10']])).toEqual([[first, second, last]]);
    });
  });
});
