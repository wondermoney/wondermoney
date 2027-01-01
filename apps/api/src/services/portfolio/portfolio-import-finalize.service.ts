import { type EntityManager, LockMode } from '@mikro-orm/core';
import * as Sentry from '@sentry/node';
import { type AnalyticsImportRowFailureClass, normalizePortfolioTransactionQuantity } from '@wondermoney/shared';

import { ADVISORY_LOCK_NAMESPACE } from '@app/database/advisory-locks';
import { DI } from '@app/database/di';
import type { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import type { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { type ImportFailureSummary, importRowFailureClass, logImportNotCommitted, summarizeImportFailures } from '@service/analytics/import-diagnostics';
import { importCommittedEventId, recordServiceEvent } from '@service/analytics/service-events.service';
import { ConflictError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import { isSmallNumber } from '@utils/small-number';

import { SAVINGS_CERTIFICATE_TYPE_NAME } from './certificado-aforro-holdings.service';
import { certificateImportAmounts } from './certificate-import-amounts';
import { MAINTENANCE_FAILURE, portfolioRowFailure } from './portfolio-import-failures';
import portfolioImportParserSpecService from './portfolio-import-parser-spec.service';
import { countExistingTradeRows, holdBackRowsTradedSince, isPositionsSession } from './portfolio-import-positions';
import { identifyImportRows, type ImportedTradeRow, orderSharedId } from './portfolio-import-row-identity';
import { buysNeededBySale, inTradeOrder, toDate } from './portfolio-import-row-order';
import { terminalKind, type TerminalKind } from './portfolio-import-session-state';
import portfolioTransactionService from './portfolio-transaction.service.js';

export interface FinalizePortfolioImportSessionInput { importSessionId: number }
export interface FinalizePortfolioImportSessionResult {
  duplicateRows: number;
  failedRows: number;
  importedRows: number;
  invalidRows: number;
  readyRows: number;
  skippedRows: number;
  status: PortfolioImportSessionStatus;
  terminalKind?: TerminalKind;
  totalRows: number;
}
interface FinalizeDeps {
  createPortfolioTransaction?: (appuser: Appuser, params: {
    amountReceived?: number;
    assetSymbol: string;
    brokerId?: number;
    externalTransactionId?: string;
    feeAmount?: number;
    feeCurrencyId?: number;
    financialAsset?: FinancialAsset;
    financialTransactionTypeId: number;
    internalTransactionId?: string;
    notes?: string;
    originalCurrencyId?: number;
    originalUnitPrice?: number;
    portfolioId: number;
    quantity: number;
    settlementCurrencyId: number;
    skipMaintenance?: boolean;
    skipStockSplitSync?: boolean;
    tenantId?: number;
    transactionDate: Date;
    unitPrice: number;
  }, entityManager?: EntityManager) => Promise<void>;
  promoteParserSpec?: (input: { expectedBrokerKey: number; expectedContentHash: string; expectedTenantKey: number; parserSpecKey: number }, em: EntityManager) => Promise<{ globalParserSpecKey?: number; status: 'conflict' | 'ineligible' | 'promoted' }>;
  recordAppliedSpecSuccess?: (input: { contentHash: string; parserSpecKey: number }, em: EntityManager) => Promise<void>;
  /** `importedAssetKeys`: the assets of the rows this run imported, each once. */
  triggerMaintenance?: (input: { earliestTransactionDate?: Date; importedAssetKeys: number[]; portfolioId: number }) => Promise<void>;
}

class PortfolioImportFinalizeService {
  async finalizeImportSession(input: FinalizePortfolioImportSessionInput, deps: FinalizeDeps = {}): Promise<FinalizePortfolioImportSessionResult> {
    // Stock splits come from the market-data provider over HTTP. A sell row takes the portfolio's
    // trade lock until the transaction below commits, so they are fetched here, once per asset,
    // and the transaction does database work only.
    await syncImportAssetStockSplits(input.importSessionId);
    let committed: undefined | { importer: PortfolioImportSession['appuserKey']; importId: string };
    let failures: ImportFailureSummary | undefined;
    let maintenance: undefined | { earliestTransactionDate?: Date; importedAssetKeys: number[]; portfolioId: number; session: PortfolioImportSession };
    const result = await DI.em.transactional(async (em) => {
      const session = await em.findOne(PortfolioImportSession, { deletedAt: undefined, portfolioImportSessionKey: input.importSessionId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
      if (!session) throw new NotFoundError('Import session not found');
      // One import at a time writes a portfolio, before anything else is read: the next one has to see
      // the trades this one committed, to leave out the same ones and to sell what it bought. Deleting
      // the portfolio waits too. A trade being added by hand does not.
      const portfolios = await em.getConnection().execute<{ portfolio_key: number }[]>(
        'select portfolio_key from portfolio where portfolio_key = ? and tenant_key = ? and deleted_at is null for no key update',
        [session.portfolioKey.portfolioKey, session.tenantKey.tenantKey],
        'all',
        em.getTransactionContext(),
      );
      if (!portfolios.length) throw new NotFoundError('Portfolio not found');
      // Loaded apart: beside a `lockMode`, `populate` locks the currency too, and every household waits for that.
      await em.populate(session, ['appuserKey.currencyKey', 'portfolioKey', 'tenantKey', 'financialBrokerKey']);
      if (session.status !== PortfolioImportSessionStatus.IMPORTING) throw new ConflictError('Import session cannot be finalized');

      // The check for existing trades below is to see one that is being saved by hand right now.
      if (isPositionsSession(session)) await portfolioTransactionService.waitForTradesByHand(em, session.portfolioKey.portfolioKey);
      const rows = await em.find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: session }, { orderBy: { rowNumber: 'asc' }, populate: ['financialAssetKey.financialAssetTypeKey', 'importedFinancialTransactionKey'] });
      await settleOrderRowIds(em, session, rows);
      const heldBackRows = await holdBackRowsTradedSince(em, session, rows);
      const queue = inTradeOrder(rows);

      const create = deps.createPortfolioTransaction ?? ((appuser, params, entityManager) => portfolioTransactionService.createPortfolioTransaction(appuser, params, entityManager));
      let newlyImportedRows = 0;
      let earliestNewlyImportedDate: Date | undefined;
      // The assets this run imported trades in: the post-import maintenance asks about these only.
      const importedAssetKeys = new Set<number>();
      const noteImportedAsset = (row: PortfolioImportRow) => {
        const key = row.financialAssetKey?.financialAssetKey;
        if (typeof key === 'number') importedAssetKeys.add(key);
      };
      let maintenanceFailed = false;
      // Why each row this run could not write was refused: the row itself keeps only a sentence.
      const rowFailures = new Map<PortfolioImportRow, AnalyticsImportRowFailureClass>();

      for (let row = queue.shift(); row; row = queue.shift()) {
      if (row.status === PortfolioImportRowStatus.IMPORTED) {
        continue;
      }
      if (row.status !== PortfolioImportRowStatus.READY) {
        continue;
      }

      try {
        if (!row.financialAssetKey) throw new Error('Missing financial asset');
        if (!row.internalTransactionId) throw new Error('Missing internalTransactionId');

        const normalized = row.normalizedJson ?? {};
        const transactionDate = toDate(normalized['date']);
        const transactionType = typeof normalized['transactionType'] === 'string' ? normalized['transactionType'] : undefined;
        const transactionTypeId = normalized['transactionTypeId'];
        const quantity = normalized['quantity'];
        const fileUnitPrice = normalized['unitPrice'];
        const settlementCurrencyCode = typeof normalized['settlementCurrencyCode'] === 'string' ? normalized['settlementCurrencyCode'] : undefined;
        const settlementCurrencyId = normalized['settlementCurrencyId'];
        const externalTransactionId = normalized['externalTransactionId'];
        const notes = normalized['notes'];
        const feeAmount = normalized['feeAmount'];
        const feeCurrencyId = normalized['feeCurrencyId'];
        const originalCurrencyId = normalized['originalCurrencyId'];
        const originalUnitPrice = normalized['originalUnitPrice'];

        if (!transactionDate) throw new Error('Invalid date');
        if (!transactionType && typeof transactionTypeId !== 'number') throw new Error('Invalid transaction type');
        if (transactionType && !['BUY', 'DIVIDEND', 'SELL'].includes(transactionType)) throw new Error('Invalid transaction type');
        if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) throw new Error('Invalid quantity');
        if (typeof fileUnitPrice !== 'number' || !Number.isFinite(fileUnitPrice) || fileUnitPrice <= 0) throw new Error('Invalid unitPrice');
        if (settlementCurrencyCode === undefined && typeof settlementCurrencyId !== 'number') throw new Error('Invalid settlementCurrency');

        const type = typeof transactionTypeId === 'number'
          ? await em.findOne(FinancialTransactionType, { financialTransactionTypeKey: transactionTypeId })
          : await em.findOne(FinancialTransactionType, { name: transactionType });
        if (!type) throw new Error(`Financial transaction type not found: ${transactionType ?? transactionTypeId}`);
        if (!['BUY', 'DIVIDEND', 'SELL'].includes(type.name)) throw new Error('Invalid transaction type');
        const currency = typeof settlementCurrencyId === 'number'
          ? await em.findOne(Currency, { currencyKey: settlementCurrencyId })
          : await em.findOne(Currency, { code: settlementCurrencyCode });
        if (!currency) throw new Error(`Currency not found: ${settlementCurrencyCode ?? settlementCurrencyId}`);

        // An opening position's total is its cost, which the file's unit cost goes before.
        const isCertificate = row.financialAssetKey.financialAssetTypeKey?.name === SAVINGS_CERTIFICATE_TYPE_NAME && normalized['openingPosition'] !== true;
        const { amountReceived, problem, unitPrice } = isCertificate
          ? certificateImportAmounts(normalized, type.name)
          : { amountReceived: undefined, problem: undefined, unitPrice: fileUnitPrice };

        const existing = await em.findOne(FinancialTransaction, { internalTransactionId: row.internalTransactionId }, { populate: ['portfolioKey', 'financialAssetKey', 'financialTransactionTypeKey', 'settlementCurrencyKey'] });
        if (existing) {
          if (existing.deletedAt == null && !problem && matchesImportedTransaction(existing, session, row, transactionDate, type, currency, externalTransactionId, feeAmount, feeCurrencyId, originalCurrencyId, originalUnitPrice, quantity, unitPrice, amountReceived)) {
            row.status = PortfolioImportRowStatus.IMPORTED;
            row.importedFinancialTransactionKey = existing;
            row.failureReason = undefined;
            row.skipReason = undefined;
            newlyImportedRows += 1;
            noteImportedAsset(row);
            if (!earliestNewlyImportedDate || createdDate(existing) < earliestNewlyImportedDate) earliestNewlyImportedDate = createdDate(existing);
          } else {
            row.status = PortfolioImportRowStatus.DUPLICATE;
            row.importedFinancialTransactionKey = existing;
            row.failureReason = undefined;
            row.skipReason = 'Duplicate internalTransactionId';
          }
          continue;
        }

        if (problem) throw new Error(problem);

        await create(session.appuserKey, {
          amountReceived,
          assetSymbol: row.financialAssetKey.symbol,
          brokerId: session.financialBrokerKey?.financialBrokerKey,
          externalTransactionId: typeof externalTransactionId === 'string' ? externalTransactionId : undefined,
          feeAmount: typeof feeAmount === 'number' && Number.isFinite(feeAmount) ? feeAmount : undefined,
          feeCurrencyId: typeof feeAmount === 'number' && Number.isFinite(feeAmount)
            ? (typeof feeCurrencyId === 'number' && Number.isFinite(feeCurrencyId) ? feeCurrencyId : currency.currencyKey)
            : undefined,
          financialAsset: row.financialAssetKey,
          financialTransactionTypeId: type.financialTransactionTypeKey,
          internalTransactionId: row.internalTransactionId,
          notes: typeof notes === 'string' ? notes : undefined,
          originalCurrencyId: typeof originalCurrencyId === 'number' && Number.isFinite(originalCurrencyId) ? originalCurrencyId : undefined,
          originalUnitPrice: typeof originalUnitPrice === 'number' && Number.isFinite(originalUnitPrice) ? originalUnitPrice : undefined,
          portfolioId: session.portfolioKey.portfolioKey,
          quantity,
          settlementCurrencyId: currency.currencyKey,
          skipMaintenance: true,
          skipStockSplitSync: true,
          tenantId: session.tenantKey.tenantKey,
          transactionDate,
          unitPrice,
        }, em);

        const created = await em.findOne(FinancialTransaction, { internalTransactionId: row.internalTransactionId });
        if (!created) throw new Error('Created financial transaction not found');

        row.status = PortfolioImportRowStatus.IMPORTED;
        row.importedFinancialTransactionKey = created;
        row.failureReason = undefined;
        row.skipReason = undefined;
        newlyImportedRows += 1;
        noteImportedAsset(row);
        if (!earliestNewlyImportedDate || created.transactionDate && created.transactionDate < earliestNewlyImportedDate) earliestNewlyImportedDate = created.transactionDate;
      } catch (error) {
        const created = row.internalTransactionId
          ? await em.findOne(FinancialTransaction, { internalTransactionId: row.internalTransactionId }, { populate: ['portfolioKey', 'financialAssetKey', 'financialTransactionTypeKey', 'settlementCurrencyKey'] })
          : null;
        if (created?.deletedAt != null) {
          row.status = PortfolioImportRowStatus.DUPLICATE;
          row.importedFinancialTransactionKey = created;
          row.failureReason = undefined;
          row.skipReason = 'Duplicate internalTransactionId';
        } else if (created) {
          row.status = PortfolioImportRowStatus.IMPORTED;
          row.importedFinancialTransactionKey = created;
          row.failureReason = undefined;
          row.skipReason = undefined;
          newlyImportedRows += 1;
          noteImportedAsset(row);
          maintenanceFailed = true;
          if (!earliestNewlyImportedDate || created.transactionDate && created.transactionDate < earliestNewlyImportedDate) earliestNewlyImportedDate = created.transactionDate;
        } else {
          const buysAhead = await buysNeededBySale(em, session, row, queue);
          if (buysAhead.length > 0) {
            queue.splice(0, queue.length, ...buysAhead, row, ...queue.filter((pending) => !buysAhead.includes(pending)));
            continue;
          }
          row.status = PortfolioImportRowStatus.FAILED;
          row.failureReason = portfolioRowFailure(error, row.rawJson);
          rowFailures.set(row, importRowFailureClass(error));
        }
      }
    }

      const summary = summarizeRows(rows);
      const rowFailureReason = getFirstRowFailureReason(rows);
      const remainingBlocking = summary.failedRows + summary.duplicateRows + summary.invalidRows + summary.skippedRows + summary.readyRows;
      // Nothing was written and rows wait because of trades added since the preview: those are the person's
      // to decide on, as in the preview, so the import goes back to its review, also when another row failed.
      const backToReview = heldBackRows > 0 && summary.importedRows === 0;
      const nextStatus = summary.importedRows > 0 && remainingBlocking === 0 ? PortfolioImportSessionStatus.SUCCEEDED : summary.importedRows > 0 || backToReview ? PortfolioImportSessionStatus.PARTIAL : PortfolioImportSessionStatus.FAILED;
      // `duplicate_only` carries information the status alone loses, so it is kept
      // as an explicit case; every other terminal kind comes from the shared mapper.
      const sessionTerminalKind: TerminalKind | undefined = backToReview ? undefined : summary.importedRows === 0 && summary.duplicateRows > 0 && remainingBlocking === summary.duplicateRows ? 'duplicate_only' : terminalKind(nextStatus);
      session.status = nextStatus;
      const preservedSummary = session.summaryJson ?? {};
      session.summaryJson = { ...preservedSummary, ...summary, ...(isPositionsSession(session) ? countExistingTradeRows(rows) : {}), ...(backToReview ? { canConfirm: false } : {}), ...(rowFailureReason ? { failureReason: rowFailureReason } : {}), ...(maintenanceFailed ? { importMaintenanceError: MAINTENANCE_FAILURE } : {}), status: nextStatus, terminalKind: sessionTerminalKind };

      const refused = rows.filter((row) => row.status === PortfolioImportRowStatus.FAILED || row.status === PortfolioImportRowStatus.INVALID);
      // Logged and recorded once the transaction commits (below).
      failures = refused.length > 0 ? summarizeImportFailures(refused.map((row) => rowFailures.get(row) ?? importRowFailureClass(row.failureReason))) : undefined;
      await em.persist([session, ...rows]).flush();
      // Recorded once the transaction commits (below), so the analytics write can never abort it.
      if (summary.importedRows > 0) {
        committed = { importer: session.appuserKey, importId: session.correlationId };
      }
      const parserSpecKey = session.columnMappingJson?.['candidateParserSpecKey'];
      const candidateContentHash = session.columnMappingJson?.['candidateParserSpecContentHash'];
      const successfulImport = summary.importedRows > 0 && summary.failedRows === 0 && summary.invalidRows === 0;
      if (successfulImport && typeof parserSpecKey === 'number' && typeof candidateContentHash === 'string' && session.financialBrokerKey) {
        const brokerKey = session.financialBrokerKey.financialBrokerKey;
        const promote = deps.promoteParserSpec ?? ((promotionInput, nestedEm) => portfolioImportParserSpecService.promoteTenantSpec(promotionInput, nestedEm));
        const previousPromotion = session.columnMappingJson?.['parserSpecPromotion'];
        const attemptCount = isRecord(previousPromotion) && typeof previousPromotion['attemptCount'] === 'number' ? previousPromotion['attemptCount'] + 1 : 1;
        const lastAttemptAt = new Date().toISOString();
        session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: { attemptCount, candidateParserSpecKey: parserSpecKey, lastAttemptAt, status: 'pending' } };
        await em.persist(session).flush();
        try {
          const promotion = await em.transactional((nestedEm) => promote({ expectedBrokerKey: brokerKey, expectedContentHash: candidateContentHash, expectedTenantKey: session.tenantKey.tenantKey, parserSpecKey }, nestedEm));
          session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: { attemptCount, candidateParserSpecKey: parserSpecKey, ...(promotion.globalParserSpecKey === undefined ? {} : { globalParserSpecKey: promotion.globalParserSpecKey }), lastAttemptAt, status: promotion.status } };
          await em.persist(session).flush();
        } catch (error) {
          logger.warn({ brokerId: session.financialBrokerKey.financialBrokerKey, error, importSessionId: input.importSessionId, parserSpecKey }, 'Portfolio import parser spec promotion failed');
          Sentry.captureException(error, { extra: { brokerId: session.financialBrokerKey.financialBrokerKey, importSessionId: input.importSessionId, parserSpecKey }, level: 'warning', tags: { stage: 'portfolio-import-parser-spec-promotion' } });
          session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: { attemptCount, candidateParserSpecKey: parserSpecKey, lastAttemptAt, status: 'failed' } };
          await em.persist(session).flush();
        }
      }
      const appliedParserSpecKey = session.columnMappingJson?.['appliedParserSpecKey'];
      const appliedParserSpecContentHash = session.columnMappingJson?.['appliedParserSpecContentHash'];
      if (successfulImport && typeof appliedParserSpecKey === 'number' && typeof appliedParserSpecContentHash === 'string' && appliedParserSpecContentHash === candidateContentHash) {
        const recordSuccess = deps.recordAppliedSpecSuccess ?? ((feedbackInput, feedbackEm) => portfolioImportParserSpecService.recordSpecSuccessByKey(feedbackInput, feedbackEm));
        const previousFeedback = session.columnMappingJson?.['appliedSpecFeedback'];
        const attemptCount = isRecord(previousFeedback) && typeof previousFeedback['attemptCount'] === 'number' ? previousFeedback['attemptCount'] + 1 : 1;
        const lastAttemptAt = new Date().toISOString();
        session.columnMappingJson = { ...(session.columnMappingJson ?? {}), appliedSpecFeedback: { attemptCount, lastAttemptAt, status: 'pending' } };
        await em.persist(session).flush();
        try {
          await em.transactional((nestedEm) => recordSuccess({ contentHash: appliedParserSpecContentHash, parserSpecKey: appliedParserSpecKey }, nestedEm));
          session.columnMappingJson = { ...(session.columnMappingJson ?? {}), appliedSpecFeedback: { attemptCount, lastAttemptAt, status: 'succeeded' } };
          await em.persist(session).flush();
        } catch (error) {
          logger.warn({ error, importSessionId: input.importSessionId, parserSpecKey: appliedParserSpecKey }, 'Portfolio import parser spec success feedback failed');
          session.columnMappingJson = { ...(session.columnMappingJson ?? {}), appliedSpecFeedback: { attemptCount, lastAttemptAt, status: 'failed' } };
          await em.persist(session).flush();
        }
      }
      if (newlyImportedRows > 0 && deps.triggerMaintenance) {
        maintenance = { earliestTransactionDate: earliestNewlyImportedDate, importedAssetKeys: [...importedAssetKeys], portfolioId: session.portfolioKey.portfolioKey, session };
      }
      return { ...summary, status: session.status, terminalKind: sessionTerminalKind };
    }, { clear: true });
    if (failures) logImportNotCommitted({ ...failures, format: 'broker_csv', imported: result.importedRows > 0, importSessionId: input.importSessionId, kind: 'portfolio' });
    // Trigger maintenance *after* the transaction commits so queries on outer `DI.em` can see the
    // newly imported `FinancialTransaction` rows under Postgres MVCC.
    if (maintenance && deps.triggerMaintenance) {
      try {
        await deps.triggerMaintenance({ earliestTransactionDate: maintenance.earliestTransactionDate, importedAssetKeys: maintenance.importedAssetKeys, portfolioId: maintenance.portfolioId });
      } catch {
        const target = (await DI.em.findOne(PortfolioImportSession, { deletedAt: undefined, portfolioImportSessionKey: input.importSessionId })) ?? maintenance.session;
        target.summaryJson = { ...(target.summaryJson ?? {}), importMaintenanceError: MAINTENANCE_FAILURE };
        try {
          await DI.em.persist(target).flush();
        } catch (persistError) { // no-excuse-ok: catch -- the import itself already committed
          logger.warn({ error: persistError, importSessionId: input.importSessionId }, 'Could not persist portfolio import maintenance error');
        }
      }
    }
    if (committed) {
      await recordServiceEvent(DI.em, committed.importer, 'import_committed', {
        format: 'broker_csv',
        kind: 'portfolio',
        result: failures ? 'partial' : 'succeeded',
        ...failures,
      }, { eventId: importCommittedEventId(committed.importId) });
    }
    return result;
  }

  async retryParserSpecPromotion(input: { importSessionId: number }, deps: Pick<FinalizeDeps, 'promoteParserSpec'> = {}) {
    return DI.em.transactional(async (em) => {
      const session = await em.findOne(PortfolioImportSession, { deletedAt: undefined, portfolioImportSessionKey: input.importSessionId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
      if (!session) throw new NotFoundError('Import session not found');
      // Loaded apart, as in `finalizeImportSession`: the lock is for the import alone.
      await em.populate(session, ['financialBrokerKey', 'tenantKey']);
      const previousPromotion = session.columnMappingJson?.['parserSpecPromotion'];
      if (!isRecord(previousPromotion) || typeof previousPromotion['status'] !== 'string') throw new ConflictError('Import session parser spec promotion metadata is incomplete');
      if (['awaiting_finalization', 'conflict', 'ineligible', 'promoted'].includes(previousPromotion['status'])) return previousPromotion;
      if (![PortfolioImportSessionStatus.PARTIAL, PortfolioImportSessionStatus.SUCCEEDED].includes(session.status) || !hasPromotionTerminalEvidence(session.summaryJson)) throw new ConflictError('Import session parser spec promotion cannot be retried before successful finalization');
      if (previousPromotion['status'] !== 'failed' && !(previousPromotion['status'] === 'pending' && isStalePromotionMarker(previousPromotion))) return previousPromotion;
      const parserSpecKey = session.columnMappingJson?.['candidateParserSpecKey'];
      const contentHash = session.columnMappingJson?.['candidateParserSpecContentHash'];
      if (typeof parserSpecKey !== 'number' || typeof contentHash !== 'string' || !session.financialBrokerKey) throw new ConflictError('Import session parser spec promotion metadata is incomplete');
      const brokerKey = session.financialBrokerKey.financialBrokerKey;
      const attemptCount = isRecord(previousPromotion) && typeof previousPromotion['attemptCount'] === 'number' ? previousPromotion['attemptCount'] + 1 : 1;
      const lastAttemptAt = new Date().toISOString();
      session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: { attemptCount, candidateParserSpecKey: parserSpecKey, lastAttemptAt, status: 'pending' } };
      await em.persist(session).flush();
      const promote = deps.promoteParserSpec ?? ((promotionInput, nestedEm) => portfolioImportParserSpecService.promoteTenantSpec(promotionInput, nestedEm));
      try {
        const promotion = await em.transactional((nestedEm) => promote({ expectedBrokerKey: brokerKey, expectedContentHash: contentHash, expectedTenantKey: session.tenantKey.tenantKey, parserSpecKey }, nestedEm));
        const marker = { attemptCount, candidateParserSpecKey: parserSpecKey, ...(promotion.globalParserSpecKey === undefined ? {} : { globalParserSpecKey: promotion.globalParserSpecKey }), lastAttemptAt, status: promotion.status };
        session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: marker };
        await em.persist(session).flush();
        return marker;
      } catch (error) {
        const marker = { attemptCount, candidateParserSpecKey: parserSpecKey, lastAttemptAt, status: 'failed' as const };
        logger.warn({ brokerId: session.financialBrokerKey.financialBrokerKey, error, importSessionId: input.importSessionId, parserSpecKey }, 'Portfolio import parser spec promotion retry failed');
        session.columnMappingJson = { ...(session.columnMappingJson ?? {}), parserSpecPromotion: marker };
        await em.persist(session).flush();
        return marker;
      }
    });
  }
}

function createdDate(transaction: FinancialTransaction) {
  return transaction.transactionDate ?? new Date(0);
}

function getFirstRowFailureReason(rows: PortfolioImportRow[]): string | undefined {
  const failedRow = rows.find((row) => [PortfolioImportRowStatus.FAILED, PortfolioImportRowStatus.INVALID].includes(row.status) && row.failureReason?.trim());
  return failedRow ? portfolioRowFailure(failedRow.failureReason, failedRow.rawJson) : undefined;
}

function hasPromotionTerminalEvidence(summary: Record<string, unknown> | undefined) {
  return typeof summary?.['importedRows'] === 'number' && summary['importedRows'] > 0
    && summary['failedRows'] === 0
    && summary['invalidRows'] === 0
    && (summary['terminalKind'] === 'success' || summary['terminalKind'] === 'partial_success');
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }

function isStalePromotionMarker(marker: Record<string, unknown>) {
  if (typeof marker['lastAttemptAt'] !== 'string') return true;
  const timestamp = Date.parse(marker['lastAttemptAt']);
  return !Number.isFinite(timestamp) || Date.now() - timestamp >= 15 * 60 * 1000;
}

function matchesImportedTransaction(existing: FinancialTransaction, session: PortfolioImportSession, row: PortfolioImportRow, transactionDate: Date, type: FinancialTransactionType, currency: Currency, externalTransactionId: unknown, feeAmount: unknown, feeCurrencyId: unknown, originalCurrencyId: unknown, originalUnitPrice: unknown, quantity: unknown, unitPrice: unknown, amountReceived: number | undefined) {
  return existing.portfolioKey?.portfolioKey === session.portfolioKey.portfolioKey
    && existing.financialAssetKey?.financialAssetKey === row.financialAssetKey?.financialAssetKey
    && existing.financialTransactionTypeKey?.financialTransactionTypeKey === type.financialTransactionTypeKey
    && existing.settlementCurrencyKey.currencyKey === currency.currencyKey
    && existing.transactionDate?.toISOString() === transactionDate.toISOString()
    && existing.quantity === (typeof quantity === 'number' ? normalizePortfolioTransactionQuantity(type.name, quantity) : quantity)
    && existing.externalTransactionId === (typeof externalTransactionId === 'string' ? externalTransactionId : undefined)
    && existing.feeAmount === (typeof feeAmount === 'number' ? feeAmount : undefined)
    && existing.feeCurrencyKey?.currencyKey === (typeof feeAmount === 'number' ? (typeof feeCurrencyId === 'number' ? feeCurrencyId : currency.currencyKey) : undefined)
    && existing.originalCurrencyKey?.currencyKey === (typeof originalCurrencyId === 'number' ? originalCurrencyId : undefined)
    && existing.originalUnitAmount === (typeof originalUnitPrice === 'number' ? originalUnitPrice : undefined)
    && (amountReceived === undefined || existing.settlementAmount === -amountReceived)
    && existing.settlementUnitAmount === (typeof unitPrice === 'number' ? unitPrice : undefined);
}

function summarizeRows(rows: PortfolioImportRow[]) {
  const duplicateRows = rows.filter((row) => row.status === PortfolioImportRowStatus.DUPLICATE).length;
  const failedRows = rows.filter((row) => row.status === PortfolioImportRowStatus.FAILED).length;
  const importedRows = rows.filter((row) => row.status === PortfolioImportRowStatus.IMPORTED).length;
  const invalidRows = rows.filter((row) => row.status === PortfolioImportRowStatus.INVALID).length;
  const readyRows = rows.filter((row) => row.status === PortfolioImportRowStatus.READY).length;
  const skippedRows = rows.filter((row) => row.status === PortfolioImportRowStatus.SKIPPED).length;
  return {
    blockingRows: duplicateRows + failedRows + invalidRows + skippedRows,
    duplicateRows,
    failedRows,
    importableRows: readyRows,
    importedRows,
    invalidRows,
    readyRows,
    skippedRows,
    totalRows: rows.length,
  };
}

/**
 * Settles again which id each row with an order id is stored under. The preview did,
 * but another import may have stored some of the order's trades since, from a file in another order.
 */
async function settleOrderRowIds(em: EntityManager, session: PortfolioImportSession, rows: PortfolioImportRow[]): Promise<void> {
  const context = { brokerId: session.financialBrokerKey?.financialBrokerKey, portfolioId: session.portfolioKey.portfolioKey, tenantId: session.tenantKey.tenantKey };
  const byOrder = new Map<string, (ImportedTradeRow & { row: PortfolioImportRow })[]>();
  for (const row of rows) {
    const normalized = row.normalizedJson;
    const sharedId = row.internalTransactionId && normalized ? orderSharedId(normalized, context) : undefined;
    if (!sharedId || !normalized) continue;
    const order = byOrder.get(sharedId) ?? [];
    byOrder.set(sharedId, order);
    order.push({ normalized, raw: row.rawJson, row, sharedId });
  }
  const isReady = ({ row }: { row: PortfolioImportRow }) => row.status === PortfolioImportRowStatus.READY;
  // Orders whose ids are small numbers are settled against one another, so all of the file takes part.
  const orders = [...byOrder.values()];
  const hasNumbers = orders.some((order) => order.some(isReady) && isSmallNumber(String(order[0]?.normalized['externalTransactionId'])));
  const trades = (hasNumbers ? orders : orders.filter((order) => order.some(isReady))).flat();
  if (trades.length === 0) return;
  // Held until the import commits, so two imports of one order cannot both find it missing.
  await em.getConnection().execute('SELECT pg_advisory_xact_lock(?, ?)', [ADVISORY_LOCK_NAMESPACE.PORTFOLIO_TRADES, session.portfolioKey.portfolioKey], 'run', em.getTransactionContext());
  const identities = await identifyImportRows(em, trades, context);
  for (const [index, { normalized, row }] of trades.entries()) {
    const identity = identities[index];
    if (!identity || identity.repeatsEarlierRow || row.status !== PortfolioImportRowStatus.READY || row.internalTransactionId === identity.internalTransactionId) continue;
    row.internalTransactionId = identity.internalTransactionId;
    row.normalizedJson = { ...normalized, internalTransactionId: identity.internalTransactionId };
  }
}

/**
 * Fetches the stock splits of every asset an importing session's ready rows trade, once each and
 * outside any transaction. A failed fetch is logged and the rows import without it, as a trade
 * recorded by hand does.
 */
async function syncImportAssetStockSplits(importSessionId: number): Promise<void> {
  const rows = await DI.em.fork().find(PortfolioImportRow, {
    deletedAt: undefined,
    financialAssetKey: { $ne: null },
    portfolioImportSessionKey: { deletedAt: undefined, portfolioImportSessionKey: importSessionId, status: PortfolioImportSessionStatus.IMPORTING },
    status: PortfolioImportRowStatus.READY,
  }, { orderBy: { rowNumber: 'asc' }, populate: ['financialAssetKey.financialAssetTypeKey'] });
  const assets = new Map<number, FinancialAsset>();
  for (const row of rows) {
    if (row.financialAssetKey) assets.set(row.financialAssetKey.financialAssetKey, row.financialAssetKey);
  }
  for (const asset of assets.values()) {
    await portfolioTransactionService.syncStockSplitsForTradeAsset(asset);
  }
}

export default new PortfolioImportFinalizeService();
