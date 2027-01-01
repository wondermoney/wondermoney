import type { AnalyticsImportFailureReason } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { assertCsvTextLimits, getLimitedCsvObjectBuffer, getLimitedCsvObjectText, isRefusedUpload, isSpreadsheetUpload, parseCsvRows, parseSpreadsheetRows, SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { importReadFailureReason, logImportReadFailure } from '@service/analytics/import-diagnostics';
import { safeErrorReason } from '@utils/database-error';
import { ConflictError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';

import { parseRawCsvRowsForLayout } from './portfolio-csv-layout.utils';
import { portfolioTradeDateProblem } from './portfolio-date-bounds';
import type { PortfolioImportAssetResolutionResult } from './portfolio-import-asset-resolution.service';
import { ASSET_FAILURE, STORAGE_FAILURE, uploadFailure } from './portfolio-import-failures';
import { isPositionsSession } from './portfolio-import-positions';
import { canConfirm, recomputeImportSessionStatus } from './portfolio-import-session-state';
import portfolioImportSessionService from './portfolio-import-session.service';

export interface ParsePreviewDeps {
  getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>;
  getObjectSize?: (bucket: string, key: string) => Promise<number | undefined>;
  getObjectText?: (bucket: string, key: string) => Promise<string>;
  parseCsvRows?: <T>(csvText: string) => Promise<T[]> | T[];
  resolveImportSessionAssets?: (input: { importSessionId: number }) => Promise<PortfolioImportAssetResolutionResult>;
}

export interface PortfolioCsvParsePreviewResult {
  blockingRows: number;
  duplicateRows: number;
  importableRows: number;
  invalidRows: number;
  needsAssetReviewRows: number;
  readyRows: number;
  skippedRows: number;
  status: PortfolioImportSessionStatus;
  totalRows: number;
  userSkippedRows: number;
}

type ParsedPreviewRow = Record<string, unknown>;

const REQUIRED_FIELDS = ['date', 'assetSymbol', 'transactionTypeId', 'quantity', 'unitPrice', 'settlementCurrencyId', 'internalTransactionId'] as const;

export default class PortfolioCsvParsePreviewService {
  async parseImportSession(input: { importSessionId: number }, deps: ParsePreviewDeps = {}): Promise<PortfolioCsvParsePreviewResult> {
    const session = await DI.em.findOne(PortfolioImportSession, { deletedAt: undefined, portfolioImportSessionKey: input.importSessionId }, { populate: ['portfolioKey', 'appuserKey', 'tenantKey', 'financialBrokerKey'] });
    if (!session) throw new NotFoundError('Import session not found');
    if (session.status !== PortfolioImportSessionStatus.PARSING) throw new ConflictError('Import session cannot be parsed');

    const classification = await this.classifyRows(session, deps);
    if ('status' in classification) {
      session.status = classification.status;
      session.summaryJson = { ...(session.summaryJson ?? {}), ...classification.summary, status: classification.status };
      await DI.em.persist(session).flush();
      // Once the outcome is stored: a store that fails is the worker's to log, and the file is not read twice in the logs.
      if (classification.readFailure) logImportReadFailure({ format: 'broker_csv', importSessionId: input.importSessionId, kind: 'portfolio', reason: classification.readFailure });
      return {
        blockingRows: Number(classification.summary['blockingRows'] ?? 0),
        duplicateRows: Number(classification.summary['duplicateRows'] ?? 0),
        importableRows: Number(classification.summary['importableRows'] ?? 0),
        invalidRows: Number(classification.summary['invalidRows'] ?? 0),
        needsAssetReviewRows: Number(classification.summary['needsAssetReviewRows'] ?? 0),
        readyRows: Number(classification.summary['readyRows'] ?? 0),
        skippedRows: Number(classification.summary['userSkippedRows'] ?? 0),
        status: classification.status,
        totalRows: Number(classification.summary['totalRows'] ?? 0),
        userSkippedRows: Number(classification.summary['userSkippedRows'] ?? 0),
      };
    }

    const { rows } = classification;
    const persistedRows: PortfolioImportRow[] = [];
    const seenInternalTransactionIds = new Set<string>();
    let readyRows = 0;
    let duplicateRows = 0;
    let invalidRows = 0;
    const needsAssetReviewRows = 0;

    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 1;
      const normalized = this.normalizeRow(row);
      const validationError = this.validateNormalizedRow(normalized);
      const previewRow = new PortfolioImportRow();
      previewRow.portfolioImportSessionKey = session;
      previewRow.rawJson = row;
      previewRow.rowNumber = rowNumber;

      if (validationError) {
        invalidRows++;
        previewRow.status = PortfolioImportRowStatus.INVALID;
        previewRow.failureReason = validationError;
        persistedRows.push(previewRow);
        continue;
      }

      const internalTransactionId = String(normalized.internalTransactionId);
      // The file names each trade itself here, so a repeated id is the same trade, as the import treats it.
      const existing = seenInternalTransactionIds.has(internalTransactionId) || await DI.em.findOne(FinancialTransaction, { internalTransactionId });
      // Asked only of a trade that is not stored: one imported before its date was refused is still a duplicate.
      const dateProblem = existing || !normalized.date ? undefined : portfolioTradeDateProblem(new Date(normalized.date));
      if (dateProblem) {
        invalidRows++;
        previewRow.status = PortfolioImportRowStatus.INVALID;
        previewRow.failureReason = dateProblem;
        persistedRows.push(previewRow);
        continue;
      }
      seenInternalTransactionIds.add(internalTransactionId);
      previewRow.internalTransactionId = internalTransactionId;
      previewRow.normalizedJson = normalized;

      if (existing) {
        duplicateRows++;
        previewRow.status = PortfolioImportRowStatus.DUPLICATE;
        previewRow.skipReason = 'Duplicate internalTransactionId';
      } else {
        readyRows++;
        previewRow.status = PortfolioImportRowStatus.READY;
      }

      persistedRows.push(previewRow);
      }

    const totalRows = rows.length;
    const importableRows = readyRows;
    const blockingRows = duplicateRows + invalidRows + needsAssetReviewRows;
    const userSkippedRows = 0;
    const skippedRows = userSkippedRows;
    // Until the assets have been found, even a file with every column known cannot be confirmed.
    const status = readyRows > 0 ? PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW : recomputeImportSessionStatus(persistedRows, []);
    session.status = status;
    session.summaryJson = { ...(session.summaryJson ?? {}), blockingRows, canConfirm: false, duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status, totalRows, userSkippedRows };
    // Consolidated: transitions confirm rule (was `readyRows > 0`). Computed after
    // the summary is in place so the predicate can read row counts.
    const confirmable = canConfirm(session);
    session.summaryJson = { ...session.summaryJson, canConfirm: confirmable };
    await DI.em.persist([session, ...persistedRows]).flush();
    const resolveImportSessionAssets = deps.resolveImportSessionAssets ?? defaultResolveImportSessionAssets;
    // Only write the summary back if the session still has the status returned by asset lookup.
    let storedStatus = status;
    if (readyRows > 0) {
      try {
        const resolution = await resolveImportSessionAssets({ importSessionId: input.importSessionId });
        storedStatus = resolution.status;
        session.status = resolution.status === PortfolioImportSessionStatus.READY_TO_IMPORT && blockingRows > 0 ? PortfolioImportSessionStatus.PARTIAL : resolution.status;
        session.summaryJson = { ...(session.summaryJson ?? {}), blockingRows, canConfirm: canConfirm(session), duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status: session.status, totalRows, userSkippedRows };
        await portfolioImportSessionService.saveIfStill(session, storedStatus, [session]);
        return { blockingRows, duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status: session.status, totalRows, userSkippedRows };
      } catch (error) {
        if (error instanceof ConflictError) return { blockingRows, duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status, totalRows, userSkippedRows };
        session.status = PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW;
        session.summaryJson = { ...(session.summaryJson ?? {}), assetResolutionError: { code: 'ASSET_RESOLUTION_FAILED', message: ASSET_FAILURE }, blockingRows, canConfirm: canConfirm(session), duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status: session.status, totalRows, userSkippedRows };
        await portfolioImportSessionService.saveIfStill(session, storedStatus, [session]);
        return { blockingRows, duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status: session.status, totalRows, userSkippedRows };
      }
    }
    return { blockingRows, duplicateRows, importableRows, invalidRows, needsAssetReviewRows, readyRows, skippedRows, status, totalRows, userSkippedRows };
  }

  private async classifyRows(session: PortfolioImportSession, deps: ParsePreviewDeps): Promise<{ readFailure?: AnalyticsImportFailureReason; rows?: never; status: PortfolioImportSessionStatus; summary: Record<string, unknown> } | { rows: ParsedPreviewRow[] }> {
    let source: Buffer | string;
    try {
      source = await this.getSource(session, deps);
    } catch (error) {
      const failureReason = uploadFailure(error instanceof Error ? error.message : undefined) ?? STORAGE_FAILURE;
      const readFailure = importReadFailureReason(error, 'storage');
      logger.error({ cause: safeErrorReason(error), importSessionId: session.portfolioImportSessionKey, s3BucketPresent: Boolean(session.s3Bucket), s3KeyPresent: Boolean(session.s3Key) }, 'Portfolio CSV parse preview failed to read upload object');
      return { readFailure, status: PortfolioImportSessionStatus.FAILED, summary: { failureReason, readFailure, totalRows: 0 } };
    }

    try {
      const rows = typeof source === 'string'
        ? await this.parseRowsFromText(source, deps)
        : ((isSpreadsheetUpload(source) ? await parseSpreadsheetRows(source) : this.parseRawRowsFromText(source.toString('utf8'))) as unknown as ParsedPreviewRow[]);
      if (!rows.length) return { readFailure: 'empty_file', status: PortfolioImportSessionStatus.FAILED, summary: { errorCode: 'EMPTY_CSV', readFailure: 'empty_file', totalRows: 0 } };
      // A positions file is always mapped: its rows are holdings, never the internal trade layout.
      if (isPositionsSession(session) || !this.hasSupportedShape(rows)) return { status: PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING, summary: { parserError: 'UNSUPPORTED_SHAPE', totalRows: rows.length } };
      return { rows };
    } catch (error) {
      // No spreadsheet reader free: the queue tries the job again.
      if (error instanceof SpreadsheetBusyError) throw error;
      const readFailure = importReadFailureReason(error);
      // Past the limits, or not a format the import reads: refused as a CSV past them is when it is read, since mapping its columns cannot help.
      if (isRefusedUpload(error)) return { readFailure, status: PortfolioImportSessionStatus.FAILED, summary: { failureReason: uploadFailure(error.message) ?? 'The file could not be read within the import limits', readFailure, totalRows: 0 } };
      return { readFailure, status: PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING, summary: { parserError: 'CSV_PARSE_FAILED', totalRows: 0 } };
    }
  }

  private async getSource(session: PortfolioImportSession, deps: ParsePreviewDeps): Promise<Buffer | string> {
    const bucket = session.s3Bucket as string | undefined;
    const key = session.s3Key as string | undefined;
    if (!bucket?.trim()) throw new Error('Portfolio import upload bucket is missing');
    if (!key?.trim()) throw new Error('Portfolio import upload key is missing');
    if (deps.parseCsvRows) {
      return getLimitedCsvObjectText({ bucket, key }, { getObjectSize: deps.getObjectSize, getObjectText: deps.getObjectText });
    }
    return getLimitedCsvObjectBuffer({ bucket, key }, { getObjectBuffer: deps.getObjectBuffer, getObjectSize: deps.getObjectSize });
  }

  private hasSupportedShape(rows: ParsedPreviewRow[]) {
    const row = rows[0];
    if (!row) return false;
    return REQUIRED_FIELDS.every((field) => Object.prototype.hasOwnProperty.call(row, field));
  }

  private normalizeRow(row: ParsedPreviewRow) {
    return {
      assetSymbol: row['assetSymbol'],
      date: this.toIsoDate(row['date']),
      internalTransactionId: row['internalTransactionId'],
      quantity: this.toNumber(row['quantity']),
      settlementCurrencyId: this.toInt(row['settlementCurrencyId']),
      transactionTypeId: this.toInt(row['transactionTypeId']),
      unitPrice: this.toNumber(row['unitPrice']),
    };
  }

  /** Text is never given to the spreadsheet reader: it is read as CSV, held to the CSV limits. */
  private parseRawRowsFromText(csvText: string): string[][] {
    assertCsvTextLimits(csvText);
    return parseRawCsvRowsForLayout(csvText);
  }

  private async parseRowsFromText(csvText: string, deps: ParsePreviewDeps): Promise<ParsedPreviewRow[]> {
    return deps.parseCsvRows ? await deps.parseCsvRows<ParsedPreviewRow>(csvText) : (parseCsvRows<ParsedPreviewRow>(csvText));
  }

  private toInt(value: unknown) {
    const parsed = Number(value);
    return Number.isInteger(parsed) ? parsed : undefined;
  }

  private toIsoDate(value: unknown) {
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }

  private toNumber(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private validateNormalizedRow(row: ReturnType<PortfolioCsvParsePreviewService['normalizeRow']>) {
    for (const field of REQUIRED_FIELDS) {
      if (row[field] === undefined || row[field] === null || row[field] === '') return `Missing required field: ${field}`;
    }
    if (!row.date) return 'Invalid date';
    return undefined;
  }
}

async function defaultResolveImportSessionAssets(input: { importSessionId: number }) {
  const { default: service } = await import('./portfolio-import-asset-resolution.service');
  return service.resolveImportSessionAssets(input);
}
