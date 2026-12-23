import {
  ANALYTICS_IMPORT_ROW_FAILURE_CLASSES,
  type AnalyticsImportFailureReason,
  type AnalyticsImportFormat,
  type AnalyticsImportRowFailureClass,
  type AnalyticsImportRowRange,
  analyticsImportRowRange,
  csv,
} from '@wondermoney/shared';
import type { Logger } from 'pino';
import { ZodError } from 'zod';

import { CsvLimitError, CsvObjectSizeError, SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { isDatabaseError } from '@utils/database-error';
import defaultLogger from '@utils/logger';
import { isNetworkFailure } from '@utils/network-failure';

/**
 * Why imports fail, for the logs and for `import_committed`: a class from the analytics catalogue's
 * fixed lists, worked out here from the error's type and code. Nothing of the error itself is
 * passed on, since its message, and a database error's detail, can quote the file or a row.
 *
 * None of this can fail an import or a sweep: a log that cannot be written is dropped.
 */

/** How many rows an import did not write and mostly why, as `import_committed` carries it. */
export interface ImportFailureSummary {
  failed_rows: AnalyticsImportRowRange;
  failure_class: AnalyticsImportRowFailureClass;
}

/** One of `error` (classed here) and `reason` (already known). */
export interface ImportReadFailure extends ImportSource {
  error?: unknown;
  reason?: AnalyticsImportFailureReason;
}

/** Which import a log line is about: its format, and an id of the server's own to find its other lines. */
interface ImportSource {
  correlationId?: string;
  format: AnalyticsImportFormat;
  importSessionId?: number;
  kind: 'portfolio' | 'transactions';
}

/** The codes the file readers state (`packages/shared/lib/import`, the statement adapter, the PDF reader). */
const READ_FAILURE_BY_CODE: ReadonlyMap<unknown, AnalyticsImportFailureReason> = new Map([
  ['columns_not_found', 'columns_not_found'],
  ['doctype', 'unsupported_file'],
  ['extraction_failed', 'extraction_failed'],
  ['mixed_number_formats', 'mixed_number_formats'],
  ['no_rows', 'empty_file'],
  ['not_camt053', 'unsupported_file'],
  ['not_ofx', 'unsupported_file'],
  ['not_qif', 'unsupported_file'],
  ['too_large', 'size_limit'],
  ['too_many_pages', 'too_many_pages'],
  ['unreadable', 'unreadable'],
]);

const READ_FAILURE_BY_LIMIT = { columns: 'too_many_columns', rows: 'too_many_rows', size: 'size_limit' } as const;

const MAX_CAUSE_DEPTH = 4;

/** Why a file could not be read. A reader that only says `unreadable` is asked for its cause. */
export function importReadFailureReason(error: unknown, fallback: AnalyticsImportFailureReason = 'unknown'): AnalyticsImportFailureReason {
  let reason = fallback;
  let current = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current && typeof current === 'object'; depth += 1) {
    if (current instanceof CsvLimitError) return READ_FAILURE_BY_LIMIT[current.limit];
    if (current instanceof CsvObjectSizeError) return 'size_limit';
    if (current instanceof csv.UnsupportedSpreadsheetError) return 'unsupported_file';
    if (current instanceof SpreadsheetBusyError) return 'rate_limited';
    if (isDatabaseError(current)) return 'server_error';
    // An AWS SDK error, or no connection to the store.
    if ('$metadata' in current || isNetworkFailure(current)) return 'storage';
    const { cause, code } = current as { cause?: unknown; code?: unknown };
    const stated = READ_FAILURE_BY_CODE.get(code);
    if (stated !== undefined && stated !== 'unreadable') return stated;
    // `CSV_…` is csv-parse's own.
    if (stated === 'unreadable' || (typeof code === 'string' && code.startsWith('CSV_'))) reason = 'unreadable';
    current = cause;
  }
  return reason;
}

/** The field a row was refused for, as the statement and PDF row checks name it. */
const ROW_FAILURE_BY_FIELD: ReadonlyMap<string, AnalyticsImportRowFailureClass> = new Map([
  ['amount', 'invalid_amount'],
  ['currency', 'invalid_currency'],
  ['date', 'invalid_date'],
  ['description', 'invalid_value'],
  ['descriptionDirty', 'invalid_value'],
  ['internalTransactionId', 'invalid_value'],
  ['notes', 'invalid_value'],
  ['row', 'invalid_value'],
  ['settlementAmount', 'invalid_amount'],
  ['settlementCurrency', 'invalid_currency'],
  ['transactionDate', 'invalid_date'],
  ['transactionMerchant', 'invalid_value'],
  ['transactionType', 'invalid_type'],
]);

/**
 * The importers' own sentences for a refused row, by how they start. A row stores only its sentence,
 * so this is what is left to class it by later; whatever value follows is never read. First match wins.
 */
const ROW_FAILURE_BY_SENTENCE: readonly (readonly [RegExp, AnalyticsImportRowFailureClass])[] = [
  [/^(?:Unreadable date|Invalid date|Invalid transactionDate|Missing required transactionDate|Missing acquisition date|Acquisition date is in the future|Date cannot be before)/, 'invalid_date'],
  [/^(?:Unreadable amount|Invalid number|invalid mapped number|mapped number is empty|Invalid quantity|Invalid unitPrice|Invalid derived unitPrice|Missing required quantity|Missing required average cost|Quantity must be|Cost must be)/, 'invalid_amount'],
  [/^(?:Unknown currency|Currency not found|Original currency not found|Fee currency not found|Invalid settlementCurrency|Missing required currency|Amount currency differs)/, 'invalid_currency'],
  [/^(?:Invalid transaction type|Unknown transaction type|TransactionType not found|Financial transaction type not found|Unable to derive transaction type)/, 'invalid_type'],
  [/^(?:Missing account|No account to import into)/, 'missing_account'],
  [/^(?:Missing financial asset|Missing required asset identity)/, 'missing_asset'],
  [/^Sell quantity exceeds/, 'exceeds_holdings'],
  [/^A transaction with this identity already exists/, 'constraint'],
  [/^Missing /, 'missing_value'],
];

/**
 * What a row the database refused keeps and shows the person, instead of the database's own message,
 * which can quote the row or the query. A later job of the same import classes the row by it.
 */
const DATABASE_REFUSAL_SENTENCES = {
  constraint: 'This line breaks a rule for saved transactions',
  database: 'This line could not be saved',
  invalid_value: 'This line has a value that cannot be saved',
} as const;

function databaseRefusalClass(error: unknown): keyof typeof DATABASE_REFUSAL_SENTENCES {
  // The SQLSTATE's class alone: 23 a constraint, 22 a value its column does not take.
  const { code } = error as { code?: unknown };
  if (typeof code !== 'string') return 'database';
  return code.startsWith('23') ? 'constraint' : code.startsWith('22') ? 'invalid_value' : 'database';
}

/** The fixed sentence for a row the database refused with `error`. */
export function databaseRefusalSentence(error: unknown): string {
  return DATABASE_REFUSAL_SENTENCES[databaseRefusalClass(error)];
}

/** Why one row was refused: from the error itself, or from the sentence a stored row keeps. */
export function importRowFailureClass(error: unknown): AnalyticsImportRowFailureClass {
  if (isDatabaseError(error)) return databaseRefusalClass(error);
  if (error instanceof ZodError) return ROW_FAILURE_BY_FIELD.get(String(error.issues[0]?.path[0])) ?? 'invalid_value';
  const sentence = error instanceof Error ? error.message : error;
  if (typeof sentence !== 'string') return 'unknown';
  for (const value of ['constraint', 'database', 'invalid_value'] as const) if (sentence === DATABASE_REFUSAL_SENTENCES[value]) return value;
  const bySentence = ROW_FAILURE_BY_SENTENCE.find(([pattern]) => pattern.test(sentence));
  if (bySentence) return bySentence[1];
  // "settlementCurrency: Too small…", as the row checks join their issues.
  const field = /^([A-Z]+)(?:\.[\w.]+)?: /i.exec(sentence)?.[1];
  return (field === undefined ? undefined : ROW_FAILURE_BY_FIELD.get(field)) ?? 'unknown';
}

/** The refused rows as a range and their commonest class; `stoppedFor` is why the whole import stopped, whatever its rows say. */
export function summarizeImportFailures(classes: readonly AnalyticsImportRowFailureClass[], { count = classes.length, stoppedFor }: { count?: number; stoppedFor?: AnalyticsImportRowFailureClass } = {}): ImportFailureSummary {
  const counts = new Map<AnalyticsImportRowFailureClass, number>();
  for (const value of classes) counts.set(value, (counts.get(value) ?? 0) + 1);
  let main: AnalyticsImportRowFailureClass = 'unknown';
  let most = 0;
  // In the catalogue's order, so a tie always gives the same one.
  for (const value of ANALYTICS_IMPORT_ROW_FAILURE_CLASSES) {
    const rows = counts.get(value) ?? 0;
    if (rows <= most) continue;
    main = value;
    most = rows;
  }
  return { failed_rows: analyticsImportRowRange(count), failure_class: stoppedFor ?? main };
}

/** Sessions by format and status. */
export class ImportSessionCounts {
  private readonly counts = new Map<string, { count: number; format: AnalyticsImportFormat; status: string }>();

  add(format: AnalyticsImportFormat, status: string): void {
    const key = `${format}:${status}`;
    const entry = this.counts.get(key) ?? { count: 0, format, status };
    entry.count += 1;
    this.counts.set(key, entry);
  }

  list(): { count: number; format: AnalyticsImportFormat; status: string }[] {
    return [...this.counts.values()];
  }
}

function quietly(write: () => void): void {
  try {
    write();
  } catch { // no-excuse-ok: catch -- a diagnostic must never fail the import or sweep it describes
  }
}

/** A file could not be read. */
export function logImportReadFailure({ correlationId, error, format, importSessionId, kind, reason }: ImportReadFailure): void {
  quietly(() => {
    defaultLogger.warn({ correlationId, failureClass: reason ?? importReadFailureReason(error), format, importSessionId, kind }, 'Import file could not be read');
  });
}

/** A commit ended without writing every row it should have; `imported` says whether it wrote any. */
export function logImportNotCommitted({ correlationId, failed_rows, failure_class, format, imported, importSessionId, kind }: ImportFailureSummary & ImportSource & { imported: boolean }): void {
  quietly(() => {
    defaultLogger.warn({ correlationId, failedRows: failed_rows, failureClass: failure_class, format, importSessionId, kind, outcome: imported ? 'partial' : 'failed' }, 'Import commit did not write every row');
  });
}

/** One line per format and last status of the uncommitted imports a sweep deleted. */
export function logUncommittedImportsDeleted(counts: ImportSessionCounts, kind: ImportSource['kind'], logger: Pick<Logger, 'info'> = defaultLogger): void {
  for (const { count, format, status } of counts.list()) {
    quietly(() => { logger.info({ count, format, kind, status }, 'Uncommitted imports deleted'); });
  }
}
