import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { csv } from '@wondermoney/shared';
import { parse } from 'csv-parse/sync';

import { BadRequestError, TooManyRequestsError } from '@utils/errors';
import logger from '@utils/logger';

export interface CsvUploadLimits {
  maxBytes: number;
  maxColumns: number;
  maxFieldLength: number;
  maxRows: number;
}

export const PORTFOLIO_CSV_MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024;

/**
 * Rows, columns and field length are the spreadsheet reader's, so a CSV and a spreadsheet are held
 * to the same rows and columns. The field length differs in effect: a spreadsheet's text fields are
 * cut to it, while a CSV field over it is refused.
 */
export const DEFAULT_CSV_UPLOAD_LIMITS: CsvUploadLimits = {
  maxBytes: PORTFOLIO_CSV_MAX_UPLOAD_SIZE_BYTES,
  maxColumns: csv.DEFAULT_SPREADSHEET_LIMITS.maxColumns,
  maxFieldLength: csv.DEFAULT_SPREADSHEET_LIMITS.maxFieldLength,
  maxRows: csv.DEFAULT_SPREADSHEET_LIMITS.maxRows,
};

interface CsvObjectDeps {
  getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>;
  getObjectSize?: (bucket: string, key: string) => Promise<number | undefined>;
  getObjectText?: (bucket: string, key: string) => Promise<string>;
  limits?: Partial<CsvUploadLimits>;
}

interface CsvObjectInput {
  bucket: string;
  key: string;
}

interface CsvObjectKeyBuildInput {
  maxLength: number;
  name: string;
  prefix: string;
  uniqueId: string;
}

interface CsvObjectKeyValidationInput {
  key: string;
  maxLength: number;
  prefix: string;
}

/**
 * The file has more rows or columns, or a longer field, than an import reads. `limit` says which;
 * `size` is also a spreadsheet that could not be read within the time and memory it may take.
 */
export class CsvLimitError extends Error {
  constructor(message: string, readonly limit: 'columns' | 'rows' | 'size' = 'size') {
    super(message);
    this.name = 'CsvLimitError';
  }
}

/** The uploaded object has more bytes than an import reads. */
export class CsvObjectSizeError extends Error {
  constructor(maxBytes: number) {
    super(`CSV object exceeds max size of ${maxBytes} bytes`);
    this.name = 'CsvObjectSizeError';
  }
}

const UNSAFE_CSV_OBJECT_KEY_PATTERN_SOURCE = '[\\x00-\\x1F\\x7F:/\\\\]';
const UNSAFE_CSV_OBJECT_KEY_PATTERN_GLOBAL = new RegExp(UNSAFE_CSV_OBJECT_KEY_PATTERN_SOURCE, 'g');
const UNSAFE_CSV_OBJECT_KEY_PATTERN = new RegExp(UNSAFE_CSV_OBJECT_KEY_PATTERN_SOURCE);

export function assertCsvTextLimits(csvText: string, limits: Partial<CsvUploadLimits> = {}) {
  const resolvedLimits = { ...DEFAULT_CSV_UPLOAD_LIMITS, ...limits };
  let rows = 0;
  let columns = 1;
  let headerColumns: number | undefined;
  let fieldLength = 0;
  let inQuotes = false;
  let rowHasContent = false;

  const finishRow = () => {
    rows++;
    if (rows === 1) headerColumns = columns;
    if (rows > resolvedLimits.maxRows) throw new CsvLimitError(`CSV exceeds max row count of ${resolvedLimits.maxRows}`, 'rows');
    if (columns > resolvedLimits.maxColumns) throw new CsvLimitError(`CSV exceeds max column count of ${resolvedLimits.maxColumns}`, 'columns');
    columns = 1;
    fieldLength = 0;
  };

  for (let index = 0; index < csvText.length; index++) {
    const char = csvText[index];
    const next = csvText[index + 1];
    if (char === '"') {
      if (inQuotes && next === '"') { index++; fieldLength++; continue; }
      inQuotes = !inQuotes;
      rowHasContent = true;
      continue;
    }
    if (!inQuotes && char === ',') { columns++; rowHasContent = true; continue; }
    if (!inQuotes && char === '\n') { finishRow(); rowHasContent = false; continue; }
    rowHasContent = true;
    fieldLength++;
    if (fieldLength > resolvedLimits.maxFieldLength) throw new CsvLimitError(`CSV field exceeds max length of ${resolvedLimits.maxFieldLength}`);
  }

  if (rowHasContent || inQuotes) finishRow();
  if (headerColumns !== undefined && headerColumns > resolvedLimits.maxColumns) throw new CsvLimitError(`CSV exceeds max column count of ${resolvedLimits.maxColumns}`, 'columns');
}

export function buildCsvObjectKey({ maxLength, name, prefix, uniqueId }: CsvObjectKeyBuildInput) {
  const suffix = `-${uniqueId}.csv`;
  const availableNameLength = maxLength - prefix.length - suffix.length;
  if (availableNameLength < 1) throw new Error('CSV object key max length is too short');

  const safeName = name.replace(UNSAFE_CSV_OBJECT_KEY_PATTERN_GLOBAL, '_') || 'csv';
  const key = `${prefix}${safeName.slice(0, availableNameLength)}${suffix}`;
  assertValidCsvObjectKey({ key, maxLength, prefix });
  return key;
}

export async function getLimitedCsvObjectBuffer({ bucket, key }: CsvObjectInput, deps: CsvObjectDeps = {}) {
  const limits = { ...DEFAULT_CSV_UPLOAD_LIMITS, ...deps.limits };
  const getObjectSize = deps.getObjectSize ?? ((objectBucket, objectKey) => import('@service/storage/s3').then(({ default: s3 }) => s3.getObjectSize(objectBucket, objectKey)));
  const getObjectBuffer = deps.getObjectBuffer ?? ((objectBucket, objectKey) => import('@service/storage/s3').then(({ default: s3 }) => s3.getObjectBuffer(objectBucket, objectKey)));

  const size = await getObjectSize(bucket, key);
  if (size !== undefined && size > limits.maxBytes) throw new CsvObjectSizeError(limits.maxBytes);

  const csvBuffer = await getObjectBuffer(bucket, key);
  if (csvBuffer.byteLength > limits.maxBytes) throw new CsvObjectSizeError(limits.maxBytes);
  return csvBuffer;
}

export async function getLimitedCsvObjectText({ bucket, key }: CsvObjectInput, deps: CsvObjectDeps = {}) {
  const limits = { ...DEFAULT_CSV_UPLOAD_LIMITS, ...deps.limits };
  const getObjectSize = deps.getObjectSize ?? ((objectBucket, objectKey) => import('@service/storage/s3').then(({ default: s3 }) => s3.getObjectSize(objectBucket, objectKey)));
  const getObjectText = deps.getObjectText ?? ((objectBucket, objectKey) => import('@service/storage/s3').then(({ default: s3 }) => s3.getObjectText(objectBucket, objectKey)));

  const size = await getObjectSize(bucket, key);
  if (size !== undefined && size > limits.maxBytes) throw new CsvObjectSizeError(limits.maxBytes);

  const csvText = await getObjectText(bucket, key);
  if (Buffer.byteLength(csvText, 'utf8') > limits.maxBytes) throw new CsvObjectSizeError(limits.maxBytes);
  assertCsvTextLimits(csvText, limits);
  return csvText;
}

export function parseCsvRows<T>(csvText: string, limits: Partial<CsvUploadLimits> = {}): T[] {
  const resolvedLimits = { ...DEFAULT_CSV_UPLOAD_LIMITS, ...limits };
  assertCsvTextLimits(csvText, resolvedLimits);
  return parse(csvText, {
    columns: true,
    max_record_size: resolvedLimits.maxFieldLength,
    skip_empty_lines: true,
    trim: true,
  });
}

/**
 * Whether an upload is a spreadsheet the import reads (an xlsx or xls, or an HTML table), by its
 * first bytes. Anything else is text, for the CSV reader.
 */
export function isSpreadsheetUpload(buffer: Buffer) {
  return csv.sniffSpreadsheet(buffer) !== undefined;
}

/** The upload is past the limits, or not a format the import reads, whichever reader tries it. */
export function isRefusedUpload(error: unknown): error is Error {
  return error instanceof CsvLimitError || error instanceof csv.UnsupportedSpreadsheetError;
}

/** How long, and with how much heap, one spreadsheet may take to read. */
export interface SpreadsheetParseBounds {
  maxHeapMb: number;
  timeoutMs: number;
}

/**
 * The reader's own checks bound what a file can make SheetJS build; these bound whatever slips
 * past them. The heap limit does not cover Buffers, which the checks bound instead.
 */
export const DEFAULT_SPREADSHEET_PARSE_BOUNDS: SpreadsheetParseBounds = { maxHeapMb: 256, timeoutMs: 15_000 };

/**
 * Spreadsheets read at once in this process, and how many more may wait, and for how long. One at a
 * time: a read also uses memory outside its worker's heap (the upload, the unpacked parts, the rows
 * on their way back), and imports are infrequent, so this keeps the process's peak well inside an
 * ordinary container's memory.
 */
export const SPREADSHEET_PARSE_SLOTS = { maxWaiting: 8, running: 1, waitMs: 20_000 };

/** The upload could not be read within the heap or time a spreadsheet may take. */
export const SPREADSHEET_PARSE_BOUND_MESSAGE = 'Spreadsheet could not be read within the import limits';

/** Too many spreadsheets are being read right now: a 429, which the clients already tell as "try again shortly". */
export class SpreadsheetBusyError extends TooManyRequestsError {
  constructor() {
    super('Too many spreadsheets are being read right now; try again shortly', Math.ceil(SPREADSHEET_PARSE_SLOTS.waitMs / 1000));
    this.name = 'SpreadsheetBusyError';
  }
}

/**
 * A spreadsheet's first sheet as rows (xlsx, xls or an HTML table), held to the same row, column
 * and field-length limits as a CSV. A file past them is refused before SheetJS builds anything,
 * with the error a CSV past them gets; one in another format, or text, with
 * `csv.UnsupportedSpreadsheetError`. The read runs in a worker thread with a heap limit and a
 * deadline (`bounds`), on the request thread's behalf; one that breaks either is stopped and
 * refused as past the limits. At most `SPREADSHEET_PARSE_SLOTS.running` run at once; a read that
 * finds the queue full, or waits past its deadline, gets a `SpreadsheetBusyError`.
 */
export async function parseSpreadsheetRows(buffer: Buffer, limits: Partial<CsvUploadLimits> = {}, bounds: SpreadsheetParseBounds = DEFAULT_SPREADSHEET_PARSE_BOUNDS): Promise<unknown[][]> {
  const { maxColumns, maxFieldLength, maxRows } = { ...DEFAULT_CSV_UPLOAD_LIMITS, ...limits };
  await parseSlots.acquire();
  try {
    return await parseInWorker(buffer, { maxColumns, maxFieldLength, maxRows }, bounds);
  } catch (error) {
    if (error instanceof csv.SpreadsheetLimitError) {
      if (error.limit === 'size' || error.limit === 'text') throw new CsvLimitError(error.message);
      throw new CsvLimitError(error.limit === 'rows' ? `CSV exceeds max row count of ${maxRows}` : `CSV exceeds max column count of ${maxColumns}`, error.limit);
    }
    throw error;
  } finally {
    parseSlots.release();
  }
}

// The worker is this file's sibling: `.ts` from `src`, `.js` from `dist`.
const SPREADSHEET_WORKER = new URL(`./spreadsheet-parse.worker${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

interface WorkerReply {
  error?: { limit?: 'columns' | 'rows' | 'size' | 'text'; max?: number; message: string; name?: string };
  rows?: unknown[][];
}

/** Settles once the worker has stopped, so its slot is free only when its memory is. */
function parseInWorker(buffer: Buffer, limits: csv.SpreadsheetLimits, bounds: SpreadsheetParseBounds): Promise<unknown[][]> {
  const bytes = new Uint8Array(buffer);
  return new Promise((resolve, reject) => {
    const worker = new Worker(SPREADSHEET_WORKER, {
      resourceLimits: { maxOldGenerationSizeMb: bounds.maxHeapMb, maxYoungGenerationSizeMb: Math.max(1, Math.min(32, Math.floor(bounds.maxHeapMb / 4))) },
      transferList: [bytes.buffer],
      workerData: { bytes, limits },
    });
    let settled = false;
    const settle = (outcome: { error: Error } | { rows: unknown[][] }) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      void worker.terminate().finally(() => {
        if ('error' in outcome) reject(outcome.error);
        else resolve(outcome.rows);
      });
    };
    const overBounds = () => ({ error: new CsvLimitError(SPREADSHEET_PARSE_BOUND_MESSAGE) });
    const deadline = setTimeout(() => { settle(overBounds()); }, bounds.timeoutMs);
    worker.once('message', (reply: WorkerReply) => { settle(reply.error ? { error: reviveError(reply.error) } : { rows: reply.rows ?? [] }); });
    worker.once('error', (error: Error & { code?: string }) => {
      if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') {
        settle(overBounds());
        return;
      }
      // The error can name files on this server: logged, never sent back.
      logger.error({ error }, 'Spreadsheet reader worker failed');
      settle({ error: new Error('The spreadsheet reader failed') });
    });
    worker.once('exit', () => { settle(overBounds()); });
  });
}

function reviveError({ limit, max, message, name }: NonNullable<WorkerReply['error']>): Error {
  if (name === 'SpreadsheetLimitError' && limit && max !== undefined) return new csv.SpreadsheetLimitError(limit, max);
  if (name === 'UnsupportedSpreadsheetError') return new csv.UnsupportedSpreadsheetError(message);
  return new Error(message);
}

/**
 * A counting semaphore with a bounded queue: at most `running` reads at a time, `maxWaiting`
 * waiting, each for at most `waitMs`.
 */
const parseSlots = (() => {
  let free = SPREADSHEET_PARSE_SLOTS.running;
  const waiting: { grant: () => void; timer: NodeJS.Timeout }[] = [];
  return {
    acquire: () => {
      if (free > 0) {
        free--;
        return Promise.resolve();
      }
      if (waiting.length >= SPREADSHEET_PARSE_SLOTS.maxWaiting) return Promise.reject(new SpreadsheetBusyError());
      return new Promise<void>((resolve, reject) => {
        const waiter = {
          grant: () => {
            clearTimeout(waiter.timer);
            resolve();
          },
          timer: setTimeout(() => {
            waiting.splice(waiting.indexOf(waiter), 1);
            reject(new SpreadsheetBusyError());
          }, SPREADSHEET_PARSE_SLOTS.waitMs),
        };
        waiting.push(waiter);
      });
    },
    release: () => {
      const next = waiting.shift();
      if (next) next.grant();
      else free++;
    },
  };
})();

export function validateCsvObjectKey({ key, maxLength, prefix }: CsvObjectKeyValidationInput) {
  return key.length > 0
    && key.length <= maxLength
    && key.startsWith(prefix)
    && key.endsWith('.csv')
    && !UNSAFE_CSV_OBJECT_KEY_PATTERN.test(key);
}

function assertValidCsvObjectKey(input: CsvObjectKeyValidationInput, message = 'Invalid CSV object key') {
  if (!validateCsvObjectKey(input)) throw new BadRequestError(message);
}
