import { createHash } from 'node:crypto';

import { decimalSeparatorForLocale, detectDecimalSeparator, parseDecimal, plainAmountText, transactionImport } from '@wondermoney/shared';
import { parse } from 'csv-parse/sync';

import { CsvLimitError, DEFAULT_CSV_UPLOAD_LIMITS, isSpreadsheetUpload, parseSpreadsheetRows } from '@service/account/csv-upload-boundary.service';
import { BadRequestError, ERROR_CODE } from '@utils/errors';
import { big } from '@utils/money';
import { isSmallNumber } from '@utils/small-number';

import type { StatementColumnField, StatementColumns, StatementDateFormat, StatementMapping } from './account-statement-mapping.schema';

/**
 * Reads a bank statement export whatever bank wrote it: CSV in any delimiter or encoding, or a
 * spreadsheet (XLS, XLSX, or the HTML table some banks save as .xls). Everything here is pure: the
 * grid in, a mapping or parsed rows out, so the preview the person sees and the import the
 * worker runs read the file the same way.
 */

export interface AppliedStatement {
  invalid: { reason: string; row: number }[];
  rows: StatementRow[];
}

export type StatementGrid = StatementCell[][];

export interface StatementRow {
  amount: number;
  currency?: string;
  date: Date;
  description: string;
  /** Stable across imports of the same line, so a re-import or an overlapping export skips it. */
  internalTransactionId: string;
  /** Set when the file gives no id that is surely the bank's: none, or only small numbers. */
  sharedIdentity?: transactionImport.SharedImportIdentity;
  /** The file's own row number, 1-based, as a spreadsheet shows it. */
  sourceRow: number;
}

/** What the model may see of a column: its name and the kinds of value in it, never the values. */
export interface StatementColumnProfile {
  /** Values of a column with at most four short distinct values (a "D"/"C" marker). */
  dateShare: number;
  distinctValues?: string[];
  emptyShare: number;
  header: string;
  index: number;
  negativeShare: number;
  numberShare: number;
}

type StatementCell = number | string;

const HEADER_SCAN_ROWS = 40;
const DATA_SCAN_ROWS = 60;

// ---------------------------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------------------------

export async function readStatementGrid(buffer: Buffer): Promise<StatementGrid> {
  // A spreadsheet is refused past the limits before its rows are built; delimited text is checked once parsed.
  const grid = isSpreadsheetUpload(buffer) ? normalizeSpreadsheetRows(await parseSpreadsheetRows(buffer, DEFAULT_CSV_UPLOAD_LIMITS)) : parseDelimitedText(decodeText(buffer));
  if (grid.length > DEFAULT_CSV_UPLOAD_LIMITS.maxRows) throw new CsvLimitError(`CSV exceeds max row count of ${DEFAULT_CSV_UPLOAD_LIMITS.maxRows}`, 'rows');
  if (grid.some((row) => row.length > DEFAULT_CSV_UPLOAD_LIMITS.maxColumns)) throw new CsvLimitError(`CSV exceeds max column count of ${DEFAULT_CSV_UPLOAD_LIMITS.maxColumns}`, 'columns');
  return grid.map((row) => row.map((cell) => (typeof cell === 'string' ? cell.slice(0, DEFAULT_CSV_UPLOAD_LIMITS.maxFieldLength).trim() : cell)));
}

// A byte order mark declares the encoding. Only unmarked legacy exports may fall back to Windows-1252.
export function decodeText(buffer: Buffer): string {
  const utf16 = buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf-16le' : buffer[0] === 0xfe && buffer[1] === 0xff ? 'utf-16be' : undefined;
  let text: string;
  try {
    text = new TextDecoder(utf16 ?? 'utf-8', { fatal: true }).decode(buffer);
  } catch {
    if (utf16 || buffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) throw new BadRequestError('Invalid statement encoding', ERROR_CODE.IMPORT_FILE_UNREADABLE);
    return new TextDecoder('windows-1252').decode(buffer);
  }
  // The format-specific readers run first on the original bytes. A newly visible template
  // must not lose its transaction type (and therefore the sign) to the bank CSV fallback.
  if (utf16 && transactionImport.detectImportFormat(Buffer.from(text)) !== 'statement') {
    throw new BadRequestError('Unsupported statement encoding for this format', ERROR_CODE.IMPORT_FILE_UNSUPPORTED);
  }
  return text;
}

function parseDelimitedText(text: string): StatementGrid {
  if (text.includes('\0') || text.trimStart().startsWith('%PDF-')) throw new BadRequestError('Unsupported statement format', ERROR_CODE.IMPORT_FILE_UNSUPPORTED);
  const rows: StatementGrid = parse(text, { bom: true, delimiter: sniffDelimiter(text), relax_column_count: true, relax_quotes: true, skip_empty_lines: false });
  return rows;
}

/** The delimiter that splits the most lines into the same number of cells. */
export function sniffDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '').slice(0, 50);
  let best = { delimiter: ',', mode: 0, score: 0 };
  for (const delimiter of [';', ',', '\t', '|']) {
    const counts = lines.map((line) => countOutsideQuotes(line, delimiter));
    const frequency = new Map<number, number>();
    for (const count of counts) if (count > 0) frequency.set(count, (frequency.get(count) ?? 0) + 1);
    for (const [mode, lineCount] of frequency) {
      if (lineCount > best.score || (lineCount === best.score && mode > best.mode)) best = { delimiter, mode, score: lineCount };
    }
  }
  return best.delimiter;
}

function countOutsideQuotes(line: string, delimiter: string) {
  let count = 0;
  let inQuotes = false;
  for (const char of line) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === delimiter) count++;
  }
  return count;
}

function normalizeSpreadsheetRows(rows: unknown[][]): StatementGrid {
  return rows.map((row) => row.map((cell) => {
    if (cell === null || cell === undefined) return '';
    if (cell instanceof Date) return `${cell.getFullYear()}-${pad(cell.getMonth() + 1)}-${pad(cell.getDate())}`;
    if (typeof cell === 'number') return Number.isFinite(cell) ? cell : '';
    return String(cell);
  }));
}

const cellText = (cell: StatementCell | undefined) => String(cell ?? '');
const pad = (value: number) => String(value).padStart(2, '0');

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

const DATE_PATTERN = /^(\d{1,4})[./\-\s](\d{1,2})[./\-\s](\d{1,4})(?:[ T].*)?$/;
const COMPACT_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})$/;

// Month names and abbreviations from the six supported locales. A few common Excel
// abbreviations differ from the short names in Intl (for example German "Mrz").
const MONTHS = new Map<string, number>([['mrz', 3], ['sept', 9]]);
const WEEKDAYS = new Set<string>();
for (const locale of ['en', 'pt', 'es', 'it', 'fr', 'de']) {
  for (const width of ['long', 'short'] as const) {
    const months = new Intl.DateTimeFormat(locale, { month: width, timeZone: 'UTC' });
    const weekdays = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: width });
    for (let i = 0; i < 12; i++) MONTHS.set(normalizeHeader(months.format(Date.UTC(2026, i))), i + 1);
    for (let i = 1; i <= 7; i++) WEEKDAYS.add(normalizeHeader(weekdays.format(Date.UTC(2026, 0, i))));
  }
}

export function isDateLike(value: StatementCell) {
  return (['DMY', 'MDY'] as const).some((format) => parseStatementDate(cellText(value), format) !== undefined);
}

export function parseStatementDate(value: string, format: StatementDateFormat): Date | undefined {
  const written = writtenDate(value);
  const parts = written ?? dateParts(value);
  if (!parts) return undefined;
  const yearFirst = written !== undefined || /^\d{4}/.test(value.trim());
  const [year, month, day] = yearFirst || format === 'YMD' ? parts : format === 'MDY' ? [parts[2], parts[0], parts[1]] : [parts[2], parts[1], parts[0]];
  const fullYear = year < 100 ? 2000 + year : year;
  if (month < 1 || month > 12 || day < 1 || day > 31 || fullYear < 1970 || fullYear > 2100) return undefined;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date : undefined;
}

function dateParts(value: string): [number, number, number] | undefined {
  const compact = COMPACT_DATE_PATTERN.exec(value);
  if (compact) return [Number(compact[1]), Number(compact[2]), Number(compact[3])];
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) return undefined;
  const [, first, second, third] = match;
  if (!first || !second || !third) return undefined;
  if (first.length === 3 || third.length === 3) return undefined;
  if (first.length === 4 && third.length === 4) return undefined;
  return [Number(first), Number(second), Number(third)];
}

// A month written in words settles this date alone, never another row's numeric date.
function writtenDate(value: string): [number, number, number] | undefined {
  if (value.length > 64 || !/\p{L}/u.test(value)) return undefined;
  const text = value.normalize('NFC').trim().replace(/\s+de\s+/gi, ' ');
  // "Mar" may be March or an abbreviated weekday. Only a complete date can follow a weekday.
  const match = /^(?:([\p{L}-]+)\.?,?\s+)?(?:(\d{1,2})[ ./-]+(\p{L}+)|(\p{L}+)[ ./-]+(\d{1,2}))[.,]?[ ./-]+(\d{4}|\d{2})$/u.exec(text);
  if (!match || (match[1] && !WEEKDAYS.has(normalizeHeader(match[1])))) return undefined;
  const month = MONTHS.get(normalizeHeader(match[3] ?? match[4] ?? ''));
  return month ? [Number(match[6]), month, Number(match[2] ?? match[5])] : undefined;
}

/** DMY unless a day past 12 says otherwise; `ambiguous` when no value decides it. */
export function inferDateFormat(values: string[]): { ambiguous: boolean; format: StatementDateFormat } {
  let dayFirst = false;
  let monthFirst = false;
  let written = false;
  let numeric = false;
  for (const value of values) {
    if (/^\d{4}/.test(value.trim())) return { ambiguous: false, format: 'YMD' };
    const parts = dateParts(value);
    if (!parts) {
      written ||= writtenDate(value) !== undefined;
      continue;
    }
    numeric = true;
    if (parts[0] > 12) dayFirst = true;
    if (parts[1] > 12) monthFirst = true;
  }
  if (monthFirst && !dayFirst) return { ambiguous: false, format: 'MDY' };
  return { ambiguous: !dayFirst && !monthFirst && (numeric || !written), format: 'DMY' };
}

const NUMBER_BODY = String.raw`[\s',.]*\d[\s\d',.]*`;
const NUMBER_PATTERN = new RegExp(String.raw`^(?:[+-]?${NUMBER_BODY}|\(${NUMBER_BODY}\)|${NUMBER_BODY}-)$`);

const DIRECTION_OUT = new Set(['cargo', 'd', 'deb', 'debit', 'debito', 'dr', 'out', 'saida']);
const DIRECTION_IN = new Set(['abono', 'c', 'cr', 'cre', 'cred', 'credit', 'credito', 'entrada', 'in']);

// What people call spending and income in a spreadsheet's column of types, in English, Portuguese,
// Spanish, Italian, French and German, as `normalizeHeader` writes them. Only a whole cell of such a
// column counts, never a word beside an amount.
const TYPE_OUT = new Set([
  'addebiti', 'addebito', 'ausgabe', 'ausgaben', 'ausgang', 'auszahlung', 'belastung', 'debits', 'depense', 'depenses', 'despesa', 'despesas',
  'egreso', 'egresos', 'expense', 'expenses', 'gasto',
  'gastos', 'money out', 'outflow', 'outgoing',
  'outgoings', 'paid out', 'prelievo', 'retrait', 'saidas', 'salida', 'salidas',
  'soll', 'sortie', 'sorties', 'spending', 'spent',
  'spesa', 'spese', 'uscita', 'uscite', 'withdrawal', 'withdrawals',
]);
const TYPE_IN = new Set([
  'accrediti', 'accredito', 'credits', 'deposit', 'deposito', 'depositos', 'deposits', 'depot', 'earnings', 'eingang',
  'einkommen', 'einkunfte', 'einnahme', 'einnahmen', 'einzahlung', 'entradas', 'entrata',
  'entrate', 'entree',
  'entrees', 'gutschrift', 'haben', 'income',
  'incoming', 'inflow', 'ingreso', 'ingresos', 'money in', 'paid in', 'receita', 'receitas', 'recette',
  'recettes', 'rendimento', 'rendimentos', 'rentree', 'rentrees', 'revenu', 'revenue', 'revenus',
]);

/** Which way a debit or credit word says the money went. */
function wordDirection(word: string): -1 | 1 | undefined {
  const normalized = normalizeHeader(word);
  if (DIRECTION_OUT.has(normalized)) return -1;
  return DIRECTION_IN.has(normalized) ? 1 : undefined;
}

/**
 * An amount cell as its number (sign, brackets and separators in plain characters, no currency)
 * and the direction a debit or credit word beside it states: "10,00 DR", "10,00C". Before the
 * number only three letters count ("DEB 10,00"), as a currency code would: "D1234" is a reference.
 */
function amountParts(value: string): { direction?: -1 | 1; text: string } {
  let direction: -1 | 1 | undefined;
  const text = value.replace(/(?<!\p{L})\p{L}+(?![\p{L}\p{Sc}])/gu, (word, offset: number) => {
    const stated = word.length === 3 || !/\d/.test(value.slice(offset)) ? wordDirection(word) : undefined;
    direction ??= stated;
    return stated === undefined ? word : '';
  });
  return { direction, text: plainAmountText(text) };
}

/** A number with optional signs, brackets and separators; the pattern itself requires a digit. */
export function isNumberLike(value: string) {
  return NUMBER_PATTERN.test(amountParts(value).text);
}

/** An amount cell as read, and what states its sign: a written one, a debit or credit word, or nothing. */
interface AmountReading {
  amount: number;
  stated?: 'sign' | 'word';
}

/** A written sign wins over a debit or credit word: "-10,00 CR" is money out. */
export function parseStatementAmount(value: string, decimalSeparator: ',' | '.'): AmountReading | undefined {
  const { direction, text } = amountParts(value);
  if (!NUMBER_PATTERN.test(text)) return undefined;
  const signed = text.endsWith('-') ? `-${text.slice(0, -1).trimEnd()}` : text;
  const separator = detectDecimalSeparator([signed]);
  if (separator !== null && separator !== decimalSeparator) return undefined;
  const decimal = parseDecimal(signed, { decimalSeparator });
  if (decimal === null) return undefined;
  const amount = transactionImport.roundImportAmount(decimal);
  if (!/^[-+(]/.test(signed)) return direction === undefined ? { amount } : { amount: amount * direction, stated: 'word' };
  return { amount, stated: direction === (/^[-(]/.test(signed) ? -1 : 1) ? 'word' : 'sign' };
}

function isNumericCell(value: StatementCell) {
  return typeof value === 'number' ? Number.isFinite(value) : isNumberLike(value);
}

function readAmountCell(value: StatementCell, decimalSeparator: ',' | '.'): AmountReading | undefined {
  if (typeof value === 'string') return parseStatementAmount(value, decimalSeparator);
  // Large values that previously arrived in scientific notation still fall outside the import range.
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return undefined;
  const amount = transactionImport.roundImportAmount(big(value).toFixed());
  return amount < 0 ? { amount, stated: 'sign' } : { amount };
}

const parseAmountCell = (value: StatementCell, decimalSeparator: ',' | '.') => readAmountCell(value, decimalSeparator)?.amount;

/**
 * The file's decimal separator: the one its unambiguous amounts state, by the decimal module's
 * rules (both separators: the last; a repeated one: the other; one that cannot group thousands:
 * that one), else the decimal separator of the importing person's `language` (an account's
 * language, English by default).
 */
export function inferDecimalSeparator(values: string[], language = 'EN'): ',' | '.' {
  return detectDecimalSeparator(values.map(bareNumber)) ?? decimalSeparatorForLocale(language);
}

function inferCellDecimalSeparator(cells: StatementCell[], language?: string): ',' | '.' {
  return inferDecimalSeparator(cells.filter((cell) => typeof cell === 'string'), language);
}

/** An amount without its currency, direction, a trailing minus or brackets, as the decimal module reads it. */
function bareNumber(raw: string): string {
  return amountParts(raw).text.replace(/-$|^\(|\)$/g, '');
}

// ---------------------------------------------------------------------------------------------
// Finding the columns
// ---------------------------------------------------------------------------------------------

/** Lower case, accents dropped, punctuation to spaces. */
export function normalizeHeader(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Column names banks use, in Portuguese, English, Spanish, Italian, French and German. Earlier names win a tie,
// so the booking date beats the value date.
const HEADER_NAMES: Record<Exclude<StatementColumnField, 'direction'>, string[]> = {
  amount: ['montante', 'amount', 'importe', 'valor', 'betrag', 'montant', 'quantia', 'transaction amount', 'valor eur', 'montante eur', 'importe eur', 'amount eur', 'total amount', 'value', 'importo'],
  balance: ['saldo', 'balance', 'saldo contabilistico', 'saldo disponivel', 'saldo apos movimento', 'running balance', 'kontostand', 'solde', 'balance eur'],
  credit: ['credito', 'credit', 'abono', 'abonos', 'money in', 'paid in', 'entradas', 'entrada', 'haben', 'credit amount', 'creditos', 'ingresos', 'receitas'],
  currency: ['moeda', 'currency', 'divisa', 'wahrung', 'waehrung', 'devise', 'ccy', 'moneda'],
  date: ['data movimento', 'data mov', 'data de movimento', 'data lancamento', 'data operacao', 'data da operacao', 'data operazione', 'booking date', 'transaction date', 'date', 'data', 'fecha', 'fecha operacion', 'datum', 'buchungstag', 'started date', 'completed date', 'posting date', 'date operation', 'data valor', 'value date', 'fecha valor', 'valuta'],
  debit: ['debito', 'debit', 'cargo', 'cargos', 'money out', 'paid out', 'saidas', 'saida', 'soll', 'debit amount', 'debitos', 'gastos', 'despesas'],
  description: ['descricao', 'description', 'descripcion', 'descritivo', 'movimento', 'concepto', 'details', 'detalhes', 'narrative', 'memo', 'payee', 'beneficiary', 'libelle', 'verwendungszweck', 'buchungstext', 'merchant', 'designacao', 'observacoes', 'texto', 'name', 'transaction', 'counterparty', 'causale', 'descrizione', 'beschreibung'],
  // Only names for the bank's own line id: a payment reference ("Salary", an MB reference) repeats from month to month.
  reference: ['transaction id', 'id', 'n operacao', 'numero operacao', 'numero de operacao', 'referencia operacao', 'id transacao', 'id operacion'],
};

const KIND_REQUIRED: Partial<Record<StatementColumnField, 'date' | 'number'>> = { amount: 'number', balance: 'number', credit: 'number', date: 'date', debit: 'number' };

function headerScore(header: string, field: Exclude<StatementColumnField, 'direction'>) {
  const normalized = normalizeHeader(header);
  if (!normalized) return 0;
  const names = HEADER_NAMES[field];
  const exact = names.indexOf(normalized);
  if (exact >= 0) return 100 - exact;
  // The new spreadsheet names only count on their own. "Income tax" is not money in.
  if ((field === 'credit' && TYPE_IN.has(normalized)) || (field === 'debit' && TYPE_OUT.has(normalized))) return 60;
  const words = ` ${normalized} `;
  const partial = names.findIndex((name) => name.length > 2 && words.includes(` ${name} `));
  return partial >= 0 ? 50 - partial : 0;
}

const TYPE_HEADERS = new Set(['art', 'buchungsart', 'direcao', 'direccion', 'direction', 'direzione', 'richtung', 'sens', 'tipo', 'tipologia', 'transaktionsart', 'transaktionstyp', 'typ', 'type', 'umsatzart']);
const ACCOUNT_WORDS = new Set(['account', 'compte', 'conta', 'conto', 'cuenta', 'konto']);

/** Whether a column is named for the type of each transaction: "Type", "Tipo de movimento", "Income/Expense". */
function isTypeHeader(header: string): boolean {
  const words = normalizeHeader(header).split(' ');
  const directions = words.map(typeDirection);
  return (words.some((word) => TYPE_HEADERS.has(word)) && !words.some((word) => ACCOUNT_WORDS.has(word))) || (directions.includes(-1) && directions.includes(1));
}

/** The row of column names: the one in the first rows whose cells most look like statement headers. */
export function findHeaderRow(grid: StatementGrid): number {
  let best = { index: -1, score: 0 };
  for (const [index, row] of grid.entries()) {
    if (index >= HEADER_SCAN_ROWS) break;
    if (row.some((cell) => isDateLike(cell) || isNumericCell(cell))) continue;
    const fields = new Set<string>();
    for (const cell of row) {
      for (const field of Object.keys(HEADER_NAMES) as (keyof typeof HEADER_NAMES)[]) if (headerScore(cellText(cell), field) > 0) fields.add(field);
    }
    if (fields.size > best.score) best = { index, score: fields.size };
  }
  if (best.score >= 2) return best.index;

  // No recognisable names: the text-only row just above the first transaction-looking row.
  const firstData = grid.findIndex((row) => row.some(isDateLike) && row.some((cell) => !isDateLike(cell) && isNumericCell(cell)));
  const header = grid[firstData - 1];
  if (header && header.filter((cell) => cell !== '').length >= 2 && !header.some(isNumericCell)) return firstData - 1;
  return -1;
}

export function profileColumns(grid: StatementGrid, headerRowIndex: number): StatementColumnProfile[] {
  const rows = dataRows(grid, headerRowIndex).slice(0, DATA_SCAN_ROWS);
  return statementHeaders(grid, headerRowIndex).map((header, index) => {
    const values = rows.map((row) => row[index] ?? '');
    const filled = values.filter((value) => value !== '');
    const share = (predicate: (value: StatementCell) => boolean) => (filled.length ? filled.filter(predicate).length / filled.length : 0);
    const distinct = [...new Set(filled)];
    const profile: StatementColumnProfile = {
      dateShare: round(share(isDateLike)),
      emptyShare: round(values.length ? 1 - filled.length / values.length : 1),
      header,
      index,
      negativeShare: round(share((value) => isNumericCell(value) && writtenNegative(value))),
      numberShare: round(share((value) => !isDateLike(value) && isNumericCell(value))),
    };
    if (distinct.length > 0 && distinct.length <= 4 && filled.length >= 4 && distinct.every((value): value is string => typeof value === 'string' && value.length <= 12 && !isNumberLike(value) && !isDateLike(value))) profile.distinctValues = distinct;
    return profile;
  });
}

export function statementHeaders(grid: StatementGrid, headerRowIndex: number): string[] {
  const width = Math.max(0, ...grid.slice(Math.max(0, headerRowIndex), Math.max(0, headerRowIndex) + DATA_SCAN_ROWS).map((row) => row.length));
  const names = headerRowIndex >= 0 ? grid[headerRowIndex] ?? [] : [];
  return Array.from({ length: width }, (_, index) => cellText(names[index]).trim() || `Column ${index + 1}`);
}

function dataRows(grid: StatementGrid, headerRowIndex: number) {
  return grid.slice(headerRowIndex + 1).filter((row) => row.some((cell) => cell !== ''));
}

/** Whether a number is written with a minus or brackets. */
const writtenNegative = (value: StatementCell) => (typeof value === 'number' ? value < 0 : /^-|-$|^\(/.test(amountParts(value).text));

const round = (value: number) => Math.round(value * 100) / 100;

function directionOf(value: string): -1 | 1 | undefined {
  const text = value.trim();
  return text === '-' ? -1 : text === '+' ? 1 : wordDirection(text);
}

/** Which way a cell of a column of types says the money went: "Expense", "Einnahme", "D". */
function typeDirection(value: string): -1 | 1 | undefined {
  const normalized = normalizeHeader(value);
  if (TYPE_OUT.has(normalized)) return -1;
  if (TYPE_IN.has(normalized)) return 1;
  return directionOf(value);
}

/** The rows with a date and an amount: what a title, a total or a footer says proves nothing. */
function transactionRows(grid: StatementGrid, headerRowIndex: number, date: number | undefined, amount: number) {
  return dataRows(grid, headerRowIndex).filter((row) => (date === undefined || isDateLike(row[date] ?? '')) && isNumericCell(row[amount] ?? ''));
}

/** Whether the amounts state their own signs: most of those a column of types calls spending are negative already. */
function amountsAreSigned(rows: StatementGrid, amount: number, type: number): boolean {
  const negative = (row: StatementCell[]) => writtenNegative(row[amount] ?? '');
  const spending = rows.filter((row) => typeDirection(cellText(row[type])) === -1);
  const negatives = spending.filter(negative).length;
  return rows.some(negative) && negatives >= spending.length - negatives;
}

/**
 * A type column names the direction or has words for both income and spending. Check every
 * transaction before trusting it. A single unknown type leaves the decision to the person.
 * Keep using the amount's own signs in signed statements, including refunds of an expense.
 */
function findTypeColumn(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, marker?: number): 'unclear' | number | undefined {
  const { amount, balance, date, description } = columns;
  if (amount === undefined) return undefined;
  const headers = statementHeaders(grid, headerRowIndex);
  const taken = new Set([amount, balance, columns.currency, columns.reference, date]);
  const candidates = headers.map((header, index) => ({ index, named: isTypeHeader(header) }))
    .filter(({ index, named }) => !taken.has(index) && (named || index !== description));
  if (!candidates.length) return undefined;

  const rows = transactionRows(grid, headerRowIndex, date, amount);
  if (!rows.length) return undefined;
  // A marker column discovered in the sample has to hold a marker on the later rows too.
  if (marker !== undefined && rows.every((row) => directionOf(cellText(row[marker])) !== undefined)) return marker;
  const negative = rows.some((row) => writtenNegative(row[amount] ?? ''));
  for (const { index, named } of candidates.sort((a, b) => Number(b.named) - Number(a.named))) {
    const directions = rows.map((row) => typeDirection(cellText(row[index])));
    if (!named && marker !== index && !(directions.includes(-1) && directions.includes(1))) continue;
    if (negative && amountsAreSigned(rows, amount, index)) continue;
    if (negative || directions.includes(undefined)) return 'unclear';
    return index;
  }
  return undefined;
}

/** A manual choice can leave out a recognised type column. Warn if that would turn spending into income. */
export function isDirectionUnclear(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, manualSeparator?: ',' | '.'): boolean {
  const { amount, date } = columns;
  if (amount === undefined) return false;
  // Even a column of only D markers can have signed every row before the person cleared it.
  const marker = manualSeparator === undefined ? undefined : markerColumn(profileColumns(grid, headerRowIndex), new Set(Object.values(columns)));
  const type = findTypeColumn(grid, headerRowIndex, columns, marker);
  if (type === 'unclear') return true;
  if (type === undefined || manualSeparator === undefined) return false;
  return transactionRows(grid, headerRowIndex, date, amount).some((row) => {
    if (typeDirection(cellText(row[type])) !== -1) return false;
    const reading = readAmountCell(row[amount] ?? '', manualSeparator);
    return reading !== undefined && !reading.stated && reading.amount > 0;
  });
}

/**
 * Columns their names did not settle, judged by their values alone: a lone column of dates and a
 * lone column of numbers (two could be the amount and the balance, which only the names or the model
 * can tell apart).
 */
function fillColumnsByValues(grid: StatementGrid, headerRowIndex: number, profiles: StatementColumnProfile[], columns: Partial<StatementColumns>, taken: Set<number>, language?: string) {
  if (columns.date === undefined) {
    const dates = profiles.filter((profile) => !taken.has(profile.index) && profile.dateShare >= 0.9);
    if (dates.length === 1 && dates[0]) { columns.date = dates[0].index; taken.add(dates[0].index); }
  }
  if (columns.amount === undefined && columns.debit === undefined && columns.credit === undefined) {
    const numbers = profiles.filter((profile) => !taken.has(profile.index) && profile.numberShare >= 0.9 && profile.emptyShare < 0.1);
    const [first, second, third] = numbers;
    if (!first || third) return;
    if (!second) {
      columns.amount = first.index;
      taken.add(first.index);
    } else {
      const pair = runningBalancePair(dataRows(grid, headerRowIndex), first.index, second.index, language);
      if (pair) { columns.amount = pair.amount; columns.balance = pair.balance; taken.add(pair.amount); taken.add(pair.balance); }
    }
  }
}

/** Without a column named for it, the longest text column as the description. */
function fillDescriptionByValues(grid: StatementGrid, headerRowIndex: number, profiles: StatementColumnProfile[], columns: Partial<StatementColumns>, taken: Set<number>) {
  if (columns.description !== undefined) return;
  const rows = dataRows(grid, headerRowIndex).slice(0, DATA_SCAN_ROWS);
  const candidates = profiles.filter((profile) => !taken.has(profile.index) && fitsKind(profile, 'description') && profile.emptyShare < 0.5 && !profile.distinctValues);
  const averageLength = (index: number) => rows.reduce((sum, row) => sum + cellText(row[index]).length, 0) / Math.max(1, rows.length);
  const longest = candidates.sort((a, b) => averageLength(b.index) - averageLength(a.index))[0];
  if (longest) { columns.description = longest.index; taken.add(longest.index); }
}

function fitsKind(profile: StatementColumnProfile, field: StatementColumnField) {
  const kind = KIND_REQUIRED[field];
  if (kind === 'date') return profile.dateShare >= 0.6;
  if (kind === 'number') return profile.numberShare >= 0.6 || (field !== 'amount' && profile.emptyShare > 0.2 && profile.numberShare >= 0.5);
  if (field === 'description') return profile.numberShare < 0.5 && profile.dateShare < 0.5;
  // A reference, currency or debit/credit marker is never the column of dates.
  return profile.dateShare < 0.6;
}

// A type header such as "Tipo de movimento" can initially look like a description.
function placeTypeColumn(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, taken: Set<number>, marker?: number) {
  const lone = columns.amount === undefined ? loneMoneyColumn(columns) : undefined;
  const amount = lone !== undefined && namesBothDirections(cellText(grid[headerRowIndex]?.[lone])) ? lone : columns.amount;
  const type = findTypeColumn(grid, headerRowIndex, { ...columns, amount }, marker);
  if (typeof type === 'number') {
    if (columns.description === type) delete columns.description;
    columns.direction = type;
    taken.add(type);
  }
  placeCombinedColumn(grid, headerRowIndex, columns, typeof type === 'number');
  return type;
}

/**
 * Of two number columns, which is the amount and which the running balance: the balance moves by the
 * amount from one row to the next (in date order, or newest first). Undefined when neither does.
 */
function runningBalancePair(rows: StatementGrid, first: number, second: number, language?: string): undefined | { amount: number; balance: number } {
  const decimalSeparator = inferCellDecimalSeparator(rows.flatMap((row) => [row[first] ?? '', row[second] ?? '']), language);
  const read = (index: number) => rows.map((row) => parseAmountCell(row[index] ?? '', decimalSeparator));
  const matches = (amounts: (number | undefined)[], balances: (number | undefined)[]) => {
    let hits = 0;
    for (let i = 1; i < rows.length; i++) {
      const [amount, previousAmount, balance, previous] = [amounts[i], amounts[i - 1], balances[i], balances[i - 1]];
      if (amount === undefined || previousAmount === undefined || balance === undefined || previous === undefined) continue;
      if (Math.abs(balance - previous - amount) < 0.005 || Math.abs(previous - balance - previousAmount) < 0.005) hits++;
    }
    return rows.length > 1 && hits / (rows.length - 1) >= 0.6;
  };
  const [a, b] = [read(first), read(second)];
  if (matches(a, b)) return { amount: first, balance: second };
  if (matches(b, a)) return { amount: second, balance: first };
  return undefined;
}

/** One column named for both money out and money in ("Débito/Crédito"). */
const namesBothDirections = (header: string) => headerScore(header, 'debit') > 0 && headerScore(header, 'credit') > 0;

/**
 * Makes the one money column, when it is named for both directions, the signed amount if one of its
 * transactions has a minus or brackets, or a marker column signs them. Left as money out otherwise,
 * a plus or a word beside an amount still says its sign (`readAmount`).
 */
function placeCombinedColumn(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, marked: boolean) {
  const index = columns.amount === undefined ? loneMoneyColumn(columns) : undefined;
  if (index === undefined || !namesBothDirections(cellText(grid[headerRowIndex]?.[index]))) return;
  const signed = marked || dataRows(grid, headerRowIndex).some((row) => isDateLike(row[columns.date ?? -1] ?? '') && isNumericCell(row[index] ?? '') && writtenNegative(row[index] ?? ''));
  if (!signed) return;
  delete columns.debit;
  delete columns.credit;
  columns.amount = index;
}

/**
 * Makes a lone debit or credit column the signed amount when the balance beside it moves by the
 * signs as written: "-10,00" out, then an unsigned "1.500,00" in. Those signs must explain the file
 * better, in one row order for all of it, than reading every amount as what the column is named for,
 * and than reading a minus as a reversal ("Débito -10,00" is money back). Most amounts must have a
 * minus too: beside a balance that is what a card owes, an unsigned purchase moves it as money in
 * would. Otherwise, or with no balance to say so, the column keeps its name.
 */
function placeSignedLoneColumn(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, language?: string) {
  const index = columns.amount === undefined ? loneMoneyColumn(columns) : undefined;
  const { balance, date } = columns;
  if (index === undefined || balance === undefined || date === undefined) return;
  const rows = dataRows(grid, headerRowIndex).filter((row) => isDateLike(row[date] ?? '') && isNumericCell(row[index] ?? ''));
  const decimalSeparator = inferCellDecimalSeparator(rows.flatMap((row) => [row[index] ?? '', row[balance] ?? '']), language);
  const amounts = rows.map((row) => readAmountCell(row[index] ?? '', decimalSeparator));
  const [out, into] = [amounts.filter((reading) => reading && reading.amount < 0).length, amounts.filter((reading) => reading && reading.amount > 0).length];
  if (into === 0 || out <= into) return;
  const balances = rows.map((row) => parseAmountCell(row[balance] ?? '', decimalSeparator));
  const named = columns.credit === undefined ? -1 : 1;
  const signed = balanceSteps(amounts.map((reading) => reading?.amount), balances);
  const asNamed = balanceSteps(amounts.map((reading) => reading && (reading.stated === 'word' ? reading.amount : named * Math.abs(reading.amount))), balances);
  const reversed = balanceSteps(amounts.map((reading) => reading && (reading.stated === 'word' ? reading.amount : -reading.amount)), balances);
  if (signed / Math.max(1, rows.length - 1) < 0.6 || signed <= Math.max(asNamed, reversed)) return;
  delete columns.debit;
  delete columns.credit;
  columns.amount = index;
}

/** How many steps from row to row the balance moves by the amount, in the better of the two row orders. */
function balanceSteps(amounts: (number | undefined)[], balances: (number | undefined)[]): number {
  let [oldestFirst, newestFirst] = [0, 0];
  for (let i = 1; i < amounts.length; i++) {
    const [amount, previousAmount, balance, previous] = [amounts[i], amounts[i - 1], balances[i], balances[i - 1]];
    if (balance === undefined || previous === undefined) continue;
    if (amount !== undefined && Math.abs(balance - previous - amount) < 0.005) oldestFirst++;
    if (previousAmount !== undefined && Math.abs(previous - balance - previousAmount) < 0.005) newestFirst++;
  }
  return Math.max(oldestFirst, newestFirst);
}

/** The first unused column whose sample holds only debit and credit markers ("D"/"C"). */
function markerColumn(profiles: StatementColumnProfile[], taken: ReadonlySet<number>): number | undefined {
  return profiles.find(({ distinctValues, index }) => !taken.has(index) && distinctValues?.every((value) => directionOf(value) !== undefined))?.index;
}

/** The only one of the debit and credit columns, when the other is missing. */
function loneMoneyColumn({ credit, debit }: Partial<StatementColumns>): number | undefined {
  return debit === undefined ? credit : credit === undefined ? debit : undefined;
}

/**
 * Columns found by their names, checked against what their values look like, with the formats read
 * from the values. Undefined fields are the ones the names did not settle; `isMappingComplete` says
 * whether the rest is enough to import.
 */
/**
 * A guess (the model's) checked against what the values show: a field whose column holds the wrong
 * kind of value is dropped, a column claimed twice keeps its first field, a single amount column
 * wins over debit and credit, and what is left missing is taken from `fallback`.
 */
export function isMappingComplete(columns: Partial<StatementColumns>): columns is StatementColumns {
  return columns.date !== undefined && columns.description !== undefined && (columns.amount !== undefined || columns.debit !== undefined || columns.credit !== undefined);
}

export function reconcileColumns(grid: StatementGrid, headerRowIndex: number, guess: Partial<StatementColumns>, fallback: Partial<StatementColumns>, language?: string): Partial<StatementColumns> {
  const profiles = profileColumns(grid, headerRowIndex);
  const order: StatementColumnField[] = ['date', 'amount', 'debit', 'credit', 'description', 'balance', 'currency', 'direction', 'reference'];
  const taken = new Set<number>();
  const columns: Partial<StatementColumns> = {};
  const place = (field: StatementColumnField, index: number | undefined) => {
    const profile = index === undefined ? undefined : profiles[index];
    if (!profile || taken.has(profile.index) || !fitsKind(profile, field)) return;
    columns[field] = profile.index;
    taken.add(profile.index);
  };
  for (const field of order) place(field, guess[field]);
  if (columns.amount !== undefined) { delete columns.debit; delete columns.credit; }
  // Money in alone, or money out alone, holding both signs is the signed amount.
  const lone = loneMoneyColumn(columns);
  if (columns.amount === undefined && lone !== undefined && (profiles[lone]?.negativeShare ?? 0) > 0) {
    delete columns.debit;
    delete columns.credit;
    columns.amount = lone;
  }
  // The guess's money columns stand together; only when it named none are the fallback's taken.
  const guessedMoney = columns.amount !== undefined || columns.debit !== undefined || columns.credit !== undefined;
  for (const field of order) {
    const isMoney = field === 'amount' || field === 'debit' || field === 'credit';
    if (columns[field] === undefined && !(isMoney && guessedMoney)) place(field, fallback[field]);
  }
  fillColumnsByValues(grid, headerRowIndex, profiles, columns, taken, language);
  placeTypeColumn(grid, headerRowIndex, columns, taken, columns.direction);
  fillDescriptionByValues(grid, headerRowIndex, profiles, columns, taken);
  return columns;
}

/** `language` decides the decimal separator when the values do not (`inferDecimalSeparator`). */
export function matchStatementColumns(grid: StatementGrid, headerRowIndex: number, language?: string) {
  const profiles = profileColumns(grid, headerRowIndex);
  const taken = new Set<number>();
  const columns: Partial<StatementColumns> = {};
  const ties = new Set<string>();
  const fields: (keyof typeof HEADER_NAMES)[] = ['date', 'debit', 'credit', 'amount', 'balance', 'currency', 'reference', 'description'];
  for (const field of fields) {
    let best: undefined | { index: number; score: number };
    for (const profile of profiles) {
      if (taken.has(profile.index) || !fitsKind(profile, field)) continue;
      const score = headerScore(profile.header, field);
      if (score <= 0) continue;
      if (!best || score > best.score) {
        best = { index: profile.index, score };
        ties.delete(field);
      } else if (score === best.score) ties.add(field);
    }
    if (best) { columns[field] = best.index; taken.add(best.index); }
  }
  if (columns.debit !== undefined && columns.credit !== undefined) {
    // "Valor" beside "Débito"/"Crédito" is usually the balance or a value date.
    delete columns.amount;
  } else if (columns.amount !== undefined) {
    // A lone name like "Depot" can be a portfolio number in German or a deposit in French.
    delete columns.credit;
    delete columns.debit;
  }
  fillColumnsByValues(grid, headerRowIndex, profiles, columns, taken, language);
  const direction = placeTypeColumn(grid, headerRowIndex, columns, taken, markerColumn(profiles, taken));
  fillDescriptionByValues(grid, headerRowIndex, profiles, columns, taken);
  placeSignedLoneColumn(grid, headerRowIndex, columns, language);
  // An incomplete mapping opens the column pickers and prevents importing unsigned amounts as income.
  const ambiguousDirection = direction === 'unclear';
  if (ambiguousDirection) ties.add('amount');
  // A second equally plausible column needs a choice, not a tie-break by file order.
  // Leave both halves of a split amount open so a partial choice cannot drop money in or out.
  if (ties.has('debit') || ties.has('credit')) {
    ties.add('debit');
    ties.add('credit');
    ties.add('amount');
    ties.add('direction');
  }
  // With two equally named amounts, keep the known direction beside the empty amount picker.
  const settled: Partial<StatementColumns> = Object.fromEntries(Object.entries(columns).filter(([field]) => !ties.has(field)));
  const competingDates = settled.date === undefined && profiles.filter((profile) => profile.dateShare >= 0.9).length > 1;
  return { ambiguousDirection, columns: settled, needsChoice: ambiguousDirection || competingDates || (ties.size > 0 && !isMappingComplete(settled)) };
}

export function suggestColumnsByName(grid: StatementGrid, headerRowIndex: number, language?: string): Partial<StatementColumns> {
  return matchStatementColumns(grid, headerRowIndex, language).columns;
}

/** Date format and decimal separator read from the values of the mapped columns. */
export function inferFormats(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, language?: string) {
  const rows = dataRows(grid, headerRowIndex);
  const values = (index: number | undefined) => (index === undefined ? [] : rows.map((row) => row[index] ?? '').filter((value) => value !== ''));
  const dates = inferDateFormat(values(columns.date).map(cellText));
  const amounts = [...values(columns.amount), ...values(columns.debit), ...values(columns.credit), ...values(columns.balance)];
  // Only warn when the language fallback matters. Whole numbers have the same value either way.
  const numbers = amounts.filter((cell) => typeof cell === 'string').map(bareNumber);
  const ambiguousDecimalSeparator = detectDecimalSeparator(numbers) === null && numbers.some((text) => {
    if (!/[.,]/.test(text)) return false;
    const dot = parseDecimal(text, { decimalSeparator: '.' });
    const comma = parseDecimal(text, { decimalSeparator: ',' });
    return dot !== null && comma !== null && dot !== comma;
  });
  return { ambiguousDateFormat: dates.ambiguous, ambiguousDecimalSeparator, dateFormat: dates.format, decimalSeparator: inferCellDecimalSeparator(amounts, language) };
}

// ---------------------------------------------------------------------------------------------
// Applying a mapping
// ---------------------------------------------------------------------------------------------

/**
 * The file's transactions under `mapping`. A row with neither a date nor an amount is not a
 * transaction and is passed over. A dated row whose amount cell holds something unreadable ("n/a")
 * is listed wherever it stands: it can be a transaction. Other incomplete rows past the last
 * transaction (an undated total, a closing balance with no amount) are the footer.
 * `invertAmounts` turns every amount round except one whose debit, credit or type word states its direction.
 */
export function applyStatementMapping(grid: StatementGrid, mapping: StatementMapping): AppliedStatement {
  const { columns } = mapping;
  const rows: StatementRow[] = [];
  const incomplete: { listed: boolean; reason: string; row: number }[] = [];
  // The reference identifies a line only when every transaction has one and no two share it.
  const referenceColumn = columns.reference;
  const references = referenceColumn === undefined ? undefined : grid.slice(mapping.headerRowIndex + 1)
    .filter((row) => parseStatementDate(cellText(row[columns.date]), mapping.dateFormat))
    .map((row) => cellText(row[referenceColumn]));
  const referencesUnique = references !== undefined && references.length > 0 && references.every(Boolean) && new Set(references).size === references.length;
  const lineId = lineIds();
  const categoryId = lineIds();
  const priorSigns: { fingerprint: string; identity: transactionImport.SharedImportIdentity }[] = [];
  const headers = grid[mapping.headerRowIndex];
  // Before "Beschreibung" was recognised, the longer category often stood in for it.
  const category = normalizeHeader(cellText(headers?.[columns.description])) === 'beschreibung'
    ? headers?.findIndex((header) => normalizeHeader(cellText(header)) === 'kategorie')
    : undefined;
  const amountColumns = columns.amount === undefined ? [columns.debit, columns.credit] : [columns.amount];
  const lone = columns.amount === undefined ? loneMoneyColumn(columns) : undefined;
  const combined = lone !== undefined && namesBothDirections(cellText(grid[mapping.headerRowIndex]?.[lone]));
  const sign: SignSource = { combined, type: typeReading(grid, mapping) };
  // Only small numbers may be a count of the rows; one id that is not shows the column is the bank's.
  // A summary row says nothing of it: its id has no digit (`TOTAL`, `-`), or it has no amount.
  const ids = referenceColumn === undefined ? [] : grid.slice(mapping.headerRowIndex + 1)
    .filter((cells) => parseStatementDate(cellText(cells[columns.date]), mapping.dateFormat) && readAmount((column) => (column === undefined ? '' : cells[column] ?? ''), mapping, sign) !== undefined)
    .map((cells) => cellText(cells[referenceColumn]))
    .filter((id) => /\d/.test(id));
  const mayBeCount = ids.length > 0 && ids.every(isSmallNumber);
  let lastTransactionRow = 0;

  for (const [index, cells] of grid.entries()) {
    if (index <= mapping.headerRowIndex || cells.every((cell) => cell === '')) continue;
    const cell = (column: number | undefined) => (column === undefined ? '' : cells[column] ?? '');
    const date = parseStatementDate(cellText(cell(columns.date)), mapping.dateFormat);
    const amount = readAmount(cell, mapping, sign);
    const sourceRow = index + 1;
    if (date && (amount !== undefined || amountColumns.some((column) => isNumericCell(cell(column))))) lastTransactionRow = sourceRow;
    if (!date && amount === undefined) continue;
    if (!date || amount === undefined) {
      const listed = date !== undefined && amountColumns.some((column) => !isAmountPlaceholder(cell(column)));
      incomplete.push({ listed, reason: !date ? 'Unreadable date' : 'Unreadable amount', row: sourceRow });
      continue;
    }
    const describe = (index: number, signed: number) => cellText(cell(index)).replace(/\s+/g, ' ').trim() || (signed < 0 ? 'Payment' : 'Deposit');
    const description = describe(columns.description, amount);
    const currencyCell = cellText(cell(columns.currency)).toUpperCase();
    const reference = referencesUnique ? cellText(cell(columns.reference)) : '';
    const fingerprint = fingerprintOf(date, amount, description);
    const referenceId = reference ? `ref:${reference.slice(0, 200)}` : undefined;
    const ownId = lineId(fingerprint);
    let sharedIdentity: transactionImport.SharedImportIdentity | undefined;
    if (!referenceId || mayBeCount) {
      sharedIdentity = { basis: 'line', id: `line:${hashOf(fingerprint)}`, ...(referenceId ? { numberId: referenceId } : {}), ownId };
      if (sign.type === 'words' && amount !== 0) {
        priorSigns.push({ fingerprint: fingerprintOf(date, -amount, describe(columns.description, -amount)), identity: sharedIdentity });
      }
      if (category !== undefined && category >= 0) {
        const previousAmount = parseAmountCell(cell(columns.amount), mapping.decimalSeparator) ?? amount;
        const previousId = categoryId(fingerprintOf(date, previousAmount, describe(category, previousAmount)));
        if (previousId !== ownId) sharedIdentity.formerIds = [previousId];
      }
    }
    rows.push({
      amount,
      currency: /^[A-Z]{3}$/.test(currencyCell) ? currencyCell : undefined,
      date,
      description: description.slice(0, 500),
      internalTransactionId: referenceId ?? ownId,
      ...(sharedIdentity ? { sharedIdentity } : {}),
      sourceRow,
    });
  }

  // The old reader treated every unsigned amount as money in (or out with invertAmounts).
  // Count exact matches first. A payment and a refund of the same amount were two deposits,
  // so only the second deposit can now be the payment.
  for (const { fingerprint, identity } of priorSigns) {
    (identity.formerIds ??= []).push(lineId(fingerprint));
  }

  const invalid = incomplete.filter(({ listed, row }) => listed || row <= lastTransactionRow).map(({ reason, row }) => ({ reason, row }));
  return { invalid, rows };
}

const fingerprintOf = (date: Date, amount: number, description: string) => `${date.toISOString().slice(0, 10)}|${amount.toFixed(2)}|${description.toLowerCase()}`;

/** Ids of lines by what they say, in the file's order: each line that says the same gets its own. */
function lineIds(): (fingerprint: string) => string {
  const occurrences = new Map<string, number>();
  return (fingerprint) => {
    const occurrence = occurrences.get(fingerprint) ?? 0;
    occurrences.set(fingerprint, occurrence + 1);
    return `stmt:${hashOf(`${fingerprint}|${occurrence}`)}`;
  };
}

const hashOf = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 32);

/** A blank or a single dash states no amount: an unused debit or credit column, or a closing line. */
function isAmountPlaceholder(cell: StatementCell): boolean {
  return typeof cell === 'string' && /^[–—-]?$/.test(cell.trim());
}

/** What else signs an amount, decided once for the file. */
interface SignSource {
  /** One column for both directions. */
  combined: boolean;
  type: TypeReading;
}

/**
 * How the direction column signs the amounts. `markers`: a debit or credit marker says each sign,
 * whatever the amount has. `words`: a type ("Expense") signs an amount written without one; no known
 * type, no sign, so the row is not read. `written`: the amounts state their signs, and the types
 * only repeat them.
 */
type TypeReading = 'markers' | 'words' | 'written';

function readAmount(cell: (column: number | undefined) => StatementCell, mapping: StatementMapping, { combined, type }: SignSource): number | undefined {
  const { columns, decimalSeparator, invertAmounts } = mapping;
  const turn = (amount: number) => transactionImport.roundAmount(invertAmounts ? -amount : amount);
  if (columns.amount !== undefined) {
    const reading = readAmountCell(cell(columns.amount), decimalSeparator);
    if (!reading) return undefined;
    if (type === 'words' && reading.stated === undefined) {
      const direction = typeDirection(cellText(cell(columns.direction)));
      return direction === undefined ? undefined : transactionImport.roundAmount(reading.amount * direction);
    }
    const direction = columns.direction === undefined || type !== 'markers' ? undefined : directionOf(cellText(cell(columns.direction)));
    if (direction !== undefined) return turn(Math.abs(reading.amount) * direction);
    return reading.stated === 'word' ? transactionImport.roundAmount(reading.amount) : turn(reading.amount);
  }
  const debitCell = cell(columns.debit);
  const creditCell = cell(columns.credit);
  const debit = readAmountCell(debitCell, decimalSeparator);
  const credit = readAmountCell(creditCell, decimalSeparator);
  if (debit === undefined && credit === undefined) return undefined;
  if ((debit === undefined && !isAmountPlaceholder(debitCell)) || (credit === undefined && !isAmountPlaceholder(creditCell))) return undefined;
  // The one cell with money in it: a blank or a zero is the other column unused.
  const lone = !credit?.amount ? debit : !debit?.amount ? credit : undefined;
  // A word beside that amount says its direction, whatever its column is called.
  if (lone?.stated === 'word') return transactionImport.roundAmount(lone.amount);
  if (combined && lone?.stated) return turn(lone.amount);
  return turn(Math.abs(credit?.amount ?? 0) - Math.abs(debit?.amount ?? 0));
}

function typeReading(grid: StatementGrid, { columns, headerRowIndex }: StatementMapping): TypeReading {
  const { amount, date, direction } = columns;
  if (amount === undefined || direction === undefined) return 'markers';
  const rows = transactionRows(grid, headerRowIndex, date, amount);
  if (rows.every((row) => directionOf(cellText(row[direction])) !== undefined)) return 'markers';
  return amountsAreSigned(rows, amount, direction) ? 'written' : 'words';
}

/** The first rows as one letter per cell (D date, N number, T text, _ empty): their shape without their content. */
export function statementRowShapes(grid: StatementGrid, count = 15): string[] {
  return grid.slice(0, count).map((row) => row.map((cell) => (cell === '' ? '_' : isDateLike(cell) ? 'D' : isNumericCell(cell) ? 'N' : 'T')).join(''));
}

/**
 * What the column-mapping model is shown for a file: each column's profile and the shape of the
 * first rows, never a value from the file (`requestStatementMapping`).
 */
export function statementMappingPromptInput(grid: StatementGrid, headerRowIndex: number): { columns: StatementColumnProfile[]; rowShapes: string[] } {
  return { columns: profileColumns(grid, headerRowIndex), rowShapes: statementRowShapes(grid) };
}
