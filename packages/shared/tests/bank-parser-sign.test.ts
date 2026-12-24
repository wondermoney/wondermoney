import { describe, expect, it } from 'vitest';

import { generateInternalTransactionId } from '../lib/entities/transactions/generate-internal-id';
import { getBankParser } from '../lib/csv';

/*
 * Every supported bank export puts the direction in a single signed amount column (BCP adds a
 * Débito/Crédito column that agrees with it). The parsers must hand that sign through untouched:
 * the import stores it as the direction, and the dedup id is built from it.
 */
const date = new Date(2026, 8, 1);
const filler = (rows: number) => Array.from({ length: rows }, () => [null]);

const layouts: { bank: string; sheet: (amount: number, text: string) => unknown[][] }[] = [
  { bank: 'activobank', sheet: (amount) => [...filler(8), [date, date, 'SALARIO ACME', amount, 0]] },
  { bank: 'bankinter', sheet: (amount) => [...filler(8), ['01-09-2026', date, 'SALARIO ACME', '-', amount, 'EUR', 0, '-', '-'], ...filler(2)] },
  { bank: 'bcp', sheet: (amount) => [...filler(13), [date, date, 'SALARIO ACME', amount, amount < 0 ? 'Débito' : 'Crédito', 0], ...filler(1)] },
  { bank: 'bpi', sheet: (amount) => [...filler(13), ['01-09-2026', '', 'SALARIO ACME', amount, 0], ...filler(3)] },
  { bank: 'montepio', sheet: (_amount, text) => [...filler(9), [date, date, 'SALARIO ACME', text, '0,00']] },
];

describe('bank statement parsers keep the file sign', () => {
  it.each(layouts.flatMap(({ bank, sheet }) => [
    { amount: 1234.5, bank, sheet: sheet(1234.5, '1.234,50') },
    { amount: -42.5, bank, sheet: sheet(-42.5, '-42,50') },
  ]))('$bank: $amount', ({ amount, bank, sheet }) => {
    const [row] = getBankParser(bank)(sheet as never);

    expect(row?.settlementAmount.toNumber()).toBe(amount);
    expect(row?.internalTransactionId).toBe(generateInternalTransactionId(date, amount));
  });
});

describe('Montepio amounts', () => {
  const sheet = (amount: string | number, balance: string | number) =>
    [...filler(9), [date, date, 'SALARIO ACME', amount, balance]] as never;

  it.each([
    ['1.234.567,89', 1234567.89],
    ['-1.234,50', -1234.5],
    ['0,05', 0.05],
    ['12', 12],
  ])('reads every thousands separator in %s', (text, amount) => {
    const [row] = getBankParser('montepio')(sheet(text, '2.345.678,90'));

    expect(row?.settlementAmount.toNumber()).toBe(amount);
    expect(row?.balance?.toNumber()).toBe(2345678.9);
  });

  it('keeps a numeric cell as it is', () => {
    const [row] = getBankParser('montepio')(sheet(-42.5, 1000));

    expect(row?.settlementAmount.toNumber()).toBe(-42.5);
    expect(row?.balance?.toNumber()).toBe(1000);
  });

  it('rejects an amount it cannot read instead of guessing', () => {
    expect(() => getBankParser('montepio')(sheet('1.23.45', '0,00'))).toThrow(/1\.23\.45/);
  });
});

describe('rows with the same date and amount', () => {
  /** The bank's sheet with one row per description, all of -1.20 on one day. */
  const rowsOf = (bank: string, descriptions: string[]) => {
    const sheet = layouts.find((layout) => layout.bank === bank)!.sheet(-1.2, '-1,20');
    const at = sheet.findIndex((cells) => cells.includes('SALARIO ACME'));
    const repeated = descriptions.map((description) => sheet[at]!.map((cell) => (cell === 'SALARIO ACME' ? description : cell)));
    return getBankParser(bank)([...sheet.slice(0, at), ...repeated, ...sheet.slice(at + 1)] as never);
  };
  const today = generateInternalTransactionId(date, -1.2);

  it.each(layouts.map(({ bank }) => bank))('%s: the first keeps the id it always had, the others get ids of their own', (bank) => {
    const rows = rowsOf(bank, ['CAFE', 'CAFE', 'PADARIA']);
    const ids = rows.map((row) => row.internalTransactionId);

    expect(ids[0]).toBe(today);
    expect(new Set(ids).size).toBe(3);
    expect(rows.every((row) => row.sharedIdentity.id === today)).toBe(true);
  });

  it('makes a row\'s own id from its description and repeat number, not its place in the file', () => {
    const ownIds = (descriptions: string[]) => rowsOf('activobank', descriptions).map((row) => row.sharedIdentity.ownId).sort();

    expect(ownIds(['PADARIA', 'CAFE', 'CAFE'])).toEqual(ownIds(['CAFE', 'PADARIA', 'CAFE']));
  });

  it('keeps ids within the 255 characters they are stored in, whole characters only', () => {
    const [, second, third] = rowsOf('activobank', ['CAFE', '🏦'.repeat(400), '🏦'.repeat(400)]);

    expect(Array.from(second!.internalTransactionId).length).toBeLessThanOrEqual(255);
    // Refuses half a character.
    expect(() => encodeURIComponent(second!.internalTransactionId)).not.toThrow();
    expect(third!.internalTransactionId).not.toBe(second!.internalTransactionId);
  });
});
