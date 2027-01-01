import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { FinancialTransactionType } from '@entity/FinancialTransactionType';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { parseCsvRows } from '@service/account/csv-upload-boundary.service';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('../asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import portfolioCsvColumnMappingService from '../portfolio-csv-column-mapping.service';
import PortfolioCsvParsePreviewService from '../portfolio-csv-parse-preview.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import portfolioImportFinalizeService from '../portfolio-import-finalize.service';
import portfolioImportSessionPreviewService from '../portfolio-import-session-preview.service';
import portfolioImportSessionService from '../portfolio-import-session.service';

/*
 * A Revolut stocks account statement imports as it comes from Revolut: its columns are known, so
 * the mapping is suggested whole, and its rows that are not trades (money in and out, fees, tax,
 * splits, transfers) are left out without holding back the trades. Invented data only.
 */
const STATEMENT = [
  'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate',
  '2024-01-02T10:11:12.345678Z,,CASH TOP-UP,,,USD 500,USD,1.08',
  '2024-01-03T14:00:00.123Z,ACME,BUY - MARKET,0.12345678,USD 100,USD 12.35,USD,1.08',
  '2024-01-04T14:00:00Z,ACME,BUY - LIMIT,2,USD 90,USD 180,USD,1.09',
  '2024-01-05T14:00:00Z,ACME,BUY - MARKET,10,USD 100,"USD 1,000",USD,1.09',
  '2024-02-01T09:00:00Z,ACME,DIVIDEND,,,USD 1.5,USD,1.10',
  '2024-02-01T09:00:00Z,ACME,DIVIDEND TAX (CORRECTION),,,USD -0.2,USD,1.10',
  '2024-02-02T09:00:00Z,ACME,CUSTODY FEE,,,USD -0.5,USD,1.10',
  '2024-02-03T09:00:00Z,ACME,COMMISSION REFUND,,,USD 0.1,USD,1.10',
  '2024-03-01T15:00:00Z,ACME,SELL - MARKET,1,USD 110,USD 110,USD,1.08',
  '2024-03-02T09:00:00Z,ACME,STOCK SPLIT,2,,,USD,1.08',
  '2024-03-03T09:00:00Z,,TRANSFER FROM OTHER ACCOUNT,,,USD 10,USD,1.08',
  '2024-03-04T09:00:00Z,,CASH WITHDRAWAL,,,USD -50,USD,1.08',
].join('\n');

describe('importing a Revolut stocks statement', () => {
  const db = useTestDatabase();

  beforeEach(async () => {
    const em = db.em();
    for (const [name, key] of Object.entries(FINANCIAL_TRANSACTION_TYPES)) em.create(FinancialTransactionType, { financialTransactionTypeKey: key, name }, { partial: true });
    const stock = em.create(FinancialAssetType, { name: 'Stock' }, { partial: true });
    em.create(FinancialBroker, { displayName: 'Revolut', name: 'revolut' }, { partial: true });
    await em.flush();
    const usd = (await em.findOne(Currency, { code: 'USD' })) ?? em.create(Currency, { code: 'USD', num: '840' }, { partial: true });
    em.create(FinancialAsset, { currencyKey: usd, financialAssetTypeKey: stock, name: 'Acme Corp', symbol: 'ACME' }, { partial: true });
    await em.flush();
  });

  it('suggests every column, leaves out what is not a trade, and imports the trades and the dividend', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: appuser, tenantKey: household.tenant }, { partial: true });
    const broker = await em.findOneOrFail(FinancialBroker, { name: 'revolut' });
    await em.flush();
    const tenant = { tenantKey: household.tenant.tenantKey };
    const file = { getObjectSize: () => Promise.resolve(STATEMENT.length), getObjectText: () => Promise.resolve(STATEMENT) };

    const session = await portfolioImportSessionService.createSession({ appuser, brokerId: broker.financialBrokerKey, correlationId: 'revolut-statement', portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
    session.status = PortfolioImportSessionStatus.PARSING;
    await DI.em.flush();
    const importSessionId = session.portfolioImportSessionKey;
    await new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId }, { ...file, parseCsvRows });

    const { columnMapping: suggestion, mappingSource } = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser, importSessionId, tenant }, file);
    expect(mappingSource).toBe('local_heuristic');
    expect(suggestion?.detectedBroker).toBe('Revolut');
    if (!suggestion) return;

    const confirmed = await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser, columnMapping: suggestion.columnMapping, derivedValues: suggestion.derivedValues, fixedValues: suggestion.fixedValues, importSessionId, layout: suggestion.layout, tenant, transformations: suggestion.transformations }, {
      ...file,
      resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([]) }),
    });

    expect(confirmed).toMatchObject({ canConfirm: true, invalidRows: 0, needsAssetReviewRows: 0, readyRows: 5, skippedRows: 7 });
    await expect(portfolioImportSessionPreviewService.getPreview({ appuser, importSessionId, limit: 1, tenant })).resolves.toMatchObject({ summary: { readyRows: 5, readyTrades: { buys: 3, dividends: 1, sales: 1 } } });
    const rows = await DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });
    const afterConfirm = await DI.em.fork().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
    expect(afterConfirm.summaryJson?.['skippedRowReasons']).toEqual([{ reason: 'cash_movement', rows: 2 }, { reason: 'fee', rows: 2 }, { reason: 'withheld_tax', rows: 1 }, { reason: 'stock_split', rows: 1 }, { reason: 'transfer', rows: 1 }]);
    expect(rows.filter((row) => row.status === PortfolioImportRowStatus.SKIPPED).map((row) => row.rawJson['Type'])).toEqual(['CASH TOP-UP', 'DIVIDEND TAX (CORRECTION)', 'CUSTODY FEE', 'COMMISSION REFUND', 'STOCK SPLIT', 'TRANSFER FROM OTHER ACCOUNT', 'CASH WITHDRAWAL']);

    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    await expect(portfolioImportFinalizeService.finalizeImportSession({ importSessionId })).resolves.toMatchObject({ importedRows: 5 });
    const imported = await portfolioImportSessionPreviewService.getPreview({ appuser, importSessionId, limit: 1, tenant });
    expect(imported.summary.readyTrades).toBeUndefined();

    const transactions = await DI.em.fork().find(FinancialTransaction, { portfolioKey: { portfolioKey: portfolio.portfolioKey } }, { orderBy: { transactionDate: 'asc' }, populate: ['financialTransactionTypeKey', 'settlementCurrencyKey'] });
    // A sale is stored with a negative quantity; a dividend without a share count is one payment.
    expect(transactions.map((transaction) => [transaction.financialTransactionTypeKey?.name, transaction.quantity, transaction.settlementUnitAmount, transaction.settlementCurrencyKey.code, transaction.transactionDate?.toISOString()])).toEqual([
      ['BUY', 0.12345678, 100, 'USD', '2024-01-03T14:00:00.123Z'],
      ['BUY', 2, 90, 'USD', '2024-01-04T14:00:00.000Z'],
      ['BUY', 10, 100, 'USD', '2024-01-05T14:00:00.000Z'],
      ['DIVIDEND', 1, 1.5, 'USD', '2024-02-01T09:00:00.000Z'],
      ['SELL', -1, 110, 'USD', '2024-03-01T15:00:00.000Z'],
    ]);
  });

  it("offers the household's own corrected mapping for their next statement, ahead of the known layout", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: appuser, tenantKey: household.tenant }, { partial: true });
    const broker = await em.findOneOrFail(FinancialBroker, { name: 'revolut' });
    await em.flush();
    const tenant = { tenantKey: household.tenant.tenantKey };
    const file = { getObjectSize: () => Promise.resolve(STATEMENT.length), getObjectText: () => Promise.resolve(STATEMENT) };
    const upload = async (correlationId: string) => {
      const session = await portfolioImportSessionService.createSession({ appuser, brokerId: broker.financialBrokerKey, correlationId, portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
      session.status = PortfolioImportSessionStatus.PARSING;
      await DI.em.flush();
      await new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId: session.portfolioImportSessionKey }, { ...file, parseCsvRows });
      return session.portfolioImportSessionKey;
    };

    const first = await upload('first-statement');
    const { columnMapping: known } = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser, importSessionId: first, tenant }, file);
    if (!known) throw new Error('expected the known Revolut layout');
    // The person reads trades from their totals alone, so the price column is unmapped. Their
    // mapping names no separators, as one saved before the known layout stated them.
    const corrected = { ...known.columnMapping, unitPrice: undefined };
    await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser, columnMapping: corrected, derivedValues: known.derivedValues, fixedValues: known.fixedValues, importSessionId: first, layout: known.layout, tenant, transformations: {} }, {
      ...file,
      resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([]) }),
    });

    const second = await upload('second-statement');
    const suggested = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser, importSessionId: second, tenant }, file);

    expect(suggested.mappingSource).toBe('saved_spec');
    expect(suggested.columnMapping?.columnMapping.unitPrice).toBeUndefined();
    expect(suggested.columnMapping?.columnMapping.totalAmount).toBe('Total Amount');
    // The known layout's separators fill in what the saved mapping leaves unset.
    expect(suggested.columnMapping?.transformations).toMatchObject({ decimalSeparator: '.', thousandsSeparator: ',' });
  });

  it('keeps offering the known layout to a household that accepted it unchanged, so later fixes to it reach them', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: appuser, tenantKey: household.tenant }, { partial: true });
    const broker = await em.findOneOrFail(FinancialBroker, { name: 'revolut' });
    await em.flush();
    const tenant = { tenantKey: household.tenant.tenantKey };
    const file = { getObjectSize: () => Promise.resolve(STATEMENT.length), getObjectText: () => Promise.resolve(STATEMENT) };
    const upload = async (correlationId: string) => {
      const session = await portfolioImportSessionService.createSession({ appuser, brokerId: broker.financialBrokerKey, correlationId, portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
      session.status = PortfolioImportSessionStatus.PARSING;
      await DI.em.flush();
      await new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId: session.portfolioImportSessionKey }, { ...file, parseCsvRows });
      return session.portfolioImportSessionKey;
    };

    const first = await upload('first-statement');
    const { columnMapping: known } = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser, importSessionId: first, tenant }, file);
    if (!known) throw new Error('expected the known Revolut layout');
    // The same columns, saved with the settings an earlier version of the layout had.
    await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser, columnMapping: known.columnMapping, derivedValues: known.derivedValues, fixedValues: known.fixedValues, importSessionId: first, layout: known.layout, tenant, transformations: { dateFormat: 'dd/MM/yyyy' } }, {
      ...file,
      resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([]) }),
    });

    const second = await upload('second-statement');
    const suggested = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser, importSessionId: second, tenant }, file);

    expect(suggested.mappingSource).toBe('local_heuristic');
    expect(suggested.columnMapping?.detectedBroker).toBe('Revolut');
    expect(suggested.columnMapping?.transformations).toEqual({ decimalSeparator: '.', thousandsSeparator: ',' });
  });
});
