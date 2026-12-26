import Big from 'big.js';

import type { BankRow } from './types';
import { parseDecimal } from '../../../decimal';

/** The cells of one of a statement's last rows, as its bank lays a transaction out. */
export interface LastRowCells {
  amount: unknown;
  balance: unknown;
  /** Only for a bank whose rows state their currency. */
  currency?: unknown;
  date: unknown;
  description: unknown;
  /** Whether the date and the bank's other columns are filled as they are for a transaction. */
  isFilledAsTransaction: boolean;
}

/** A description that starts by saying it is a balance or a total. */
const SAYS_TOTAL = /^\W*(?:saldo|total|totais)\b/i;

/**
 * The transactions among the last rows of a statement, which may be its footer, given the rows
 * `above` them. Real exports were not at hand to say what a footer holds, so each row is judged
 * by itself:
 *
 *   - no date, amount, balance or description, or no currency where the bank states one: the
 *     footer, left out;
 *   - filled as a transaction is, and its balance carries on from the row above: a transaction;
 *   - anything else, such as a closing balance with its date: `mayBeTotal`, for the import to
 *     list without including it.
 *
 * In a newest-first file the balance of the row above says what this row's balance must be, but
 * nothing of its amount. So an amount equal to the balance (an opening balance), or to the sum of
 * the rows above, of their money in or of their money out (a total), may be a total there too.
 *
 * With no row above there is nothing to judge by, and none is returned: the file is then read by
 * its columns, as it always was.
 */
export function readLastRows<Cells>(
  above: BankRow[],
  lastRows: Cells[],
  cellsOf: (row: Cells) => LastRowCells,
  toTransaction: (row: Cells, date: Date, amount: Big, balance: Big) => BankRow
): BankRow[] {
  let previous = above[above.length - 1];
  if (!previous) return [];
  const isInOrder = orderOf(above);
  const amounts = above.map((row) => row.settlementAmount);
  const found: BankRow[] = [];
  for (const cells of lastRows) {
    const { amount: amountCell, balance: balanceCell, currency, date: dateCell, description, isFilledAsTransaction } = cellsOf(cells);
    const date = readDate(dateCell);
    const amount = readNumber(amountCell);
    const balance = readNumber(balanceCell);
    const text = typeof description === 'string' ? description.trim() : '';
    if (!date || !amount || !balance || text === '' || (currency !== undefined && !isCurrency(currency))) continue;
    const row = toTransaction(cells, date, amount, balance);
    const isTransaction =
      isFilledAsTransaction &&
      !SAYS_TOTAL.test(text) &&
      !isSame(amount, new Big(0)) &&
      ((isInOrder.oldestFirst && followsOldestFirst(previous, row)) ||
        (isInOrder.newestFirst && followsNewestFirst(previous, row) && !isSame(amount, balance) && !isTotalOf(amounts, amount)));
    if (!isTransaction) {
      found.push({ ...row, descriptionDirty: text, mayBeTotal: true });
      continue;
    }
    found.push(row);
    previous = row;
    amounts.push(amount);
  }
  return found;
}

function isCurrency(cell: unknown): boolean {
  return typeof cell === 'string' && /^\s*[a-z]{3}\s*$/i.test(cell);
}

/** Whether `amount` is the sum of the amounts, or, whatever its sign, of the money in or the money out among them. */
function isTotalOf(amounts: Big[], amount: Big): boolean {
  const sumOf = (some: Big[]) => some.reduce((total, one) => total.plus(one), new Big(0));
  return (
    isSame(amount, sumOf(amounts)) ||
    isSame(amount.abs(), sumOf(amounts.filter((one) => one.gt(0)))) ||
    isSame(amount.abs(), sumOf(amounts.filter((one) => one.lt(0))).abs())
  );
}

/** A `dd-mm-yyyy` text cell that is a day of the calendar. */
export function isDashedDate(cell: unknown): boolean {
  return typeof cell === 'string' && cell.includes('-') && readDate(cell) !== undefined;
}

export function isDate(cell: unknown): cell is Date {
  return cell instanceof Date && !Number.isNaN(cell.getTime());
}

/** A date cell, or the day a `dd-mm-yyyy` or `dd/mm/yyyy` text states. */
function readDate(cell: unknown): Date | undefined {
  if (isDate(cell)) return cell;
  const [, day, month, year] = (typeof cell === 'string' && /^\s*(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s*$/.exec(cell)) || [];
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  return date.getMonth() === Number(month) - 1 && date.getDate() === Number(day) ? date : undefined;
}

/** A number cell, or text that states one: as `Big` reads it, which the rows above are read with, else in another notation. */
function readNumber(cell: unknown): Big | undefined {
  if (typeof cell !== 'number' && typeof cell !== 'string') return undefined;
  try {
    return new Big(cell);
  } catch {
    const text = typeof cell === 'string' ? parseDecimal(cell) : null;
    return text === null ? undefined : new Big(text);
  }
}

/** Which way the rows' running balances go; both when they do not tell. */
function orderOf(rows: BankRow[]): { newestFirst: boolean; oldestFirst: boolean } {
  let newest = 0;
  let oldest = 0;
  rows.slice(1).forEach((row, index) => {
    if (followsNewestFirst(rows[index]!, row)) newest++;
    if (followsOldestFirst(rows[index]!, row)) oldest++;
  });
  return { newestFirst: newest >= oldest, oldestFirst: oldest >= newest };
}

function followsOldestFirst(above: BankRow, row: BankRow): boolean {
  return !!above.balance && !!row.balance && isSame(row.balance, above.balance.plus(row.settlementAmount));
}

function followsNewestFirst(above: BankRow, row: BankRow): boolean {
  return !!above.balance && !!row.balance && isSame(row.balance, above.balance.minus(above.settlementAmount));
}

/** Equal to the cent: a spreadsheet's numbers can carry binary rounding. */
function isSame(a: Big, b: Big): boolean {
  return a.round(2).eq(b.round(2));
}
