import * as Sentry from '@sentry/node';
import { format } from 'date-fns';

import { DI } from '@app/database/di';
import type { Appuser } from '@entity/Appuser';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { type PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { getLimitedCsvObjectBuffer, isRefusedUpload, isSpreadsheetUpload, parseSpreadsheetRows, SpreadsheetBusyError } from '@service/account/csv-upload-boundary.service';
import { getLimitedCsvObjectText, parseCsvRows } from '@service/account/csv-upload-boundary.service';
import type { AiNotUsedReason } from '@service/ai/ai-availability';
import { logImportReadFailure } from '@service/analytics/import-diagnostics';
import { BadRequestError, ConflictError, ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';

import { certificateImportAmounts, isSavingsCertificateSymbol } from './certificate-import-amounts';
import { requestPortfolioColumnMappingSuggestion, sanitizePortfolioColumnMappingPromptInput } from './portfolio-csv-column-mapping-openai';
import { AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING } from './portfolio-csv-column-mapping-warning';
import { type PortfolioColumnMapping, portfolioColumnMappingFields, type PortfolioColumnMappingSuggestion, portfolioColumnMappingSuggestionSchema, type PortfolioColumnMappingTransformations, type PortfolioCsvLayout, type PortfolioImportDerivedValues, type PortfolioImportFixedValues, validateConfirmedPortfolioColumnMapping } from './portfolio-csv-column-mapping.schema';
import { buildPortfolioColumnMappingPromptInput, generatePortfolioImportInternalTransactionId, inferEmbeddedCurrency, type NonTradeRowKind, nonTradeRowSkip, normalizePortfolioColumnMappingSuggestion, parseMappedNumber, splitCurrencyPrefixedAmount } from './portfolio-csv-column-mapping.utils';
import { knownBrokerLayoutSuggestion } from './portfolio-csv-known-layouts';
import { applyPortfolioCsvLayout, normalizeCsvHeader, parseRawCsvRowsForLayout } from './portfolio-csv-layout.utils';
import { portfolioTradeDateProblem } from './portfolio-date-bounds';
import type { PortfolioImportAssetResolutionResult } from './portfolio-import-asset-resolution.service';
import { ASSET_FAILURE, portfolioRowFailure, uploadFailure } from './portfolio-import-failures';
import portfolioImportParserSpecService, { buildPortfolioImportParserSpecPayload, hashPortfolioImportParserSpecPayload, parsePortfolioImportParserSpecPayload, portfolioImportSpecSuggestionValues, resolveSpecColumnMapping } from './portfolio-import-parser-spec.service';
import { buildPositionsHeuristicSuggestion, isPositionsSession, OPENING_POSITION_NOTE, validateConfirmedPositionsColumnMapping } from './portfolio-import-positions';
import { identifyImportRows, type ImportedTradeRow } from './portfolio-import-row-identity';
import { canConfirm, recomputeImportSessionStatus } from './portfolio-import-session-state';
import portfolioImportSessionService from './portfolio-import-session.service';
import { contradictsDerivedDirection, labelledTransactionType, withoutChosenDirection, withoutIdleSignRules, withoutUnsupportedSignRules } from './portfolio-import-sign-rules';

export interface ConfirmPortfolioColumnMappingDeps {
  getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>;
  getObjectSize?: (bucket: string, key: string) => Promise<number | undefined>;
  getObjectText?: (bucket: string, key: string) => Promise<string>;
  parseCsvRows?: typeof parseCsvRows;
  resolveImportSessionAssets?: (input: { importSessionId: number }) => Promise<PortfolioImportAssetResolutionResult>;
}

export interface ConfirmPortfolioColumnMappingInput {
  appuser: Appuser;
  /** Positions files: the day a row without an acquisition date is bought on (`YYYY-MM-DD`). */
  asOfDate?: string;
  columnMapping: PortfolioColumnMapping;
  derivedValues?: PortfolioImportDerivedValues;
  fixedValues?: PortfolioImportFixedValues;
  importSessionId: number;
  layout: PortfolioCsvLayout;
  tenant: { tenantKey: number };
  transformations: PortfolioColumnMappingTransformations;
}

export interface SuggestPortfolioColumnMappingInput {
  /**
   * False when the model may not be asked: no provider for `csvMapping`, AI hidden, or an email
   * that must be verified first. A saved spec and the local heuristic still answer.
   */
  allowModel?: boolean;
  appuser: Appuser;
  importSessionId: number;
  /** With `allowModel` false: why, when the model would otherwise have been asked. */
  modelNotUsedReason?: AiNotUsedReason;
  /** Spends one call of the household's daily CSV-mapping allowance; false when it is used up. */
  spendModelCall?: () => Promise<boolean>;
  tenant: { tenantKey: number };
}

export interface SuggestPortfolioColumnMappingResult {
  /** Without a suggestion: what kept the model from being asked, when it would have been. */
  aiNotUsedReason?: AiNotUsedReason;
  columnMapping?: PortfolioColumnMappingSuggestion;
  /** The source headers for checking a generic suggestion or mapping by hand. */
  columns?: string[];
  importSessionId: number;
  mappingSource?: 'disabled' | 'llm' | 'local_heuristic' | 'saved_spec';
  status: PortfolioImportSessionStatus;
  warning?: string;
}

type PortfolioImportCell = number | string;
type PortfolioImportRecord = Record<string, PortfolioImportCell>;

class PortfolioCsvColumnMappingService {
  async confirmColumnMapping(input: ConfirmPortfolioColumnMappingInput, deps: ConfirmPortfolioColumnMappingDeps = {}) {
    const session = await portfolioImportSessionService.getOwnedSession({ appuser: input.appuser, importSessionId: input.importSessionId, tenant: input.tenant });
    if (session.status !== PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING) throw new ConflictError('Import session does not need column mapping');

    const positions = isPositionsSession(session);
    let confirmed: ReturnType<typeof validateConfirmedPortfolioColumnMapping>;
    try {
      confirmed = positions
        ? validateConfirmedPositionsColumnMapping({ asOfDate: input.asOfDate, columnMapping: input.columnMapping, fixedValues: input.fixedValues, transformations: input.transformations })
        : validateConfirmedPortfolioColumnMapping({ columnMapping: input.columnMapping, derivedValues: input.derivedValues, fixedValues: input.fixedValues, transformations: input.transformations });
    } catch (error) {
      // A mapping that leaves out a required field is the client's to fix, so it answers 400.
      if (error instanceof BadRequestError) throw error;
      throw new BadRequestError(error instanceof Error && error.message.startsWith('Missing required mapping fields: ') ? error.message : 'Invalid column mapping');
    }
    let parsed: Awaited<ReturnType<typeof parseColumnMappingRows>>;
    try {
      parsed = await parseColumnMappingRows({ bucket: session.s3Bucket, key: session.s3Key, layout: input.layout }, deps);
    } catch (error) {
      if (error instanceof SpreadsheetBusyError) throw error;
      logImportReadFailure({ error, format: 'broker_csv', importSessionId: session.portfolioImportSessionKey, kind: 'portfolio' });
      throw new BadRequestError('Invalid CSV layout');
    }
    const { rawRows, rows } = parsed;
    if (!positions) {
      confirmed = { ...confirmed, transformations: withoutUnsupportedSignRules(rows, confirmed) };
      if (!isCompletePortfolioColumnMapping(confirmed) || repeatsRememberedDirection(session.columnMappingJson, rows, confirmed)) {
        await this.withdrawSuggestedDirection(session);
        throw new BadRequestError('Missing required mapping fields: transactionTypeOrDirectionRule');
      }
    }
    const suggestionSource = session.columnMappingJson?.['source'] === 'llm' || session.columnMappingJson?.['source'] === 'spec' ? session.columnMappingJson['source'] : 'user';
    const effectiveTransformations = this.resolveDateFormatForRows(rows, confirmed.columnMapping, confirmed.transformations);

    const previousRows = await DI.em.find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: session });
    for (const row of previousRows) row.deletedAt = new Date();

    const persistedRows: PortfolioImportRow[] = [];
    const invalidRowSummaries: { failureReason: string; rowNumber: number }[] = [];
    const trades: (ImportedTradeRow & { row: PortfolioImportRow })[] = [];
    let readyRows = 0; let duplicateRows = 0; let invalidRows = 0; let skippedRows = 0;
    // Read as the mapping says, and refused only for their day or a certificate's total: no mark against a saved mapping.
    let refusedRows = 0;
    const skippedRowKinds = new Map<NonTradeRowKind, number>();
    const context = { brokerId: session.financialBrokerKey?.financialBrokerKey, portfolioId: session.portfolioKey.portfolioKey, tenantId: session.tenantKey.tenantKey };
    for (const [index, rawRow] of rows.entries()) {
      const rowNumber = index + 1;
      const normalizedJson = { ...rawRow } as Record<string, unknown>;
      // A cash, fee, tax, split or transfer row is left out, as a duplicate is: it is not a trade, so
      // it is neither read nor counted as invalid, and it carries nothing to asset matching.
      const skip = positions ? undefined : this.nonTradeSkip(rawRow, confirmed.columnMapping);
      if (skip) {
        skippedRows++;
        skippedRowKinds.set(skip.kind, (skippedRowKinds.get(skip.kind) ?? 0) + 1);
        persistedRows.push(Object.assign(new PortfolioImportRow(), { portfolioImportSessionKey: session, rawJson: rawRow, rowNumber, skipReason: skip.reason, status: PortfolioImportRowStatus.SKIPPED }));
        continue;
      }
      try {
        const normalized = positions
          ? this.normalizeConfirmedPositionRow(rawRow, confirmed.columnMapping, effectiveTransformations, context, confirmed.fixedValues, input.asOfDate)
          : this.normalizeConfirmedRow(rawRow, confirmed.columnMapping, effectiveTransformations, context, confirmed.fixedValues, confirmed.derivedValues);
        const row = Object.assign(new PortfolioImportRow(), { portfolioImportSessionKey: session, rawJson: rawRow, rowNumber });
        trades.push({ normalized, raw: rawRow, row, sharedId: normalized['internalTransactionId'] as string });
        persistedRows.push(row);
      } catch (error) {
        invalidRows++;
        const failureReason = portfolioRowFailure(error, rawRow);
        invalidRowSummaries.push({ failureReason, rowNumber });
        persistedRows.push(Object.assign(new PortfolioImportRow(), { failureReason, normalizedJson, portfolioImportSessionKey: session, rawJson: rawRow, rowNumber, status: PortfolioImportRowStatus.INVALID }));
      }
    }

    // Several rows can be trades of one order, or alike, so their ids are settled together.
    const identities = await identifyImportRows(DI.em, trades, context);
    for (const [index, { normalized, raw, row }] of trades.entries()) {
      const identity = identities[index];
      if (!identity) continue;
      // Asked only of a trade that is not stored: one imported before its date or total was refused is still a duplicate.
      const problem = identity.stored ? undefined : portfolioTradeDateProblem(new Date(normalized['date'] as string)) ?? certificateTotalProblem(normalized);
      if (problem) {
        invalidRows++;
        refusedRows++;
        invalidRowSummaries.push({ failureReason: problem, rowNumber: row.rowNumber });
        Object.assign(row, { failureReason: problem, normalizedJson: { ...raw }, status: PortfolioImportRowStatus.INVALID });
        continue;
      }
      const { internalTransactionId } = identity;
      row.internalTransactionId = internalTransactionId;
      row.normalizedJson = { ...normalized, internalTransactionId };
      if (identity.repeatsEarlierRow || identity.stored) { row.status = PortfolioImportRowStatus.DUPLICATE; row.skipReason = 'Duplicate internalTransactionId'; duplicateRows++; } else { row.status = PortfolioImportRowStatus.READY; readyRows++; }
    }

    if (invalidRows > 0) {
      invalidRowSummaries.sort((a, b) => a.rowNumber - b.rowNumber);
      const { firstInvalidRowNumbers, invalidRowReasons } = summarizeInvalidRows(invalidRowSummaries);
      const report = { dateFormat: confirmed.transformations.dateFormat, firstInvalidRowNumbers, importSessionId: session.portfolioImportSessionKey, invalidRowReasons, invalidRows, totalRows: rows.length };
      logger.warn(report, 'Portfolio CSV import produced invalid rows');
      Sentry.captureMessage('Portfolio CSV import produced invalid rows', { extra: report, level: 'warning' });
    }

    const appliedParserSpecKey = session.columnMappingJson?.['parserSpecKey'];
    const appliedParserSpecContentHash = session.columnMappingJson?.['parserSpecContentHash'];
    session.columnMappingJson = { ...(typeof appliedParserSpecKey === 'number' ? { appliedParserSpecKey } : {}), ...(typeof appliedParserSpecContentHash === 'string' ? { appliedParserSpecContentHash } : {}), confirmed: { ...(positions && input.asOfDate ? { asOfDate: input.asOfDate } : {}), columnMapping: confirmed.columnMapping, confirmedAt: new Date().toISOString(), derivedValues: confirmed.derivedValues, fixedValues: confirmed.fixedValues, layout: input.layout, transformations: withoutIdleSignRules({ ...confirmed, transformations: effectiveTransformations }) }, source: 'user', suggestion: (session.columnMappingJson)?.['suggestion'], version: 1 };
    const userSkippedRows = 0;
    // As the asset resolution counts them: rows left out stop the session being wholly ready, never its confirmation.
    const blockingRows = duplicateRows + invalidRows + skippedRows;
    // A row whose columns are ready still has no asset. A second request must not be able to
    // confirm it while asset lookup runs outside the transaction.
    const status = readyRows > 0 ? PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW : recomputeImportSessionStatus(persistedRows, []);
    session.status = status;
    // The kinds of row left out, most first, so the preview can say what was left out and why.
    const skippedRowReasons = [...skippedRowKinds].map(([reason, count]) => ({ reason, rows: count })).sort((a, b) => b.rows - a.rows);
    session.summaryJson = { ...(session.summaryJson ?? {}), blockingRows, canConfirm: false, duplicateRows, importableRows: readyRows, invalidRows, readyRows, skippedRowReasons, skippedRows, status, totalRows: rows.length, userSkippedRows };
    // Compute after the summary is in place so the predicate can read row counts.
    const confirmable = canConfirm(session);
    session.summaryJson = { ...session.summaryJson, canConfirm: confirmable };
    await saveMappingAnswer(session, [...previousRows, ...persistedRows]);
    // The assets are searched for without a lock as well, so each later write asks where the import is again.
    let storedStatus = status;
    const resolveImportSessionAssets = deps.resolveImportSessionAssets ?? defaultResolveImportSessionAssets;
    if (readyRows > 0) {
      try {
        const resolution = await resolveImportSessionAssets({ importSessionId: session.portfolioImportSessionKey });
        storedStatus = resolution.status;
        session.status = resolution.status === PortfolioImportSessionStatus.READY_TO_IMPORT && (duplicateRows > 0 || invalidRows > 0 || skippedRows > 0) ? PortfolioImportSessionStatus.PARTIAL : resolution.status;
        const resolvedCanConfirm = canConfirm(session);
        session.summaryJson = { ...(session.summaryJson ?? {}), canConfirm: resolvedCanConfirm, status: session.status };
        await portfolioImportSessionService.saveIfStill(session, storedStatus, [session]);
        await this.saveConfirmedParserSpecIfPossible({ appuser: input.appuser, confirmed: { ...confirmed, transformations: effectiveTransformations }, confirmedInput: input, positions, rawRows, readyRows, rows, session, suggestionSource, unreadableRows: invalidRows - refusedRows });
        return resolveConfirmColumnMappingResult(session, { blockingRows, canConfirm: resolvedCanConfirm, duplicateRows, invalidRows, readyRows, skippedRows, totalRows: rows.length });
      } catch (error) {
        if (error instanceof ConflictError) throw error;
        session.status = PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW;
        const resolvedCanConfirm = canConfirm(session);
        session.summaryJson = { ...(session.summaryJson ?? {}), assetResolutionError: { code: 'ASSET_RESOLUTION_FAILED', message: ASSET_FAILURE }, blockingRows, canConfirm: resolvedCanConfirm, duplicateRows, importableRows: readyRows, invalidRows, readyRows, skippedRows, status: session.status, totalRows: rows.length, userSkippedRows };
        await portfolioImportSessionService.saveIfStill(session, storedStatus, [session]);
        await this.saveConfirmedParserSpecIfPossible({ appuser: input.appuser, confirmed: { ...confirmed, transformations: effectiveTransformations }, confirmedInput: input, positions, rawRows, readyRows, rows, session, suggestionSource, unreadableRows: invalidRows - refusedRows });
        return resolveConfirmColumnMappingResult(session, { blockingRows, canConfirm: resolvedCanConfirm, duplicateRows, invalidRows, readyRows, skippedRows, totalRows: rows.length });
      }
    }
    if (invalidRows > refusedRows) await this.saveConfirmedParserSpecIfPossible({ appuser: input.appuser, confirmed: { ...confirmed, transformations: effectiveTransformations }, confirmedInput: input, positions, rawRows, readyRows, rows, session, suggestionSource, unreadableRows: invalidRows - refusedRows });
    return resolveConfirmColumnMappingResult(session, { blockingRows, canConfirm: confirmable, duplicateRows, invalidRows, readyRows, skippedRows, totalRows: rows.length });
  }

  async suggestColumnMapping(input: SuggestPortfolioColumnMappingInput, deps: { getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>; getObjectSize?: (bucket: string, key: string) => Promise<number | undefined>; getObjectText?: (bucket: string, key: string) => Promise<string>; parseCsvRows?: typeof parseCsvRows } = {}): Promise<SuggestPortfolioColumnMappingResult> {
    const session = await portfolioImportSessionService.getOwnedSession({ appuser: input.appuser, importSessionId: input.importSessionId, tenant: input.tenant });
    if (portfolioImportSessionService.isExpired(session)) throw new ConflictError('Import session has expired');
    if (session.status !== PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING) throw new ConflictError('Import session does not need column mapping');

    const { rawRows, rows } = await parseColumnMappingSuggestionRows({ bucket: session.s3Bucket, key: session.s3Key }, deps);
    const headers = rows[0] ? Object.keys(rows[0]) : [];
    if (isPositionsSession(session)) return this.suggestPositionsColumnMapping(session, rawRows, headers);
    for (const candidate of buildCandidateLayouts(rawRows, headers)) {
      const knownLayout = knownBrokerLayoutSuggestion(candidate.headers, candidate.layout);
      // For a known broker export only the household's own mapping can come first, and only when it
      // differs from the known one: a mapping saved by accepting the known layout as it was would
      // otherwise freeze it, keeping later fixes to the layout from the household.
      const activeSpec = await portfolioImportParserSpecService.findActiveSpecForShape({ appuser: input.appuser, broker: session.financialBrokerKey, headers: candidate.headers, layout: candidate.layout, ownOnly: Boolean(knownLayout), tenant: input.tenant });
      const specSuggestion = await this.buildValidatedSpecSuggestion({ activeSpec, headers: candidate.headers });
      // "All buys" or "all sales" describes the file it was chosen for, not its layout. It is left out here
      // and not when the layout is saved, so that it also is for the layouts that already have it.
      const savedLayout = specSuggestion?.suggestion.fixedValues.transactionType ? withoutChosenDirection(specSuggestion.suggestion) : specSuggestion?.suggestion;
      const offeredSpec = savedLayout && knownLayout ? correctionOfKnownLayout(savedLayout, knownLayout) : savedLayout;
      if (specSuggestion && offeredSpec) {
        const normalizedSuggestion = withReadableDirection(normalizePortfolioColumnMappingSuggestion(offeredSpec, candidate.headers), rawRows, rows);
        // A layout without a direction for this file is offered with the columns, so the app asks for it too.
        const columns = isCompletePortfolioColumnMapping(normalizedSuggestion) ? undefined : candidate.headers;
        session.columnMappingJson = { parserSpecContentHash: activeSpec?.contentHash, parserSpecKey: specSuggestion.parserSpecKey, source: 'spec', suggestion: normalizedSuggestion, version: 1 };
        await saveMappingAnswer(session);
        return { columnMapping: normalizedSuggestion, columns, importSessionId: session.portfolioImportSessionKey, mappingSource: 'saved_spec', status: session.status };
      }
      if (knownLayout) {
        session.columnMappingJson = { source: 'spec', suggestion: knownLayout, version: 1 };
        await saveMappingAnswer(session);
        return { columnMapping: knownLayout, importSessionId: session.portfolioImportSessionKey, mappingSource: 'local_heuristic', status: session.status };
      }
      const heuristicSuggestion = buildLocalHeuristicSuggestion(candidate.headers);
      if (heuristicSuggestion) {
        session.columnMappingJson = { source: 'spec', suggestion: heuristicSuggestion, version: 1 };
        await saveMappingAnswer(session);
        return { columnMapping: heuristicSuggestion, columns: candidate.headers, importSessionId: session.portfolioImportSessionKey, mappingSource: 'local_heuristic', status: session.status };
      }
    }

    const leaveToUser = async (aiNotUsedReason?: AiNotUsedReason) => {
      session.columnMappingJson = { source: 'error', version: 1, warning: AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING };
      session.summaryJson = { ...(session.summaryJson ?? {}), columnMappingWarning: AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING };
      await saveMappingAnswer(session);
      return { aiNotUsedReason, columns: headers, importSessionId: session.portfolioImportSessionKey, mappingSource: 'disabled' as const, status: session.status, warning: AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING };
    };
    if (input.allowModel === false) return leaveToUser(input.modelNotUsedReason);
    if (input.spendModelCall && !(await input.spendModelCall())) return leaveToUser(ERROR_CODE.AI_ALLOWANCE_EXHAUSTED);

    try {
      const promptInput = sanitizePortfolioColumnMappingPromptInput(buildPortfolioColumnMappingPromptInput({ rawRows, rows }));
      const { suggestion } = await requestPortfolioColumnMappingSuggestion(promptInput);
      const normalizedSuggestion = withReadableDirection(normalizePortfolioColumnMappingSuggestion(suggestion, headers), rawRows, rows);
      session.columnMappingJson = { source: 'llm', suggestion: normalizedSuggestion, version: 1 };
      await saveMappingAnswer(session);
      return { columnMapping: normalizedSuggestion, columns: headers, importSessionId: session.portfolioImportSessionKey, mappingSource: 'llm', status: session.status };
    } catch (error) {
      if (error instanceof ConflictError) throw error;
      logger.warn({ error, importSessionId: session.portfolioImportSessionKey }, 'Portfolio CSV column mapping LLM suggestion failed');
      return leaveToUser();
    }
  }

  private buildDateFormatCandidates(configured: string | undefined, samples: string[]) {
    const hasCompact = samples.some((sample) => /^\d{8}(?:;\d{6})?$/.test(sample));
    const hasYearFirst = samples.some((sample) => /^\d{4}[/-]\d{2}[/-]\d{2}$/.test(sample));
    const hasFirstTokenOverTwelve = samples.some((sample) => {
      const first = Number(sample.split(/[/-]/)[0]);
      return Number.isInteger(first) && first > 12;
    });
    const hasSecondTokenOverTwelve = samples.some((sample) => {
      const second = Number(sample.split(/[/-]/)[1]);
      return Number.isInteger(second) && second > 12;
    });
    const candidates = new Set<string>();
    if (configured) candidates.add(configured);
    if (hasCompact) { candidates.add('yyyyMMdd'); candidates.add('yyyyMMdd;HHmmss'); }
    if (hasYearFirst) candidates.add('yyyy-MM-dd');
    if (hasFirstTokenOverTwelve) candidates.add('dd/MM/yyyy');
    if (hasSecondTokenOverTwelve) candidates.add('MM/dd/yyyy');
    candidates.add('dd/MM/yyyy');
    candidates.add('MM/dd/yyyy');
    candidates.add('yyyy-MM-dd');
    return [...candidates];
  }

  private buildUtcDate(year: number | undefined, month: number | undefined, day: number | undefined) {
    if (year === undefined || month === undefined || day === undefined) return undefined;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
    return date;
  }

  private async buildValidatedSpecSuggestion(input: { activeSpec: Awaited<ReturnType<typeof portfolioImportParserSpecService.findActiveSpecForShape>>; headers: string[] }) {
    if (!input.activeSpec) return undefined;
    try {
      const payload = parsePortfolioImportParserSpecPayload(input.activeSpec.specJson);
      const resolvedColumns = resolveSpecColumnMapping({ actualHeaders: input.headers, columns: payload.columns });
      if (Object.keys(resolvedColumns).length === 0) {
        await portfolioImportParserSpecService.recordSpecFailure(input.activeSpec);
        return undefined;
      }

      // The spec is checked whole against this file; a failure here counts against it.
      validateConfirmedPortfolioColumnMapping({ columnMapping: resolvedColumns, derivedValues: payload.derivedValues, fixedValues: payload.fixedValues, transformations: payload.transformations });
      const suggestion = portfolioColumnMappingSuggestionSchema.parse({ columnMapping: resolvedColumns, confidence: 1, detectedBroker: null, ...portfolioImportSpecSuggestionValues(input.activeSpec, payload, resolvedColumns), warnings: [] });
      // A shared spec suggests columns only, which may leave out a field its households set
      // another way (a direction rule, say). Such a suggestion is not offered: the local guess and
      // the model get their turn, and the spec is not at fault.
      if (!isCompletePortfolioColumnMapping(suggestion)) return undefined;
      return { parserSpecKey: input.activeSpec.portfolioImportParserSpecKey, suggestion };
    } catch {
      await portfolioImportParserSpecService.recordSpecFailure(input.activeSpec);
      return undefined;
    }
  }

  private collectDateSamples(rows: PortfolioImportRecord[], dateColumn?: string) {
    if (!dateColumn) return [];
    return rows.map((row) => this.trimCell(row[dateColumn])).filter((value): value is string => Boolean(value));
  }

  private dateFormatParsesAllSamples(dateFormat: string, samples: string[]) {
    return samples.every((sample) => this.parseDateSample(sample, dateFormat));
  }

  private isDividendLabel(transactionTypeRaw: string | undefined) {
    return labelledTransactionType(transactionTypeRaw) === 'DIVIDEND';
  }

  private nonTradeSkip(row: PortfolioImportRecord, columnMapping: PortfolioColumnMapping) {
    if (!columnMapping.transactionType) return undefined;
    const quantity = columnMapping.quantity ? row[columnMapping.quantity] : undefined;
    const movesShares = quantity !== undefined && quantity.toString().trim() !== '';
    return nonTradeRowSkip(row[columnMapping.transactionType]?.toString(), { movesShares });
  }

  private normalizeConfirmedRow(row: PortfolioImportRecord, columnMapping: PortfolioColumnMapping, transformations: PortfolioColumnMappingTransformations, context: { brokerId?: number; portfolioId: number; tenantId: number }, fixedValues: PortfolioImportFixedValues = {}, derivedValues: PortfolioImportDerivedValues = {}) {
    const get = (key: keyof PortfolioColumnMapping) => columnMapping[key] ? row[columnMapping[key]] : undefined;
    const transactionDate = get('transactionDate')?.toString();
    const quantityRaw = get('quantity');
    const externalTransactionId = this.trimCell(get('externalTransactionId'));
    const transactionTypeRaw = get('transactionType')?.toString();
    const normalized: Record<string, unknown> = {};
    if (!transactionDate) throw new Error('Missing required transactionDate');
    normalized['date'] = this.parseDate(transactionDate, transformations.dateFormat);
    const currency = this.resolveCurrencyValue(get('currency'), columnMapping.currency, fixedValues.currency);
    if (!currency) throw new Error('Missing required currency');
    const totalAmountCell = this.readMappedAmount(row, columnMapping, 'totalAmount', currency);
    const totalAmount = this.parseOptionalMappedNumber(totalAmountCell, transformations);
    if (totalAmount !== undefined) normalized['totalAmount'] = totalAmount;
    const hasQuantity = quantityRaw !== undefined && quantityRaw.toString().trim() !== '';
    // A dividend paid without a share count is one payment of its total, as the docs ask for by hand.
    const paymentOnly = !hasQuantity && totalAmount !== undefined && this.isDividendLabel(transactionTypeRaw);
    if (!hasQuantity && !paymentOnly) throw new Error('Missing required quantity');
    const quantity = hasQuantity ? parseMappedNumber(quantityRaw, transformations) : 1;
    // One payment of its total: a per-share figure beside it would record the dividend at that figure.
    const unitPrice = paymentOnly ? Math.abs(totalAmount) : this.parseOptionalMappedNumber(this.readMappedAmount(row, columnMapping, 'unitPrice', currency), transformations);
    if (unitPrice !== undefined) normalized['unitPrice'] = unitPrice;
    else if (totalAmount !== undefined) {
      if (!Number.isFinite(quantity) || quantity === 0) throw new Error('Invalid derived unitPrice');
      const derivedUnitPrice = totalAmount / quantity;
      if (!Number.isFinite(derivedUnitPrice)) throw new Error('Invalid derived unitPrice');
      normalized['unitPrice'] = Math.abs(derivedUnitPrice);
      normalized['unitPriceFromTotal'] = true;
    }
    const feeAmount = this.parseOptionalMappedNumber(this.readMappedAmount(row, columnMapping, 'feeAmount', currency), transformations);
    if (feeAmount !== undefined) normalized['feeAmount'] = feeAmount;
    const assetName = this.trimCell(get('assetName')); const ticker = this.trimCell(get('ticker')); const isin = this.trimCell(get('isin'));
    if (!assetName && !ticker && !isin) throw new Error('Missing required asset identity');
    normalized['assetName'] = assetName; normalized['ticker'] = ticker; normalized['isin'] = isin; normalized['settlementCurrencyCode'] = currency; normalized['externalTransactionId'] = externalTransactionId; normalized['assetSymbol'] = ticker ?? isin ?? assetName;
    const transactionType = this.normalizeTransactionType(transactionTypeRaw, transformations, totalAmountCell, quantity, fixedValues.transactionType, derivedValues.transactionType);
    if (!transactionType) throw new Error('Unable to derive transaction type');
    normalized['transactionType'] = transactionType;
    normalized['quantity'] = Math.abs(quantity);
    if (isSavingsCertificateSymbol(ticker) && normalized['unitPriceFromTotal'] === true) normalized['unitPrice'] = certificateImportAmounts(normalized, transactionType).unitPrice;
    // The date is kept to the day, so the time some brokers write beside it only orders the day's trades.
    const tradeTime = /^\d{8};(\d{6})$/.exec(transactionDate.trim())?.[1];
    if (tradeTime) normalized['tradeTime'] = tradeTime;
    const internalTransactionId = generatePortfolioImportInternalTransactionId({
      assetIdentity: { assetName, assetSymbol: normalized['assetSymbol'] as string | undefined, isin, ticker },
      brokerId: context.brokerId,
      externalTransactionId,
      feeAmount,
      portfolioId: context.portfolioId,
      quantity: normalized['quantity'] as number | undefined,
      rawRowFingerprint: undefined,
      settlementCurrency: currency,
      tenantId: context.tenantId,
      totalAmount,
      transactionDate: normalized['date'] as string,
      transactionType,
      unitPrice: normalized['unitPrice'] as number | undefined,
    });
    normalized['internalTransactionId'] = internalTransactionId;
    return normalized;
  }

  private async suggestPositionsColumnMapping(session: Awaited<ReturnType<typeof portfolioImportSessionService.getOwnedSession>>, rawRows: string[][], headers: string[]): Promise<SuggestPortfolioColumnMappingResult> {
    // Saved specs and the model describe trade histories; a positions file is mapped locally or by the person.
    for (const candidate of buildCandidateLayouts(rawRows, headers)) {
      const suggestion = buildPositionsHeuristicSuggestion(candidate.headers);
      if (!suggestion) continue;
      const normalizedSuggestion = normalizePortfolioColumnMappingSuggestion({ ...suggestion, layout: candidate.layout }, candidate.headers);
      session.columnMappingJson = { source: 'spec', suggestion: normalizedSuggestion, version: 1 };
      await saveMappingAnswer(session);
      return { columnMapping: normalizedSuggestion, importSessionId: session.portfolioImportSessionKey, mappingSource: 'local_heuristic', status: session.status };
    }
    session.columnMappingJson = { source: 'error', version: 1, warning: AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING };
    await saveMappingAnswer(session);
    return { columns: headers, importSessionId: session.portfolioImportSessionKey, mappingSource: 'disabled', status: session.status, warning: AUTOMATIC_COLUMN_MAPPING_UNAVAILABLE_WARNING };
  }

  /**
   * One positions row as an opening BUY: on its acquisition date, or on `asOfDate` when the row
   * has none, at the average unit cost (the unit cost column, else total cost over quantity).
   */
  private normalizeConfirmedPositionRow(row: PortfolioImportRecord, columnMapping: PortfolioColumnMapping, transformations: PortfolioColumnMappingTransformations, context: { brokerId?: number; portfolioId: number; tenantId: number }, fixedValues: PortfolioImportFixedValues = {}, asOfDate?: string) {
    const get = (key: keyof PortfolioColumnMapping) => columnMapping[key] ? row[columnMapping[key]] : undefined;
    const dateCell = this.trimCell(get('transactionDate'));
    let date: string;
    if (dateCell) date = this.parseDate(dateCell, transformations.dateFormat);
    else if (asOfDate) date = new Date(`${asOfDate}T00:00:00.000Z`).toISOString();
    else throw new Error('Missing acquisition date');

    const quantity = this.parseOptionalMappedNumber(get('quantity'), transformations);
    if (quantity === undefined) throw new Error('Missing required quantity');
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be greater than zero');

    const currency = this.resolveCurrencyValue(get('currency'), columnMapping.currency, fixedValues.currency);
    if (!currency) throw new Error('Missing required currency');
    const unitCost = this.parseOptionalMappedNumber(this.readMappedAmount(row, columnMapping, 'unitPrice', currency), transformations);
    const totalCost = this.parseOptionalMappedNumber(this.readMappedAmount(row, columnMapping, 'totalAmount', currency), transformations);
    // A broker may show what was paid as a negative cash amount; the cost is its size.
    const unitPrice = unitCost === undefined ? (totalCost === undefined ? undefined : Math.abs(totalCost) / quantity) : Math.abs(unitCost);
    if (unitPrice === undefined) throw new Error('Missing required average cost or total cost');
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error('Cost must be greater than zero');

    const assetName = this.trimCell(get('assetName')); const ticker = this.trimCell(get('ticker')); const isin = this.trimCell(get('isin'));
    if (!assetName && !ticker && !isin) throw new Error('Missing required asset identity');

    const normalized: Record<string, unknown> = {
      assetName,
      assetSymbol: ticker ?? isin ?? assetName,
      date,
      isin,
      notes: OPENING_POSITION_NOTE,
      openingPosition: true,
      quantity,
      settlementCurrencyCode: currency,
      ticker,
      transactionType: 'BUY',
      unitPrice,
      ...(totalCost === undefined ? {} : { totalAmount: Math.abs(totalCost) }),
    };
    normalized['internalTransactionId'] = generatePortfolioImportInternalTransactionId({
      assetIdentity: { assetName, assetSymbol: normalized['assetSymbol'] as string | undefined, isin, ticker },
      brokerId: context.brokerId,
      portfolioId: context.portfolioId,
      quantity,
      settlementCurrency: currency,
      tenantId: context.tenantId,
      totalAmount: totalCost === undefined ? undefined : Math.abs(totalCost),
      transactionDate: date,
      transactionType: 'BUY',
      unitPrice,
    });
    return normalized;
  }

  private normalizeDateFormat(dateFormat?: string) {
    const normalized = dateFormat?.trim();
    if (!normalized) return undefined;
    const upper = normalized.toUpperCase();
    if (upper === 'DD-MM-YYYY' || upper === 'DD/MM/YYYY') return 'dd/MM/yyyy';
    if (upper === 'MM-DD-YYYY' || upper === 'MM/DD/YYYY') return 'MM/dd/yyyy';
    if (upper === 'YYYY-MM-DD' || upper === 'YYYY/MM/DD') return 'yyyy-MM-dd';
    if (normalized === 'dd/MM/yyyy' || normalized === 'MM/dd/yyyy' || normalized === 'yyyy-MM-dd' || normalized === 'yyyyMMdd' || normalized === 'yyyyMMdd;HHmmss') return normalized;
    if (normalized === 'dd-MM-yyyy') return 'dd/MM/yyyy';
    if (normalized === 'yyyy/MM/dd') return 'yyyy-MM-dd';
    return normalized;
  }

  private normalizeTransactionType(transactionTypeRaw: string | undefined, transformations: PortfolioColumnMappingTransformations, totalAmount: PortfolioImportCell | undefined, quantity: number, fixedTransactionType?: 'BUY' | 'SELL', derivedTransactionType?: 'quantitySign' | 'totalAmountSign') {
    if (fixedTransactionType) return fixedTransactionType;
    const labelled = labelledTransactionType(transactionTypeRaw);
    if (labelled) return labelled;
    // A mapped income/cash action must never become a buy or sale merely
    // because its amount is positive or negative.
    if (transactionTypeRaw?.trim()) return undefined;
    // The sign the person chose decides; what the model read into the file counts only without a choice.
    const byQuantity = derivedTransactionType ? derivedTransactionType === 'quantitySign' : transformations.quantitySignIndicatesDirection;
    const byTotal = derivedTransactionType ? derivedTransactionType === 'totalAmountSign' : transformations.negativeAmountMeansBuy;
    if (byQuantity) return quantity > 0 ? 'BUY' : 'SELL';
    if (byTotal) return totalAmount !== undefined && parseMappedNumber(totalAmount, transformations) < 0 ? 'BUY' : 'SELL';
    return undefined;
  }

  private parseCompactDate(trimmed: string) {
    const [datePart = ''] = trimmed.split(';'); const year = Number(datePart.slice(0, 4)); const month = Number(datePart.slice(4, 6)); const day = Number(datePart.slice(6, 8));
    return this.buildUtcDate(year, month, day);
  }

  private parseDate(value: string, dateFormat?: string) {
    const trimmed = value.trim();
    if (!trimmed) throw new Error('Invalid transactionDate');
    const normalizedDateFormat = this.normalizeDateFormat(dateFormat);
    const parsed = parseIsoDateTime(trimmed) ?? this.parseDateWithConfiguredFormat(trimmed, normalizedDateFormat) ?? this.parseDateInferred(trimmed);
    if (!parsed || Number.isNaN(parsed.getTime())) throw new Error('Invalid transactionDate');
    return parsed.toISOString();
  }

  private parseDateInferred(trimmed: string) {
    if (/^\d{8}(?:;\d{6})?$/.test(trimmed)) return this.parseCompactDate(trimmed);
    const parts = trimmed.split(/[/-]/);
    if (parts.length !== 3) return undefined;
    const values = parts.map((part) => Number(part));
    if (values.some((part) => !Number.isInteger(part))) return undefined;
    const [first, second, third] = values;
    if (first !== undefined && first >= 1000) return this.parseSeparatedNumericDate(third, second, first);
    if (first !== undefined && first > 12) return this.parseSeparatedNumericDate(third, second, first);
    if (second !== undefined && second > 12) return this.parseSeparatedNumericDate(third, first, second);
    return this.parseSeparatedNumericDate(third, second, first);
  }

  private parseDateSample(value: string, dateFormat: string) {
    try {
      const trimmed = value.trim();
      const normalized = this.normalizeDateFormat(dateFormat);
      const parsed = this.parseDateWithConfiguredFormat(trimmed, normalized);
      return Boolean(parsed);
    } catch {
      return false;
    }
  }

  private parseDateWithConfiguredFormat(trimmed: string, normalizedDateFormat?: string) {
    if (normalizedDateFormat === 'yyyyMMdd' || normalizedDateFormat === 'yyyyMMdd;HHmmss' || /^\d{8}(?:;\d{6})?$/.test(trimmed)) return this.parseCompactDate(trimmed);
    if (!normalizedDateFormat || normalizedDateFormat === 'yyyy-MM-dd') return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? this.parseSeparatedDate(trimmed, 'yyyy-MM-dd') : undefined;
    if (normalizedDateFormat === 'dd/MM/yyyy') return this.parseSeparatedDate(trimmed, 'dd/MM/yyyy');
    if (normalizedDateFormat === 'MM/dd/yyyy') return this.parseSeparatedDate(trimmed, 'MM/dd/yyyy');
    return undefined;
  }

  private parseOptionalMappedNumber(value: PortfolioImportCell | undefined, transformations: PortfolioColumnMappingTransformations) {
    const cell = typeof value === 'string' ? value.trim() : value;
    if (cell === undefined || cell === '') return undefined;
    return parseMappedNumber(cell, transformations);
  }

  private parseSeparatedDate(trimmed: string, format: 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd') {
    const parts = trimmed.split(/[/-]/).map((part) => Number(part));
    if (parts.some((part) => !Number.isInteger(part))) return undefined;
    if (format === 'yyyy-MM-dd') return this.parseSeparatedNumericDate(parts[0], parts[1], parts[2]);
    if (format === 'dd/MM/yyyy') return this.parseSeparatedNumericDate(parts[2], parts[1], parts[0]);
    return this.parseSeparatedNumericDate(parts[2], parts[0], parts[1]);
  }

  private parseSeparatedNumericDate(year: number | undefined, month: number | undefined, day: number | undefined) {
    return this.buildUtcDate(year, month, day);
  }

  /**
   * An amount cell without the currency code a broker may write before it (`EUR 12.5`). A code that
   * is not the row's currency is refused rather than read in the wrong currency; the reason names
   * the column after a colon, never the cell.
   */
  private readMappedAmount(row: PortfolioImportRecord, columnMapping: PortfolioColumnMapping, key: 'feeAmount' | 'totalAmount' | 'unitPrice', currency: string): PortfolioImportCell | undefined {
    const column = columnMapping[key];
    const cell = column ? row[column] : undefined;
    if (cell === undefined) return undefined;
    const { amount, currencyCode } = splitCurrencyPrefixedAmount(cell);
    if (currencyCode && currencyCode !== currency.toUpperCase()) throw new Error(`Amount currency differs from the currency column: ${column}`);
    return amount;
  }

  private resolveCurrencyValue(currencyCell: PortfolioImportCell | undefined, currencyHeader: string | undefined, fixedCurrency?: string) {
    if (fixedCurrency) return fixedCurrency;
    const trimmed = this.trimCell(currencyCell);
    if (trimmed) return trimmed;
    const inferred = currencyHeader ? inferEmbeddedCurrency(currencyHeader) : undefined;
    return inferred?.currencyCode;
  }

  private resolveDateFormatForRows(rows: PortfolioImportRecord[], columnMapping: PortfolioColumnMapping, transformations: PortfolioColumnMappingTransformations) {
    const configured = this.normalizeDateFormat(transformations.dateFormat);
    const samples = this.collectDateSamples(rows, columnMapping.transactionDate);
    const orderedCandidates = this.buildDateFormatCandidates(configured, samples);
    for (const candidate of orderedCandidates) {
      if (this.dateFormatParsesAllSamples(candidate, samples)) return { ...transformations, dateFormat: candidate };
    }
    return { ...transformations, dateFormat: 'dd/MM/yyyy' };
  }

  private async saveConfirmedParserSpecIfPossible(input: { appuser: Appuser; confirmed: { columnMapping: PortfolioColumnMapping; derivedValues: PortfolioImportDerivedValues; fixedValues: PortfolioImportFixedValues; transformations: PortfolioColumnMappingTransformations }; confirmedInput: ConfirmPortfolioColumnMappingInput; positions?: boolean; rawRows: PortfolioImportCell[][] | undefined; readyRows: number; rows: PortfolioImportRecord[]; session: PortfolioImportSession; suggestionSource: 'llm' | 'spec' | 'user'; unreadableRows: number }) {
    if (input.readyRows <= 0 && input.unreadableRows <= 0) return;
    // A saved spec is a trade-history layout; a positions mapping must never be offered for one.
    if (input.positions) return;
    try {
      const headers = input.rawRows ? (input.rawRows[input.confirmedInput.layout.headerRowIndex ?? 0] ?? []).map(String) : Object.keys(input.rows[0] ?? {});
      const payload = buildPortfolioImportParserSpecPayload({ columnMapping: input.confirmed.columnMapping, derivedValues: input.confirmed.derivedValues, fixedValues: input.confirmed.fixedValues, headers, layout: input.confirmedInput.layout, transformations: input.confirmed.transformations });
      const confirmedContentHash = hashPortfolioImportParserSpecPayload(payload);
      const appliedParserSpecKey = input.session.columnMappingJson?.['appliedParserSpecKey'];
      const appliedParserSpecContentHash = input.session.columnMappingJson?.['appliedParserSpecContentHash'];
      if (input.unreadableRows > 0) {
        if (typeof appliedParserSpecKey === 'number' && appliedParserSpecContentHash === confirmedContentHash) {
          try { await portfolioImportParserSpecService.recordSpecFailureByKey({ contentHash: confirmedContentHash, parserSpecKey: appliedParserSpecKey }); } catch (error) { logger.warn({ error, importSessionId: input.confirmedInput.importSessionId, parserSpecKey: appliedParserSpecKey }, 'Portfolio import parser spec confirmation failure feedback failed'); }
        }
        return;
      }
      const spec = await portfolioImportParserSpecService.saveConfirmedSpec({ appuser: input.appuser, broker: input.session.financialBrokerKey, columnMapping: input.confirmed.columnMapping, derivedValues: input.confirmed.derivedValues, fixedValues: input.confirmed.fixedValues, headers, layout: input.confirmedInput.layout, suggestionSource: input.suggestionSource, tenant: input.confirmedInput.tenant, transformations: input.confirmed.transformations });
      input.session.columnMappingJson = { ...(input.session.columnMappingJson ?? {}), candidateParserSpecContentHash: spec.contentHash, candidateParserSpecKey: spec.portfolioImportParserSpecKey, parserSpecKey: spec.portfolioImportParserSpecKey, parserSpecPromotion: { candidateParserSpecKey: spec.portfolioImportParserSpecKey, status: 'awaiting_finalization' } };
      await portfolioImportSessionService.saveIfStill(input.session, input.session.status, [input.session]);
    } catch (error) {
      logger.warn({ brokerId: input.session.financialBrokerKey?.financialBrokerKey, error, importSessionId: input.confirmedInput.importSessionId, tenantId: input.confirmedInput.tenant.tenantKey }, 'Portfolio import parser spec candidate save failed');
    }
  }

  private trimCell(value: PortfolioImportCell | undefined) { const trimmed = value?.toString().trim(); return trimmed ? trimmed : undefined; }

  /** Takes the direction out of the stored suggestion, so the preview shows it as still to be chosen. */
  private async withdrawSuggestedDirection(session: Awaited<ReturnType<typeof portfolioImportSessionService.getOwnedSession>>) {
    const suggestion = session.columnMappingJson?.['suggestion'] as Partial<PortfolioColumnMappingSuggestion> | undefined;
    if (!suggestion) return;
    session.columnMappingJson = { ...session.columnMappingJson, suggestion: withoutChosenDirection(suggestion) };
    await saveMappingAnswer(session);
  }
}

/**
 * What is wrong with the total of a certificate the file names by its symbol, for the preview. One
 * the person picks later is checked when it is imported. An opening position's total is its cost.
 */
function certificateTotalProblem(normalized: Record<string, unknown>) {
  if (normalized['openingPosition'] === true || !isSavingsCertificateSymbol(normalized['ticker'])) return undefined;
  return certificateImportAmounts(normalized, String(normalized['transactionType'])).problem;
}

/**
 * A household's saved mapping of a known broker export, as it should be offered: undefined when it
 * maps the same columns and values as the known layout (nothing was corrected), otherwise the
 * saved mapping with the layout's number separators wherever it leaves them unset.
 */
function buildCandidateLayouts(rawRows: string[][], headers: string[]) {
  const candidates: { headers: string[]; layout: PortfolioCsvLayout }[] = [{ headers, layout: { dataStartRowIndex: 1, headerRowIndex: 0 } }];
  const seen = new Set<string>([candidateKey(headers, 0, 1)]);
  for (let index = 0; index < Math.min(rawRows.length, 12); index += 1) {
    const row = rawRows[index] ?? [];
    if (row.every((cell) => cell.trim() === '')) continue;
    const candidateHeaders = row.filter((cell) => cell.trim() !== '');
    const key = candidateKey(candidateHeaders, index, index + 1);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ headers: candidateHeaders, layout: { dataStartRowIndex: index + 1, headerRowIndex: index } });
  }
  return candidates;
}

function buildLocalHeuristicSuggestion(headers: string[]): PortfolioColumnMappingSuggestion | undefined {
  const mapping = Object.fromEntries(portfolioColumnMappingFields.map((field) => [field, undefined])) as Record<(typeof portfolioColumnMappingFields)[number], string | undefined>;
  for (const header of headers) {
    const normalized = normalizeCsvHeader(header);
    if (!mapping.transactionDate && /(?:^|\b)(?:date|trade date|transaction date)(?:\b|$)/.test(normalized)) mapping.transactionDate = header;
    else if (!mapping.quantity && /(?:^|\b)(?:qty|quantity|shares?)(?:\b|$)/.test(normalized)) mapping.quantity = header;
    else if (!mapping.unitPrice && /(?:^|\b)(?:unit price|price)(?:\b|$)/.test(normalized)) mapping.unitPrice = header;
    else if (!mapping.totalAmount && /(?:^|\b)(?:total|amount|value)(?:\b|$)/.test(normalized)) mapping.totalAmount = header;
    else if (!mapping.currency && /(?:^|\b)(?:currency|ccy)(?:\b|$)/.test(normalized)) mapping.currency = header;
    else if (!mapping.isin && /(?:^|\b)isin(?:\b|$)/.test(normalized)) mapping.isin = header;
    else if (!mapping.ticker && /(?:^|\b)(?:ticker|symbol)(?:\b|$)/.test(normalized)) mapping.ticker = header;
    else if (!mapping.assetName && /(?:^|\b)(?:asset|name|product|security)(?:\b|$)/.test(normalized)) mapping.assetName = header;
    else if (!mapping.transactionType && /(?:^|\b)(?:type|side|action)(?:\b|$)/.test(normalized)) mapping.transactionType = header;
    else if (!mapping.externalTransactionId && /(?:^|\b)(?:external id|transaction id|id)(?:\b|$)/.test(normalized)) mapping.externalTransactionId = header;
    else if (!mapping.brokerExchange && /(?:^|\b)(?:exchange|market|venue)(?:\b|$)/.test(normalized)) mapping.brokerExchange = header;
    else if (!mapping.feeAmount && /(?:^|\b)(?:fee|commission)(?:\b|$)/.test(normalized)) mapping.feeAmount = header;
  }

  try {
    const suggestion = portfolioColumnMappingSuggestionSchema.parse({ columnMapping: mapping, confidence: 0.6, detectedBroker: null, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: ['local heuristic'] });
    validateConfirmedPortfolioColumnMapping({ columnMapping: suggestion.columnMapping, derivedValues: suggestion.derivedValues, fixedValues: suggestion.fixedValues, transformations: suggestion.transformations });
    return suggestion;
  } catch {
    return undefined;
  }
}

function candidateKey(headers: string[], headerRowIndex: number, dataStartRowIndex: number) { return `${headerRowIndex}:${dataStartRowIndex}:${headers.join('\u001f')}`; }

function correctionOfKnownLayout(saved: PortfolioColumnMappingSuggestion, known: PortfolioColumnMappingSuggestion): PortfolioColumnMappingSuggestion | undefined {
  const defined = (value: object | undefined) => JSON.stringify(Object.entries(value ?? {}).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)));
  const same = defined(saved.columnMapping) === defined(known.columnMapping) && defined(saved.fixedValues) === defined(known.fixedValues) && defined(saved.derivedValues) === defined(known.derivedValues);
  if (same) return undefined;
  const { decimalSeparator, thousandsSeparator } = known.transformations;
  return { ...saved, transformations: { decimalSeparator, thousandsSeparator, ...saved.transformations } };
}

function csvRowsToRecords<Cell extends PortfolioImportCell>(rows: Cell[][]): Record<string, '' | Cell>[] {
  const header = rows[0] ?? [];
  return rows.slice(1).map((row) => Object.fromEntries(header.map((cell, index) => [String(cell), row[index] ?? ''])));
}

async function defaultResolveImportSessionAssets(input: { importSessionId: number }) {
  const { default: service } = await import('./portfolio-import-asset-resolution.service');
  return service.resolveImportSessionAssets(input);
}

function isCompletePortfolioColumnMapping(suggestion: Pick<PortfolioColumnMappingSuggestion, 'columnMapping' | 'derivedValues' | 'fixedValues' | 'transformations'>) {
  try {
    validateConfirmedPortfolioColumnMapping({ columnMapping: suggestion.columnMapping, derivedValues: suggestion.derivedValues, fixedValues: suggestion.fixedValues, transformations: suggestion.transformations });
    return true;
  } catch {
    return false;
  }
}

function isPlainDefaultLayout(layout: PortfolioCsvLayout) {
  return layout.headerRowIndex === 0 && layout.dataStartRowIndex === 1 && layout.footerRowCount === undefined && layout.footerMatchers === undefined;
}

function normalizeSpreadsheetRows(rows: unknown[][]): PortfolioImportCell[][] {
  return rows.map((row) => row.map((cell) => {
    // The spreadsheet reader puts the workbook's calendar day in the local date fields.
    if (cell instanceof Date && Number.isFinite(cell.getTime())) return format(cell, 'yyyy-MM-dd');
    if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
    return String(cell ?? '');
  }));
}

async function parseColumnMappingRows(input: { bucket: string; key: string; layout: PortfolioCsvLayout }, deps: ConfirmPortfolioColumnMappingDeps): Promise<{ rawRows?: PortfolioImportCell[][]; rows: PortfolioImportRecord[] }> {
  const useDefaultParseRows = isPlainDefaultLayout(input.layout);
  try {
    const csvText = await getLimitedCsvObjectText({ bucket: input.bucket, key: input.key }, { getObjectSize: deps.getObjectSize, getObjectText: deps.getObjectText });
    if (useDefaultParseRows) return { rows: (deps.parseCsvRows ?? parseCsvRows)<Record<string, string>>(csvText) };
    const rawRows = parseRawCsvRowsForLayout(csvText);
    return { rawRows, rows: applyPortfolioCsvLayout(rawRows, input.layout) };
  } catch (textError) {
    if (deps.parseCsvRows || deps.getObjectText && !deps.getObjectBuffer) throw textError;
    const rawRows = await parseSpreadsheetObjectRows(input, deps, textError);
    return { rawRows, rows: useDefaultParseRows ? csvRowsToRecords(rawRows) : applyPortfolioCsvLayout(rawRows, input.layout) };
  }
}

async function parseColumnMappingSuggestionRows(input: { bucket: string; key: string }, deps: { getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>; getObjectSize?: (bucket: string, key: string) => Promise<number | undefined>; getObjectText?: (bucket: string, key: string) => Promise<string>; parseCsvRows?: typeof parseCsvRows }): Promise<{ rawRows: string[][]; rows: Record<string, string>[] }> {
  try {
    const csvText = await getLimitedCsvObjectText({ bucket: input.bucket, key: input.key }, { getObjectSize: deps.getObjectSize, getObjectText: deps.getObjectText });
    const rawRows = parseRawCsvRowsForLayout(csvText);
    let rows: Record<string, string>[];
    try { rows = (deps.parseCsvRows ?? parseCsvRows)<Record<string, string>>(csvText); } catch { rows = []; }
    return { rawRows, rows };
  } catch (textError) {
    if (deps.parseCsvRows || deps.getObjectText && !deps.getObjectBuffer) throw textError;
    const rawRows = (await parseSpreadsheetObjectRows(input, deps, textError)).map((row) => row.map(String));
    let rows: Record<string, string>[];
    try { rows = csvRowsToRecords(rawRows); } catch { rows = []; }
    return { rawRows, rows };
  }
}

/**
 * An ISO 8601 date-time with its time zone (`2024-01-02T10:11:12Z`, `…T10:11:12.345678Z`,
 * `…T10:11:12+01:00`), as the instant it names. It needs no date format: the year leads and the
 * `T` and the zone leave nothing to guess. Fractions past milliseconds are dropped, and a time
 * without a zone is not read, since it could be any of 24 hours.
 */
function parseIsoDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(Z|[+-]\d{2}:?\d{2})$/i.exec(value);
  if (!match) return undefined;
  const [, year, month, day, hours, minutes, seconds = '0', fraction = '', zone = 'Z'] = match;
  const [y, mo, d, h, mi, s] = [year, month, day, hours, minutes, seconds].map(Number) as [number, number, number, number, number, number];
  // A day past the end of its month (30 February) would otherwise roll over into the next.
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 59) return undefined;
  const [offsetHours, offsetMins] = zone.toUpperCase() === 'Z' ? [0, 0] : [Number(zone.slice(1, 3)), Number(zone.slice(-2))];
  // Offsets in use run from -12:00 to +14:00.
  if (offsetHours > 14 || offsetMins > 59) return undefined;
  const offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (offsetHours * 60 + offsetMins);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s, Number(fraction.slice(0, 3).padEnd(3, '0'))) - offsetMinutes * 60_000);
}

/**
 * The upload read as a spreadsheet, once it did not read as CSV text (`textError`). A file that is
 * not a spreadsheet keeps the text's error; one past the limits, or in a format the import does not
 * read, is a bad request.
 */
async function parseSpreadsheetObjectRows(input: { bucket: string; key: string }, deps: { getObjectBuffer?: (bucket: string, key: string) => Promise<Buffer>; getObjectSize?: (bucket: string, key: string) => Promise<number | undefined> }, textError: unknown): Promise<PortfolioImportCell[][]> {
  const buffer = await getLimitedCsvObjectBuffer({ bucket: input.bucket, key: input.key }, { getObjectBuffer: deps.getObjectBuffer, getObjectSize: deps.getObjectSize });
  if (!isSpreadsheetUpload(buffer)) throw isRefusedUpload(textError) ? new BadRequestError(uploadFailure(textError.message) ?? 'The file could not be read within the import limits') : textError;
  try {
    return normalizeSpreadsheetRows(await parseSpreadsheetRows(buffer));
  } catch (error) {
    if (isRefusedUpload(error)) throw new BadRequestError(uploadFailure(error.message) ?? 'The file could not be read within the import limits');
    throw error;
  }
}

/**
 * Whether the mapping only sends back a direction remembered from an earlier file, as an import
 * opened before such a direction was left out of the suggestion can: every row the same, or a sign
 * this file contradicts. Once it is out of the stored suggestion, the same value is the person's choice.
 */
function repeatsRememberedDirection(stored: Record<string, unknown> | undefined, rows: PortfolioImportRecord[], confirmed: ReturnType<typeof validateConfirmedPortfolioColumnMapping>) {
  if (stored?.['source'] !== 'spec' || typeof stored['parserSpecKey'] !== 'number') return false;
  const suggestion = stored['suggestion'] as Partial<PortfolioColumnMappingSuggestion> | undefined;
  const { derivedValues, fixedValues } = confirmed;
  if (fixedValues.transactionType) return fixedValues.transactionType === suggestion?.fixedValues?.transactionType;
  return derivedValues.transactionType === suggestion?.derivedValues?.transactionType && contradictsDerivedDirection(rows, confirmed);
}

function resolveConfirmColumnMappingResult(session: { portfolioImportSessionKey: number; status: PortfolioImportSessionStatus; summaryJson?: Record<string, unknown> }, fallback: { blockingRows: number; canConfirm: boolean; duplicateRows: number; invalidRows: number; readyRows: number; skippedRows: number; totalRows: number }) {
  const summary = session.summaryJson ?? {};
  const count = (key: string, fallbackValue: number) => {
    const value = summary[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallbackValue;
  };
  return {
    assetGroups: summary['assetGroups'],
    blockingRows: count('blockingRows', fallback.blockingRows),
    canConfirm: typeof summary['canConfirm'] === 'boolean' ? summary['canConfirm'] : fallback.canConfirm,
    duplicateRows: count('duplicateRows', fallback.duplicateRows),
    importableRows: count('importableRows', fallback.readyRows),
    importSessionId: session.portfolioImportSessionKey,
    invalidRows: count('invalidRows', fallback.invalidRows),
    needsAssetReviewRows: count('needsAssetReviewRows', 0),
    readyRows: count('readyRows', fallback.readyRows),
    skippedRows: count('skippedRows', fallback.skippedRows),
    status: session.status,
    totalRows: count('totalRows', fallback.totalRows),
    unsupportedAssets: summary['unsupportedAssets'],
  };
}

/** Saves what a mapping answer changed: nothing, and a 409, once the import no longer waits for one. */
function saveMappingAnswer(session: PortfolioImportSession, rows: PortfolioImportRow[] = []) {
  return portfolioImportSessionService.saveIfStill(session, PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING, [session, ...rows]);
}

/**
 * Why rows failed, for Sentry and the log. A row's reason can quote its cell (`invalid mapped
 * number: 12,5x`), which is the person's money, so only the text before the first colon is kept.
 * Each reason is one string: Sentry cuts nested objects off at depth 3, which left `[Object]`.
 */
function summarizeInvalidRows(rows: { failureReason: string; rowNumber: number }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const reason = (row.failureReason.split(':', 1)[0] ?? row.failureReason).trim();
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return {
    firstInvalidRowNumbers: rows.slice(0, 10).map((row) => row.rowNumber),
    invalidRowReasons: [...counts.entries()].sort(([, a], [, b]) => b - a).slice(0, 5).map(([reason, count]) => `${reason} (${count} rows)`),
  };
}

/** A suggestion with only the signs its own rows support. Rows its layout cannot read are checked when the mapping is confirmed. */
function withReadableDirection(suggestion: PortfolioColumnMappingSuggestion, rawRows: string[][], rows: Record<string, string>[]): PortfolioColumnMappingSuggestion {
  try {
    const laidOut = isPlainDefaultLayout(suggestion.layout) ? rows : applyPortfolioCsvLayout(rawRows, suggestion.layout);
    if (contradictsDerivedDirection(laidOut, suggestion)) return withoutChosenDirection(suggestion);
    return { ...suggestion, transformations: withoutUnsupportedSignRules(laidOut, suggestion) };
  } catch {
    return suggestion;
  }
}

export default new PortfolioCsvColumnMappingService();
