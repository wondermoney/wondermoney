import { describe, expect, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { randomUUID } from 'node:crypto';

import { addCategory, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FinancialBroker } from '@entity/FinancialBroker';
import { PortfolioImportAssetCandidate } from '@entity/PortfolioImportAssetCandidate';
import { PortfolioImportAssetGroup, PortfolioImportAssetGroupSelectedAction, PortfolioImportAssetGroupStatus } from '@entity/PortfolioImportAssetGroup';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { TransactionImportRow, TransactionImportRowDecision, TransactionImportRowStatus } from '@entity/TransactionImportRow';
import { TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import portfolioImportRoutes from '@route/portfolio-import-session';
import transactionImportRoutes from '@route/transaction-import';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

const DAY = 86_400_000;

describe('the import session responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const portfolioImports = tenantHttp('/v1/portfolio-import-sessions', portfolioImportRoutes);
  const transactionImports = tenantHttp('/v1/transaction-import-sessions', transactionImportRoutes);

  const portfolioImport = async (household: Household, input: Partial<PortfolioImportSession>) => {
    const { asset, em, portfolio } = await seedPortfolio(db.em(), household);
    const broker = em.create(FinancialBroker, { displayName: 'Example Broker', name: 'example-broker' }, { partial: true });
    const session = em.create(PortfolioImportSession, { appuserKey: household.appuser, correlationId: randomUUID(), financialBrokerKey: broker, portfolioKey: portfolio, s3Bucket: 'files', s3Key: 'upload.csv', tenantKey: household.tenant, ...input }, { partial: true });
    await em.flush();
    return { asset, em, path: `/v1/portfolio-import-sessions/${session.portfolioImportSessionKey}`, session };
  };

  /** A positions file with an asset matched by its identity and venue, one nobody recognized, and a row of every kind. */
  const reviewedPortfolioImport = async (household: Household) => {
    const mapping = { assetName: 'Name', brokerExchange: 'Venue', currency: 'Currency', externalTransactionId: 'Id', feeAmount: 'Fee', isin: 'ISIN', quantity: 'Units', ticker: 'Symbol', totalAmount: 'Total', transactionDate: 'Date', transactionType: 'Side', unitPrice: 'Price' };
    const layout = { dataStartRowIndex: 1, footerMatchers: ['Total'], footerRowCount: 1, headerRowIndex: 0 };
    const transformations = { dateFormat: 'yyyy-MM-dd', decimalSeparator: ',', negativeAmountMeansBuy: true, quantitySignIndicatesDirection: false, thousandsSeparator: '.' };
    const { asset, em, path, session } = await portfolioImport(household, {
      columnMappingJson: {
        confirmed: { asOfDate: '2026-12-31', columnMapping: mapping, confirmedAt: new Date().toISOString(), derivedValues: {}, fixedValues: { transactionType: 'BUY' }, layout, transformations },
        suggestion: { columnMapping: mapping, confidence: 0.6, derivedValues: { transactionType: 'quantitySign' }, detectedBroker: 'Example Broker', fixedValues: { currency: 'EUR', transactionType: 'BUY' }, layout, transformations, warnings: [] },
        warning: 'unavailable',
      },
      importType: PortfolioImportSessionType.POSITIONS,
      status: PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW,
      summaryJson: {
        assetGroups: { ambiguousGroups: 0, matchedGroups: 1, providerErrorGroups: 0, totalGroups: 2, unmatchedGroups: 1 },
        blockingRows: 1,
        failureReason: 'No supported assets were found',
        skippedRowReasons: [{ reason: 'fee', rows: 2 }],
        terminalKind: 'partial_success',
        totalRows: 8,
        unsupportedAssets: [{ skippedRows: 1, symbol: 'XYZ' }],
      },
    });
    const matched = em.create(PortfolioImportAssetGroup, { brokerAssetName: 'Example fund', brokerExchange: 'XAMS', brokerTicker: 'EXF', currency: 'EUR', identityHash: randomUUID(), isin: 'IE00B4L5Y983', portfolioImportSessionKey: session, resolutionReason: 'isin_match', selectedAction: PortfolioImportAssetGroupSelectedAction.USE_CANDIDATE, selectedFinancialAssetKey: asset, status: PortfolioImportAssetGroupStatus.MATCHED }, { partial: true });
    em.create(PortfolioImportAssetCandidate, { confidence: 0.98, currency: 'EUR', exchange: 'XAMS', hasPriceHistory: true, isin: 'IE00B4L5Y983', name: 'Example fund', portfolioImportAssetGroupKey: matched, provider: 'example', symbol: 'EXF.AS' }, { partial: true });
    em.create(PortfolioImportAssetCandidate, { portfolioImportAssetGroupKey: matched, provider: 'example', rejectedReason: 'currency_mismatch' }, { partial: true });
    em.create(PortfolioImportAssetGroup, { identityHash: randomUUID(), portfolioImportSessionKey: session, status: PortfolioImportAssetGroupStatus.UNMATCHED }, { partial: true });
    const statuses = [PortfolioImportRowStatus.READY, PortfolioImportRowStatus.DUPLICATE, PortfolioImportRowStatus.INVALID, PortfolioImportRowStatus.NEEDS_ASSET_REVIEW, PortfolioImportRowStatus.FAILED];
    for (const [index, status] of statuses.entries()) {
      em.create(PortfolioImportRow, { assetGroupKey: matched, failureReason: 'invalid mapped number', financialAssetKey: asset, internalTransactionId: `row-${index}`, normalizedJson: { existingTrades: true, quantity: 2 }, portfolioImportSessionKey: session, rawJson: { Symbol: 'EXF' }, rowNumber: index + 1, skipReason: 'existing_trades', status }, { partial: true });
      em.create(PortfolioImportRow, { portfolioImportSessionKey: session, rawJson: {}, rowNumber: index + 11, status }, { partial: true });
    }
    await em.flush();
    return path;
  };

  const transactionImport = async (household: Household, input: Partial<TransactionImportSession>) => {
    const em = db.em();
    const publicId = randomUUID();
    const session = em.create(TransactionImportSession, { accountKey: household.account, appuserKey: household.appuser, expiresAt: new Date(Date.now() + DAY), format: 'statement', publicId, s3Bucket: 'files', s3Key: 'upload.csv', status: TransactionImportSessionStatus.READY, tenantKey: household.tenant, ...input }, { partial: true });
    await em.flush();
    return { em, path: `/v1/transaction-import-sessions/${publicId}`, session };
  };

  /** A file with its accounts and categories mapped, and rows that repeat a transaction, can't be read and import. */
  const reviewedTransactionImport = async (household: Household) => {
    const category = await addCategory(db.em(), household, 'Groceries');
    const { em, path, session } = await transactionImport(household, {
      accountMapping: { Everyday: household.account.accountKey },
      categoryMapping: { 'Food: Groceries': category.categoryKey, 'Food: Other': null },
      committedAt: new Date(),
      correlationId: randomUUID(),
      errorCode: 'example_error',
      fileName: 'statement.pdf',
      format: 'pdf',
      sourceAccounts: [{ currency: 'EUR', label: 'Everyday', rowCount: 2, suggestedAccountId: household.account.accountKey }],
      sourceCategories: [{ group: 'Food', label: 'Food: Groceries', name: 'Groceries', rowCount: 1, suggestedCategoryId: category.categoryKey }],
      statementExtraction: { pageCount: 2, pagesRead: 2, reconciliation: { closingBalance: 90, currency: 'EUR', difference: 0, openingBalance: 100, rowsTotal: -10, status: 'matched' } },
      warnings: [{ code: 'skipped_lines', detail: '2 lines', sourceRow: 4 }],
    });
    const repeated = await addTransaction(em, household, { amount: -10, date: new Date(), status: 'BOOKED' });
    const normalized = { amount: -10, categoryLabel: 'Food: Groceries', currency: 'EUR', date: new Date().toISOString(), description: 'Shop', externalId: 'row-1', merchant: 'Corner shop', sourceAccountLabel: 'Everyday', transferAccountLabel: 'Savings' };
    const shared = { raw: { description: 'Shop' }, transactionImportSessionKey: session };
    em.create(TransactionImportRow, { ...shared, decision: TransactionImportRowDecision.SKIP, matchedTransactionKey: repeated, normalized, sourceRow: 1, status: TransactionImportRowStatus.POSSIBLE_DUPLICATE, targetAccountKey: household.account }, { partial: true });
    em.create(TransactionImportRow, { ...shared, error: 'invalid_date', sourceRow: 2, status: TransactionImportRowStatus.INVALID }, { partial: true });
    await em.flush();
    return path;
  };

  const cases: DocumentedCase[] = [
    {
      call: async (household) => portfolioImports.as(household.appuser).get(await reviewedPortfolioImport(household)),
      route: 'GET /v1/portfolio-import-sessions/:importSessionId',
      sends: { columnMapping: { confirmed: { fixedValues: { transactionType: 'BUY' } }, suggestion: { derivedValues: { transactionType: 'quantitySign' }, fixedValues: { currency: 'EUR', transactionType: 'BUY' } } } },
      variant: 'under review',
    },
    {
      call: async (household) => portfolioImports.as(household.appuser).get((await portfolioImport(household, { financialBrokerKey: undefined, status: PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING })).path),
      emptyLists: ['assetGroups'],
      route: 'GET /v1/portfolio-import-sessions/:importSessionId',
      sends: { aiMappingAvailable: expect.any(Boolean) as boolean },
      variant: 'columns to map',
    },
    {
      call: async (household) => portfolioImports.as(household.appuser).get((await portfolioImport(household, { status: PortfolioImportSessionStatus.FAILED, summaryJson: { readFailure: 'storage' } })).path),
      emptyLists: ['assetGroups'],
      route: 'GET /v1/portfolio-import-sessions/:importSessionId',
      sends: { summary: { failureClass: 'storage' } },
      variant: 'unread',
    },
    {
      call: async (household) => transactionImports.as(household.appuser).get(`${await reviewedTransactionImport(household)}?page=1&pageSize=10`),
      route: 'GET /v1/transaction-import-sessions/:importId',
      variant: 'under review',
    },
    {
      call: async (household) => transactionImports.as(household.appuser).get((await transactionImport(household, { status: TransactionImportSessionStatus.WAITING_FOR_UPLOAD })).path),
      route: 'GET /v1/transaction-import-sessions/:importId',
      variant: 'awaiting its file',
    },
    {
      call: async (household) => transactionImports.as(household.appuser).get((await transactionImport(household, { committedAt: new Date(), detailsDeletedAt: new Date(), status: TransactionImportSessionStatus.SUCCEEDED })).path),
      route: 'GET /v1/transaction-import-sessions/:importId',
      variant: 'committed, its details deleted',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
