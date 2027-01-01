import { csv, type transactionImport } from '@wondermoney/shared';

import { isRefusedUpload, isSpreadsheetUpload, parseSpreadsheetRows, SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import type { AiNotUsedReason } from '@service/ai/ai-availability';
import { BadRequestError, ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';

import { requestStatementMapping } from './account-statement-mapping-openai';
import type { StatementColumns, StatementMapping } from './account-statement-mapping.schema';
import { type AppliedStatement, applyStatementMapping, findHeaderRow, inferFormats, isDirectionUnclear, isMappingComplete, matchStatementColumns, readStatementGrid, reconcileColumns, type StatementGrid, statementHeaders, statementMappingPromptInput, suggestColumnsByName } from './account-statement-reader';

/**
 * Works out how to read a statement file, cheapest first:
 *
 *   the person's own mapping (a correction from the preview)
 *   → the account's bank parser, when the file is that bank's export
 *   → the column names
 *   → the model, when allowed and the household has allowance left
 *   → nothing: the preview asks the person to pick the columns
 *
 * The preview endpoint and the import worker both call this, so what the person confirmed is what
 * gets imported.
 */

export interface DetectStatementInput {
  bankName?: string;
  buffer: Buffer;
  /** The importing person's language: it settles the decimal separator when the file's amounts do not. */
  language?: string;
  mapping?: StatementMapping;
  /** Absent: column names only, no model call. */
  model?: { allowed: boolean; notUsedReason?: AiNotUsedReason; spend: () => Promise<boolean> };
}

export interface NativeBankRow {
  descriptionDirty?: string;
  internalTransactionId: string;
  /** Maybe a total under the transactions: no count of them, and no judge of whether the parser fits the file. */
  mayBeTotal?: true;
  settlementAmount: number | string | { toString: () => string };
  settlementCurrency: string;
  sharedIdentity?: transactionImport.SharedImportIdentity;
  transactionDate: Date;
  transactionMerchant: string;
  transactionType: string;
}

export interface StatementDetection {
  /** With `source` `none`: what kept the model from being asked, when it would have been. */
  aiNotUsedReason?: AiNotUsedReason;
  /** Every date could be day first or month first; `mapping.dateFormat` is the order they are read in. */
  ambiguousDateFormat: boolean;
  ambiguousDecimalSeparator?: boolean;
  /** An unsigned amount has an unknown type, or the mapping omits the column identifying expenses. */
  ambiguousDirection?: boolean;
  /** The file's transactions under `mapping`; absent when the bank parser read it. */
  applied?: AppliedStatement;
  bankName?: string;
  bankRows?: NativeBankRow[];
  headers: string[];
  /** Incomplete (missing columns) when `source` is `none`. */
  mapping?: Omit<StatementMapping, 'columns'> & { columns: Partial<StatementColumns> };
  source: StatementSource;
}

export type StatementSource = 'bank' | 'columns' | 'model' | 'none' | 'person';

/** At least this share of the rows must read cleanly for a guess to be trusted without asking. */
const MIN_VALID_SHARE = 0.8;

export async function detectStatement(input: DetectStatementInput): Promise<StatementDetection> {
  if (input.mapping) {
    const grid = await readStatementGrid(input.buffer);
    const { columns, headerRowIndex } = input.mapping;
    const { ambiguousDateFormat, ambiguousDecimalSeparator } = inferFormats(grid, headerRowIndex, columns, input.language);
    return {
      // Choosing a column is not choosing the date order: it stays in question while the dates allow both.
      ambiguousDateFormat,
      ambiguousDecimalSeparator,
      // Picking the amount is not saying which way the money went: that takes the column of types, or that spending is positive.
      ambiguousDirection: columns.direction === undefined && !input.mapping.invertAmounts && isDirectionUnclear(grid, headerRowIndex, columns, input.mapping.decimalSeparator),
      applied: applyStatementMapping(grid, input.mapping),
      headers: statementHeaders(grid, headerRowIndex),
      mapping: input.mapping,
      source: 'person',
    };
  }

  if (input.bankName) {
    const bankRows = await readWithBankParser(input.buffer, input.bankName);
    if (bankRows) return { ambiguousDateFormat: false, bankName: input.bankName, bankRows, headers: [], source: 'bank' };
  }

  const grid = await readStatementGrid(input.buffer);
  const headerRowIndex = findHeaderRow(grid);
  // The pickers require three distinct columns. An empty export cannot be fixed by matching it.
  if (!grid.some((row, index) => index > headerRowIndex && row.length >= 3 && row.some((cell) => cell !== ''))) {
    return { ambiguousDateFormat: false, headers: [], source: 'none' };
  }
  const { ambiguousDirection, columns: byName, needsChoice } = matchStatementColumns(grid, headerRowIndex, input.language);
  const fromNames = tryMapping(grid, headerRowIndex, byName, false, input.language);
  if (fromNames) return { ...fromNames, source: 'columns' };

  const model = needsChoice ? undefined : input.model;
  let aiNotUsedReason = model?.notUsedReason;
  if (model?.allowed && !(await model.spend())) aiNotUsedReason = ERROR_CODE.AI_ALLOWANCE_EXHAUSTED;
  else if (model?.allowed) {
    try {
      const guess = await requestStatementMapping(statementMappingPromptInput(grid, headerRowIndex));
      // A small model can misplace a column the values already settle; each header row it or the
      // file suggests is tried with its answer checked against the values, and the one reading most rows wins.
      const headerRows = [...new Set([guess.headerRowIndex, headerRowIndex])].filter((index) => index >= -1 && index < grid.length);
      const readings = headerRows.flatMap((index) => {
        const columns = reconcileColumns(grid, index, guess.columns, suggestColumnsByName(grid, index, input.language), input.language);
        if (isDirectionUnclear(grid, index, columns)) return [];
        const reading = tryMapping(grid, index, columns, guess.spendingIsPositive, input.language);
        return reading ? [reading] : [];
      });
      const best = readings.sort((a, b) => b.applied.rows.length - a.applied.rows.length)[0];
      if (best) return { ...best, source: 'model' };
    } catch {
      logger.warn('Statement column mapping by model failed');
    }
  }

  const formats = inferFormats(grid, headerRowIndex, byName, input.language);
  return {
    aiNotUsedReason,
    ambiguousDateFormat: formats.ambiguousDateFormat,
    ambiguousDecimalSeparator: formats.ambiguousDecimalSeparator,
    ambiguousDirection,
    headers: statementHeaders(grid, headerRowIndex),
    mapping: { columns: byName, dateFormat: formats.dateFormat, decimalSeparator: formats.decimalSeparator, headerRowIndex, invertAmounts: false },
    source: 'none',
  };
}

function tryMapping(grid: StatementGrid, headerRowIndex: number, columns: Partial<StatementColumns>, invertAmounts: boolean, language: string | undefined) {
  if (!isMappingComplete(columns)) return undefined;
  const { ambiguousDateFormat, ambiguousDecimalSeparator, dateFormat, decimalSeparator } = inferFormats(grid, headerRowIndex, columns, language);
  // Money out and money in columns already say the sign: only a single amount column can be the wrong way round.
  const mapping: StatementMapping = { columns, dateFormat, decimalSeparator, headerRowIndex, invertAmounts: invertAmounts && columns.amount !== undefined };
  const applied = applyStatementMapping(grid, mapping);
  const read = applied.rows.length;
  if (read === 0 || read / (read + applied.invalid.length) < MIN_VALID_SHARE) return undefined;
  return { ambiguousDateFormat, ambiguousDecimalSeparator, applied, headers: statementHeaders(grid, headerRowIndex), mapping };
}

/** The bank's own parser's rows, when this file is that bank's export and they read cleanly. */
export interface StatementPreview {
  aiNotUsedReason?: AiNotUsedReason;
  ambiguousDateFormat: boolean;
  ambiguousDecimalSeparator?: boolean;
  ambiguousDirection?: boolean;
  bankName?: string;
  firstDate?: string;
  headers: string[];
  invalidRows: number;
  lastDate?: string;
  mapping?: StatementDetection['mapping'];
  sample: { amount: number; currency: string; date: string; description: string }[];
  source: StatementSource;
  totalRows: number;
}

async function readWithBankParser(buffer: Buffer, bankName: string): Promise<NativeBankRow[] | undefined> {
  // Text is never given to the spreadsheet reader: it is read by its columns instead.
  if (!isSpreadsheetUpload(buffer)) return undefined;
  try {
    const parsed = await parseSpreadsheetRows(buffer);
    const rows = (csv.getBankParser(bankName) as unknown as (data: unknown) => NativeBankRow[])(parsed);
    const transactions = rows.filter((row) => !row.mayBeTotal);
    const valid = transactions.filter((row) => row.transactionDate instanceof Date && !Number.isNaN(row.transactionDate.getTime()) && Number.isFinite(Number(row.settlementAmount.toString())));
    return transactions.length > 0 && valid.length / transactions.length >= MIN_VALID_SHARE ? rows : undefined;
  } catch (error) {
    // Too large, not a format the import reads, or no reader free: no point reading it again by its columns.
    if (isRefusedUpload(error) || error instanceof SpreadsheetBusyError) throw error;
    return undefined;
  }
}

const SAMPLE_SIZE = 5;

/** What the import dialog shows: how the file was read, how many transactions, over which dates, and the first few. */
export function toStatementPreview(detection: StatementDetection, accountCurrency: string): StatementPreview {
  if (detection.source === 'none' && !detection.mapping) {
    throw new BadRequestError('No statement rows with three columns', ERROR_CODE.IMPORT_FILE_COLUMNS_NOT_FOUND);
  }
  const rows = detection.bankRows
    ? detection.bankRows.filter((row) => !row.mayBeTotal).map((row) => ({ amount: Number(row.settlementAmount.toString()), currency: row.settlementCurrency, date: row.transactionDate, description: row.transactionMerchant || row.descriptionDirty || '' }))
    : (detection.applied?.rows ?? []).map((row) => ({ amount: row.amount, currency: row.currency ?? accountCurrency, date: row.date, description: row.description }));
  const dates = rows.map((row) => row.date.getTime()).filter(Number.isFinite);
  const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
  return {
    aiNotUsedReason: detection.aiNotUsedReason,
    ambiguousDateFormat: detection.ambiguousDateFormat,
    ambiguousDecimalSeparator: detection.ambiguousDecimalSeparator,
    ambiguousDirection: detection.ambiguousDirection,
    bankName: detection.bankName,
    firstDate: dates.length ? isoDay(Math.min(...dates)) : undefined,
    // Repeated labels must still be distinguishable in the column pickers.
    headers: detection.headers.map((header, index, headers) => headers.indexOf(header) === headers.lastIndexOf(header) ? header : `${header} (${index + 1})`),
    invalidRows: detection.applied?.invalid.length ?? 0,
    lastDate: dates.length ? isoDay(Math.max(...dates)) : undefined,
    mapping: detection.mapping,
    sample: rows.slice(0, SAMPLE_SIZE).map((row) => ({ ...row, date: isoDay(row.date.getTime()) })),
    source: detection.source,
    totalRows: rows.length,
  };
}
