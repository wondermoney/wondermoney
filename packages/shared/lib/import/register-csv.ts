/**
 * Reading the register CSV a budgeting app exports (YNAB, Actual Budget): its text, its delimiter
 * and its amounts. The app writes UTF-8 with commas, but a file re-saved by a spreadsheet may use
 * another delimiter and the person's own number format, so both are read from the file itself.
 *
 * ## Amounts
 *
 * A cell may carry a currency symbol (`$1,234.56`, `1.234,56 €`, `CHF 1'234.50`, `¥1,234`). The
 * symbol, spaces and apostrophes are stripped, and the decimal separator is read from every amount
 * in the file: a cell with both `.` and `,` has the later one as its decimal, a separator that
 * repeats is a thousands separator, and one that cannot group thousands (it is not exactly three
 * digits after one to three leading digits) is a decimal, as `@wondermoney/shared/decimal` reads
 * them. A separator before exactly three digits is a thousands separator unless the rest of the
 * file says it is the decimal. The file is refused if its unambiguous amounts disagree about
 * the decimal mark. A cell with malformed dot or comma grouping is unreadable and does not
 * supply evidence about the mark. A minus sign or brackets make a cell negative. An amount keeps
 * the decimals it states, up to four (`lib/import/amount.ts`).
 */

import { detectDecimalSeparator, parseDecimal } from '../decimal';

import { roundImportAmount } from './amount';

export class MixedRegisterAmountFormatsError extends Error {
  readonly code = 'mixed_number_formats';

  constructor() {
    super('The file uses conflicting number formats. Export it with one decimal separator and try again.');
    this.name = 'MixedRegisterAmountFormatsError';
  }
}

/** UTF-8 (without its byte-order mark); a file that is not valid UTF-8 (an older YNAB 4 on Windows) is read as Windows-1252. */
export function decodeRegister(input: Uint8Array): string {
  const bytes = input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? input.subarray(3) : input;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The header's delimiter: the apps write commas; a file re-saved by a spreadsheet may use `;` or a tab. */
export function delimiterOf(headerLine: string): string {
  const counts = [',', ';', '\t'].map((candidate) => [candidate, headerLine.split(candidate).length - 1] as const);
  return counts.reduce((best, current) => (current[1] > best[1] ? current : best))[0];
}

/** The cells of a header line, unquoted and trimmed: enough to recognise an export by its columns. */
export function headerCellsOf(input: Uint8Array): string[] {
  const head = decodeRegister(input.subarray(0, 4096));
  const line = head.split(/\r\n|\r|\n/, 1)[0] ?? '';
  return line.split(delimiterOf(line)).map((cell) => cell.trim().replace(/^"|"$/g, ''));
}

export type DecimalSeparator = ',' | '.';

/** The cell's digits and separators, without currency decoration, leading zero padding or a lone trailing separator. */
function numberPart(value: string): string {
  return value.replace(/[^\d.,]/g, '').replace(/^0+(?=\d)/, '').replace(/^(\d+)[.,]$/, '$1');
}

/**
 * The decimal separator the file's amounts use: the one its unambiguous amounts state (both
 * separators, a repeated one, or one that cannot group thousands), by the decimal module's
 * rules; when none states one, `.`. Conflicting marks make the file unreadable.
 */
export function decimalSeparatorOf(cells: readonly string[]): DecimalSeparator {
  let separator: DecimalSeparator | undefined;
  for (const cell of cells) {
    const stated = detectDecimalSeparator([numberPart(cell)]);
    if (stated === null) continue;
    if (separator !== undefined && separator !== stated) throw new MixedRegisterAmountFormatsError();
    separator = stated;
  }
  return separator ?? '.';
}

/** A cell as a number in the file's format; an empty cell is zero, an invalid number is unreadable. */
export function parseRegisterAmount(value: string, decimal: DecimalSeparator): number | undefined {
  const text = value.trim();
  if (text === '') return 0;
  const magnitude = parseDecimal(numberPart(text), { decimalSeparator: decimal });
  if (magnitude === null) return undefined;
  const negative = /^\(.*\)$/.test(text) || /[-−]/.test(text);
  return roundImportAmount(negative ? `-${magnitude}` : magnitude);
}

