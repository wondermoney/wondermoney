import { describe, expect, it } from 'vitest';

import { getBankParser } from '../lib/csv';
import { generateInternalTransactionId } from '../lib/entities/transactions/generate-internal-id';

/*
 * The BPI, BCP and Bankinter readers used to leave out a fixed number of last rows, whatever they
 * held, so a file with a shorter footer lost its last transactions. Invented rows throughout: no
 * real export of these banks says what the footer holds.
 */
type Line = [day: number, description: string, amount: number | string, balance: number | string];
type Cells = unknown[];

const dashed = (day: number) => `${String(day).padStart(2, '0')}-09-2026`;
const date = (day: number) => new Date(2026, 8, day);

const BANKS = {
  bankinter: { footer: 2, start: 8, row: ([day, text, amount, balance]: Line): Cells => [dashed(day), date(day), text, null, amount, 'EUR', balance, null, null] },
  bcp: { footer: 1, start: 13, row: ([day, text, amount, balance]: Line): Cells => [date(day), date(day), text, amount, Number(amount) < 0 ? 'Débito' : 'Crédito', balance] },
  bpi: { footer: 3, start: 13, row: ([day, text, amount, balance]: Line): Cells => [dashed(day), null, text, amount, balance] },
} as const;
type Bank = keyof typeof BANKS;

const blank = (bank: Bank): Cells => BANKS[bank].row([1, '', 0, 0]).map(() => null);
const read = (bank: Bank, lines: Line[], footer: Cells[]) =>
  getBankParser(bank)([...Array.from({ length: BANKS[bank].start }, () => blank(bank)), ...lines.map(BANKS[bank].row), ...footer] as never);
const summary = (rows: ReturnType<typeof read>) => rows.map((row) => `${row.descriptionDirty} ${row.settlementAmount.toString()}${row.mayBeTotal ? ' ?' : ''}`);

const OLDEST_FIRST: Line[] = [[1, 'SALARIO', 1000, 1500], [2, 'RENDA', -600, 900], [3, 'CAFE', -1.2, 898.8], [4, 'PADARIA', -3.1, 895.7], [5, 'LIVRARIA', -20, 875.7]];
const NEWEST_FIRST = [...OLDEST_FIRST].reverse();
const withCell = (cells: Cells, at: number, value: unknown) => cells.map((cell, column) => (column === at ? value : cell));
const ALL = (lines: Line[]) => lines.map(([, text, amount]) => `${text} ${amount}`);

describe.each(Object.keys(BANKS) as Bank[])('the last rows of a %s statement', (bank) => {
  const { footer, row } = BANKS[bank];
  const blanks = (count: number) => Array.from({ length: count }, () => blank(bank));

  it.each([['oldest', OLDEST_FIRST], ['newest', NEWEST_FIRST]])('keeps every transaction when the footer is shorter, %s first', (_order, lines) => {
    for (let length = 0; length <= footer; length++) expect(summary(read(bank, lines, blanks(length)))).toEqual(ALL(lines));
  });

  it('gives the same transactions and ids as before under a footer of the length it always left out', () => {
    const lines: Line[] = [...OLDEST_FIRST, [5, 'LIVRARIA', -20, 855.7], [5, 'QUIOSQUE', -20, 835.7]];
    const id = (line: Line) => generateInternalTransactionId(date(line[0]), Number(line[2]));
    const expected = [...lines.slice(0, 5).map(id), `${id(lines[5]!)}#2#LIVRARIA`, `${id(lines[6]!)}#1#QUIOSQUE`];
    const texts = [['Total', null], [null, 835.7], ['Fim', null]].map(([text, number]) => blank(bank).map((_, column) => (column === 2 ? text : column === 4 ? number : null)));

    for (const end of [blanks(footer), texts.slice(0, footer)]) {
      const rows = read(bank, lines, end);
      expect(rows.map((found) => found.internalTransactionId)).toEqual(expected);
      expect(rows.map((found) => found.transactionDate)).toEqual(lines.map(([day]) => date(day)));
      expect(rows.some((found) => 'mayBeTotal' in found)).toBe(false);
    }
  });

  it('knows a transaction by one id whether or not the footer is short', () => {
    const ids = (rows: ReturnType<typeof read>) => rows.map((found) => found.internalTransactionId);
    expect(ids(read(bank, OLDEST_FIRST, []))).toEqual(ids(read(bank, OLDEST_FIRST, blanks(footer))));
  });

  it('leaves out a last row with no date, no amount or no balance', () => {
    const cells = row([5, 'RESUMO', -20, 855.7]);
    const without = (value: unknown, by: unknown = null) => cells.map((cell) => (cell === value ? by : cell));
    for (const last of [withCell(cells, 0, null), withCell(cells, 0, '31-02-2026'), without(-20), without(-20, 'n/a'), without(855.7), without(855.7, '')])
      expect(summary(read(bank, OLDEST_FIRST, [last]))).toEqual(ALL(OLDEST_FIRST));
  });

  it.each<[string, Line[], Line]>([
    ['a closing balance that does not follow', OLDEST_FIRST, [5, 'FECHO', 375.7, 875.7]],
    ['a closing balance with no movement', OLDEST_FIRST, [5, 'FECHO', 0, 875.7]],
    ['a row that says it is a balance', OLDEST_FIRST, [5, 'Saldo final', -20, 855.7]],
    ['a row that says it is a total', NEWEST_FIRST, [1, 'TOTAL', 42, 500]],
    ['an opening balance under a newest-first file', NEWEST_FIRST, [1, 'ABERTURA', 500, 500]],
    ['the sum of the amounts under a newest-first file', NEWEST_FIRST, [1, 'MOVIMENTOS', 375.7, 500]],
    ['the sum of the money out, printed without its sign, under a newest-first file', NEWEST_FIRST, [1, 'MOVIMENTOS', 624.3, 500]],
    ['the sum of the money in under a newest-first file', NEWEST_FIRST, [1, 'MOVIMENTOS', -1000, 500]],
  ])('lists %s as one that may be a total', (_what, lines, last) => {
    expect(summary(read(bank, lines, [row(last)]))).toEqual([...ALL(lines), `${last[1]} ${last[2]} ?`]);
  });

  it('lists a last row whose other cells are not filled as a transaction\'s are', () => {
    const cells = row([5, 'RESUMO', -20, 855.7]);
    const other = { bankinter: withCell(cells, 1, null), bcp: withCell(cells, 4, null), bpi: withCell(cells, 1, 5) }[bank];
    expect(summary(read(bank, OLDEST_FIRST, [other])).pop()).toBe('RESUMO -20 ?');
  });

  it('leaves out a last row with no description, or no currency where the bank states one', () => {
    const cells = row([5, 'RESUMO', -20, 855.7]);
    const last = [null, '', '  '].map((text) => withCell(cells, 2, text));
    if (bank === 'bankinter') last.push(...[null, '', 'x9'].map((currency) => withCell(cells, 5, currency)));
    for (const found of last) expect(summary(read(bank, OLDEST_FIRST, [found]))).toEqual(ALL(OLDEST_FIRST));
  });

  it('lists a last row whose date or amounts the reader gave in another form', () => {
    const cells = row([5, 'RESUMO', -20, 855.7]);
    const otherDate = withCell(cells, 0, bank === 'bcp' ? '05/09/2026' : date(5));
    expect(summary(read(bank, OLDEST_FIRST, [otherDate])).pop()).toBe('RESUMO -20 ?');
    expect(summary(read(bank, OLDEST_FIRST, [row([5, 'RESUMO', '-20,00', '855,70'])])).pop()).toBe('RESUMO -20');
  });

  it('still fails on an unreadable row before the last ones', () => {
    const lines = OLDEST_FIRST.map(row);
    lines[1] = blank(bank);
    expect(() => getBankParser(bank)([...blanks(BANKS[bank].start), ...lines, ...blanks(footer)] as never)).toThrow();
    // As before, a footer longer than the rows it always left out is not taken for one.
    expect(() => read(bank, OLDEST_FIRST, blanks(footer + 1))).toThrow();
  });

  it('reads one transaction, and nothing from a file with no row before the last ones', () => {
    expect(summary(read(bank, OLDEST_FIRST.slice(0, 1), blanks(footer)))).toEqual(['SALARIO 1000']);
    expect(read(bank, [], blanks(footer))).toEqual([]);
    expect(read(bank, [], [])).toEqual([]);
    expect(read(bank, OLDEST_FIRST.slice(0, 1), blanks(footer - 1))).toEqual([]);
  });
});
