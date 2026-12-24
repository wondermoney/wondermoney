/**
 * Reading the register CSV a budgeting app exports (YNAB, Actual Budget): its text, its delimiter
 * and its amounts. The app writes UTF-8 with commas, but a file re-saved by a spreadsheet may use
 * another delimiter and the person's own number format, so both are read from the file itself.
 *
 * ## Amounts
 *
 * A cell may carry a currency (`$1,234.56`, `1.234,56 €`, `CHF 1'234.50`, `Rs.500`). The currency
 * with the dots of its abbreviation, spaces and apostrophes are stripped, in both apps' files (an
 * Actual export has no currency unless a spreadsheet added one, and its `Rs.500` is 500 too), and
 * the decimal separator is read from every amount in the file: a cell with both `.` and `,` has the later one as its decimal, a separator that
 * repeats is a thousands separator, and one that cannot group thousands (it is not exactly three
 * digits after one to three leading digits) is a decimal, as `@wondermoney/shared/decimal` reads
 * them. When every separator in the file sits before exactly three digits, none of them states the
 * decimal, and the app decides: Actual writes plain numbers, so `.` is its decimal; YNAB writes the
 * budget's own format, where such a separator groups thousands (`$45.000` is 45000) unless the
 * currency has three decimals (`undecidedBudgetSeparator`). The file is refused if its unambiguous
 * amounts disagree about the decimal mark. A cell with malformed dot or comma grouping is unreadable and does not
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

/** The cell's digits and separators, without its currency, leading zero padding or a lone trailing separator. */
function numberPart(value: string): string {
  return withoutCurrencyDots(value).replace(/[^\d.,]/g, '').replace(/^0+(?=\d)/, '').replace(/^(\d+)[.,]$/, '$1');
}

/**
 * The cell without the dots of its currency's abbreviation (`Rs.500`, `kr. 1.234,50`, `B/.20`). An
 * ISO code or a symbol has none, so the dot in `USD.50` and `$.50` stays the number's.
 */
function withoutCurrencyDots(value: string): string {
  return value.replace(/(?<=\p{L}\/?)(?<!(?<!\p{L})[A-Z]{3})\./gu, '');
}

/**
 * The decimal separator the file's amounts use: the one its unambiguous amounts state (both
 * separators, a repeated one, or one that cannot group thousands), by the decimal module's
 * rules; when none states one, `undecided`. Conflicting marks make the file unreadable.
 */
export function decimalSeparatorOf(cells: readonly string[], undecided: DecimalSeparator): DecimalSeparator {
  let separator: DecimalSeparator | undefined;
  for (const cell of cells) {
    const stated = detectDecimalSeparator([numberPart(cell)]);
    if (stated === null) continue;
    if (separator !== undefined && separator !== stated) throw new MixedRegisterAmountFormatsError();
    separator = stated;
  }
  return separator ?? undecided;
}

/** The currencies with three decimals, as a budget writes them: the ISO code or the local abbreviation, without its dots. */
const THREE_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  ...['BHD', 'BD', 'دب'],
  ...['IQD', 'دع', 'عد'],
  ...['JOD', 'JD', 'دا', 'دأ'],
  ...['KWD', 'KD', 'دك'],
  ...['LYD', 'LD', 'دل', 'لد'],
  ...['OMR', 'RO', 'رع'],
  ...['TND', 'DT', 'دت'],
]);

/** Common abbreviations of currencies without three decimals. */
const OTHER_ABBREVIATIONS: ReadonlySet<string> = new Set(['FT', 'KR', 'KČ', 'LEI', 'RM', 'RP', 'RS', 'TL', 'ZŁ']);

/** The ISO 4217 codes the runtime knows; the package's `lib` predates `supportedValuesOf`. */
const isoCurrencies = () => (Intl as unknown as { supportedValuesOf(key: 'currency'): string[] }).supportedValuesOf('currency');

/** The currency a cell writes, without its dots and spaces; empty when it writes none. */
const currencyOf = (cell: string) => cell.replace(/[^\p{L}\p{Sc}]/gu, '').toUpperCase();

/**
 * Whether a currency has three decimals; `undefined` when what is written does not settle it:
 * nothing, an abbreviation not known here, or `﷼`, the Omani rial (three) and the Saudi riyal (two).
 */
function hasThreeDecimals(currency: string): boolean | undefined {
  if (THREE_DECIMAL_CURRENCIES.has(currency)) return true;
  if (/[^\P{Sc}﷼]/u.test(currency) || OTHER_ABBREVIATIONS.has(currency) || isoCurrencies().includes(currency)) return false;
  return undefined;
}

/**
 * The decimal separator of a budget none of whose amounts states one. The one mark they use groups
 * thousands: an amount with decimals would have two of them. In a currency with three decimals
 * (the file's when what it writes settles that, else the account's) `1.234` may be a decimal, and
 * a file with both marks has a decimal among them: there `.` stays the decimal.
 */
export function undecidedBudgetSeparator(cells: readonly string[], accountCurrency: string | undefined): DecimalSeparator {
  const amounts = cells.filter((cell) => /\d/.test(cell));
  const written = Array.from(new Set(amounts.map(currencyOf)), hasThreeDecimals);
  if (written.includes(true) || (!written.includes(false) && hasThreeDecimals(accountCurrency ?? ''))) return '.';
  const marks = new Set(amounts.flatMap((cell) => /^[1-9]\d{0,2}([.,])\d{3}$/.exec(numberPart(cell))?.[1] ?? []));
  return marks.has('.') && !marks.has(',') ? ',' : '.';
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

