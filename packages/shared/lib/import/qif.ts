import type { DecimalSeparator } from '../decimal';

import { fileDecimalSeparator, parseImportAmount } from './amount';
import { classifyDate, type DateOrder, parseOrderedDate, resolveDateOrder } from './date-order';
import type { ImportAdapter, ImportParseResult, ImportSourceAccount, ImportWarning, NormalizedImportRow, ParsedImportRow } from './types';

/**
 * QIF (Quicken Interchange Format) statement reader, for the staged import session.
 *
 * QIF is a line-oriented text format. A `!Type:` line names the list that follows (`Bank`, `CCard`,
 * `Cash`, `Oth A`, `Oth L`), each record is a run of one-letter fields ended by `^`, and the fields
 * read here are `D` (date), `T`/`U` (amount), `P` (payee), `M` (memo), `L` (category or, in
 * brackets, the other account of a transfer) and `N` (check number). Amounts are signed as the file
 * writes them: negative is money leaving the account, for every list type.
 *
 * A record's `S`/`E`/`$` split lines keep the record's own total (`T`); the breakdown is appended to
 * the description, so the row imports as one transaction with the amount the file states.
 *
 * ## Dates
 *
 * QIF has no standard date format: a file may write `1/15/2026`, `15/01/2026`, `1/15/26` or
 * Quicken's `1/15'26`. The reader looks at every date in the file: a first part above 12 makes the
 * file day-first, a second part above 12 makes it month-first. When every date is ambiguous (both
 * parts 12 or less) the file cannot say, so the adapter reads them day-first and reports
 * `date_order_ambiguous`; the session asks the person, and reads the file again with `dateOrder`.
 * Two-digit years are 2000-2049 for 00-49 and 1950-1999 for 50-99.
 *
 * ## Accounts
 *
 * A file with no `!Account` block is for the one account the import was started on. An `!Account`
 * header is followed by one account (a name in `N`) or, as Quicken exports them, a list. The
 * transactions after it belong to the last one named; some programs write them with no `!Type:`
 * header, so the first record after an account with a date and an amount ends the list. A record of
 * the list that is neither is kept as an unreadable row. A file with transactions for more than one
 * account asks for a mapping.
 */

/** How a QIF date whose day and month are both 12 or less reads (`date-order.ts`). */
export type QifDateOrder = DateOrder;

export interface QifAdapterOptions {
  /** How an ambiguous date reads. Absent, the file's own dates decide, and the reader asks. */
  dateOrder?: QifDateOrder;
}

/** The file is not a QIF document at all. */
export class QifUnreadableError extends Error {
  constructor(readonly code: 'not_qif' | 'unreadable' = 'unreadable') {
    super(code === 'not_qif' ? 'This file is not a QIF document' : 'Could not read the QIF file');
    this.name = 'QifUnreadableError';
  }
}

/** Whether the bytes look like a QIF document: a `!Type:`, `!Account` or `!Option:` header line. */
export function isQifFile(input: Uint8Array): boolean {
  const bytes = input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? input.subarray(3) : input;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  return /^[ \t]*!(?:Type|Option|Clear)[ \t]*:/im.test(head) || /^[ \t]*!Account[ \t]*$/im.test(head);
}

export const qifImportAdapter: ImportAdapter<QifAdapterOptions> = {
  format: 'qif',
  async parse(input, options) {
    const text = decodeQif(input);
    const { groups, sawHeader, warnings } = scan(text);
    // An account list names accounts the file has no transactions for: those need no mapping.
    const used = groups.filter((group) => group.records.length > 0);
    if (!sawHeader && used.length === 0) throw new QifUnreadableError('not_qif');
    return buildResult(used, warnings, options);
  },
};

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

/** QIF is ASCII or a Windows code page; a file that is valid UTF-8 is read as UTF-8. */
function decodeQif(input: Uint8Array): string {
  const bytes = input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? input.subarray(3) : input;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// ---------------------------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------------------------

interface QifSplit {
  amount?: string;
  category?: string;
  memo?: string;
}

interface QifRecord {
  address: string[];
  amount?: string;
  /** The duplicate amount field some exports write instead of `T`. */
  amountAlt?: string;
  category?: string;
  checkNumber?: string;
  cleared?: string;
  date?: string;
  /** The line in the file the record starts on, 1-based. */
  line: number;
  memo?: string;
  payee?: string;
  splits: QifSplit[];
}

interface QifGroup {
  accountType?: string;
  label: string;
  records: QifRecord[];
}

/** The `!Type:` lists that hold transactions; every other list (categories, memorised, prices) is skipped. */
const TRANSACTION_LISTS: ReadonlySet<string> = new Set(['bank', 'cash', 'ccard', 'oth a', 'oth l']);

/** The types an `!Account` record states in `T`, beside those of {@link TRANSACTION_LISTS}. */
const ACCOUNT_TYPES: ReadonlySet<string> = new Set([...TRANSACTION_LISTS, 'invst', 'port', '401(k)/403(b)']);

const isAmount = (text: string | undefined) => parseImportAmount(text ?? '', '.') !== undefined || parseImportAmount(text ?? '', ',') !== undefined;

/** What a record after an `!Account` header's first one is: its fields mean one thing for an account and another for a transaction. */
function listedKind(record: QifRecord): 'account' | 'transaction' | 'unknown' {
  const dated = record.date !== undefined && classifyDate(record.date) !== 'unreadable';
  if (dated && isAmount(record.amount ?? record.amountAlt)) return 'transaction';
  if (!record.checkNumber) return 'unknown';
  if (ACCOUNT_TYPES.has(record.amount?.toLowerCase() ?? '')) return 'account';
  // An account has a name (`N`), a type (`T`), a description (`D`) and a credit limit (`L`), and nothing only a transaction has.
  const hasTransactionField =
    dated ||
    isAmount(record.amount) ||
    [record.amountAlt, record.payee, record.memo, record.cleared].some((field) => field !== undefined) ||
    (record.category !== undefined && !isAmount(record.category)) ||
    record.address.length > 0 ||
    record.splits.length > 0;
  return hasTransactionField ? 'unknown' : 'account';
}

function scan(text: string): { groups: QifGroup[]; sawHeader: boolean; warnings: ImportWarning[] } {
  const lines = text.split(/\r\n|\r|\n/);
  const groups: QifGroup[] = [];
  const byLabel = new Map<string, QifGroup>();
  const warnings: ImportWarning[] = [];
  let current: QifGroup | undefined;
  let pendingAccount: { name?: string; type?: string } | undefined;
  // 'account' is the record after an `!Account` header, 'listed' the ones after that.
  let section: 'account' | 'listed' | 'skip' | 'transactions' = 'transactions';
  let record: QifRecord | undefined;
  let split: QifSplit | undefined;
  let sawHeader = false;
  let investmentWarned = false;

  const groupFor = (name: string | undefined, accountType: string | undefined): QifGroup => {
    const label = name?.trim() || `Account ${groups.length + 1}`;
    const existing = byLabel.get(label);
    if (existing) return existing;
    const group: QifGroup = { label, records: [] };
    if (accountType) group.accountType = accountType;
    groups.push(group);
    byLabel.set(label, group);
    return group;
  };

  const finishSplit = () => {
    if (split && record) record.splits.push(split);
    split = undefined;
  };

  const finishRecord = () => {
    finishSplit();
    if (!record) return;
    const kind = section === 'listed' ? listedKind(record) : undefined;
    if (kind === 'account') {
      current = groupFor(record.checkNumber, record.amount);
      record = undefined;
      return;
    }
    if (kind === 'transaction') section = 'transactions';
    const empty =
      record.date === undefined &&
      record.amount === undefined &&
      record.amountAlt === undefined &&
      record.payee === undefined &&
      record.memo === undefined &&
      record.category === undefined &&
      record.splits.length === 0;
    if (!empty || kind === 'unknown') {
      const group = current ?? groupFor(undefined, undefined);
      current = group;
      group.records.push(record);
    }
    record = undefined;
  };

  const ensureRecord = (line: number): QifRecord => {
    record ??= { address: [], line, splits: [] };
    return record;
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (line === '') continue;
    const lineNumber = index + 1;

    if (line.startsWith('!')) {
      const header = /^!\s*([A-Za-z]+)\s*:?\s*(.*)$/.exec(line);
      const name = (header?.[1] ?? '').toLowerCase();
      const value = (header?.[2] ?? '').trim();
      if (name === 'account') {
        finishRecord();
        sawHeader = true;
        pendingAccount = {};
        section = 'account';
      } else if (name === 'type') {
        finishRecord();
        sawHeader = true;
        pendingAccount = undefined;
        const list = value.toLowerCase();
        if (TRANSACTION_LISTS.has(list)) {
          section = 'transactions';
        } else {
          section = 'skip';
          if (list === 'invst' && !investmentWarned) {
            investmentWarned = true;
            warnings.push({ code: 'investment_records_skipped', detail: value, sourceRow: lineNumber });
          }
        }
      }
      // `!Option:` and `!Clear:` only switch the exporting program's behaviour.
      continue;
    }

    if (section === 'account') {
      if (line === '^') {
        current = groupFor(pendingAccount?.name, pendingAccount?.type);
        pendingAccount = undefined;
        section = 'listed';
        continue;
      }
      const code = line[0];
      const value = line.slice(1).trim();
      if (code === 'N') pendingAccount!.name = value;
      else if (code === 'T') pendingAccount!.type = value;
      continue;
    }

    if (section === 'skip') continue;

    const code = line[0]!;
    const value = line.slice(1).trim();
    switch (code) {
      case '^':
        finishRecord();
        break;
      case 'D':
        ensureRecord(lineNumber).date = value;
        break;
      case 'T':
        ensureRecord(lineNumber).amount = value;
        break;
      case 'U':
        ensureRecord(lineNumber).amountAlt = value;
        break;
      case 'P':
        ensureRecord(lineNumber).payee = value;
        break;
      case 'M':
        ensureRecord(lineNumber).memo = value;
        break;
      case 'L':
        ensureRecord(lineNumber).category = value;
        break;
      case 'N':
        ensureRecord(lineNumber).checkNumber = value;
        break;
      case 'C':
        ensureRecord(lineNumber).cleared = value;
        break;
      case 'A':
        ensureRecord(lineNumber).address.push(value);
        break;
      case 'S':
        finishSplit();
        split = { category: value };
        ensureRecord(lineNumber);
        break;
      case 'E':
        if (split) split.memo = value;
        else if (section === 'listed') ensureRecord(lineNumber);
        break;
      case '$':
        if (split) split.amount = value;
        else if (section === 'listed') ensureRecord(lineNumber);
        break;
      default:
        // A field this reader does not use (investment fields, split percentages, an account's statement date or balance).
        if (section === 'listed') ensureRecord(lineNumber);
        break;
    }
  }
  finishRecord();
  return { groups, sawHeader, warnings };
}

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

function buildResult(groups: QifGroup[], warnings: ImportWarning[], options: QifAdapterOptions): ImportParseResult {
  const dates = groups.flatMap((group) => group.records.flatMap((record) => (record.date === undefined ? [] : [record.date])));
  const { order, warning } = resolveDateOrder(dates, options.dateOrder);
  if (warning) warnings.push(warning);

  // QIF names no decimal separator: only the file's unambiguous amounts can, and an amount nothing settles is refused.
  const decimal = fileDecimalSeparator(
    groups.flatMap((group) => group.records.flatMap((record) => [record.amount ?? record.amountAlt ?? '', ...record.splits.map((split) => split.amount ?? '')])),
    undefined
  );
  const multiple = groups.length > 1;
  const rows: ParsedImportRow[] = [];
  const sourceAccounts: ImportSourceAccount[] = [];
  for (const group of groups) {
    const occurrences = new Map<string, number>();
    const groupRows = group.records.map((record) => rowFor(record, { decimal, label: multiple ? group.label : undefined, occurrences, order }));
    rows.push(...groupRows);
    if (multiple) sourceAccounts.push({ label: group.label, rowCount: groupRows.length });
  }
  return { rows, sourceAccounts, warnings };
}

interface RowContext {
  decimal: DecimalSeparator | undefined;
  label?: string;
  occurrences: Map<string, number>;
  order: QifDateOrder;
}

function rowFor(record: QifRecord, context: RowContext): ParsedImportRow {
  const raw = {
    amount: record.amount ?? record.amountAlt ?? '',
    category: record.category ?? '',
    checkNumber: record.checkNumber ?? '',
    date: record.date ?? '',
    memo: record.memo ?? '',
    payee: record.payee ?? '',
    splits: record.splits.map((split) => ({ amount: split.amount ?? '', category: split.category ?? '', memo: split.memo ?? '' })),
  };
  const date = record.date === undefined ? undefined : parseOrderedDate(record.date, context.order);
  const amount = parseImportAmount(record.amount ?? record.amountAlt ?? '', context.decimal);
  if (!date) return { error: 'Unreadable date', raw, sourceRow: record.line };
  if (amount === undefined) return { error: 'Unreadable amount', raw, sourceRow: record.line };

  const merchant = clean(record.payee, 255);
  const category = categoryOf(record.category);
  const transferAccount = transferAccountOf(record.category);
  const splitNote = splitNoteOf(record.splits, context.decimal);
  const description = truncate(
    [clean(record.memo, 500) ?? merchant ?? category ?? (amount < 0 ? 'Payment' : 'Deposit'), splitNote].filter((part): part is string => part !== undefined).join(' — '),
    500,
  );

  // QIF states no transaction id, so every row is a fingerprint: the same file read again finds it.
  const key = `${date.toISOString().slice(0, 10)}|${amount.toFixed(2)}`;
  const occurrence = context.occurrences.get(key) ?? 0;
  context.occurrences.set(key, occurrence + 1);

  const normalized: NormalizedImportRow = {
    amount,
    date: date.toISOString(),
    description,
    externalId: `qif-fp:${key}|${occurrence}`,
    externalIdTrusted: false,
    ...(category ? { categoryLabel: category } : {}),
    ...(merchant ? { merchant } : {}),
    ...(transferAccount
      ? { transferAccountLabel: transferAccount, typeHint: amount < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN', typeIsUserSet: true }
      : {}),
    ...(context.label ? { sourceAccountLabel: context.label } : {}),
  };
  return { normalized, raw, sourceRow: record.line };
}

/** The split lines as one note for the description; the record's own total is the amount. */
function splitNoteOf(splits: QifSplit[], decimal: DecimalSeparator | undefined): string | undefined {
  const parts: string[] = [];
  for (const split of splits) {
    const amount = parseImportAmount(split.amount ?? '', decimal);
    if (amount === undefined) continue;
    parts.push(`${clean(split.category, 120) ?? clean(split.memo, 120) ?? 'Split'} ${amount.toFixed(2)}`);
  }
  return parts.length > 0 ? `Split: ${parts.join('; ')}` : undefined;
}

/** The other account of a transfer category (`L[Account]`, or `L[Account]/Class`). */
function transferAccountOf(category: string | undefined): string | undefined {
  const label = /^\s*\[([^\]]*)\]/.exec(category ?? '')?.[1]?.trim();
  return label ? label : undefined;
}

/** The file's category, without the class a `/` introduces (`Food:Groceries/Personal`). */
function categoryOf(category: string | undefined): string | undefined {
  const text = category?.trim();
  if (!text || transferAccountOf(text)) return undefined;
  return clean(text.split('/')[0], 255);
}

function clean(value: string | undefined, maxLength: number): string | undefined {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, maxLength) : undefined;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

// ---------------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------------

