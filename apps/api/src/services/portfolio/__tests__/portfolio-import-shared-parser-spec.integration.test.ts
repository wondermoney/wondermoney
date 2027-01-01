import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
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
import { PortfolioImportParserSpec, PortfolioImportParserSpecScope, PortfolioImportParserSpecSource, PortfolioImportParserSpecStatus } from '@entity/PortfolioImportParserSpec';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';
import { parseCsvRows } from '@service/account/csv-upload-boundary.service';
import type { PortfolioColumnMapping, PortfolioColumnMappingSuggestion, PortfolioColumnMappingTransformations, PortfolioImportDerivedValues, PortfolioImportFixedValues } from '@service/portfolio/portfolio-csv-column-mapping.schema';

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
import { buildPortfolioCsvShapeFingerprint, buildPortfolioImportParserSpecPayload, GLOBAL_PROMOTION_MIN_TENANTS, hashPortfolioImportParserSpecPayload, PORTFOLIO_IMPORT_SPEC_ENGINE_VERSION, PORTFOLIO_IMPORT_SPEC_SCHEMA_VERSION } from '../portfolio-import-parser-spec.service';
import portfolioImportSessionPreviewService from '../portfolio-import-session-preview.service';
import portfolioImportSessionService from '../portfolio-import-session.service';

/*
 * A broker CSV layout one household confirms can reach other households that pick the same broker
 * and upload a file of the same shape, as a shared (GLOBAL) parser spec. Such a spec suggests the
 * columns only: how the other household's numbers, dates and directions are read stays its own.
 * And a spec is shared only once several households confirmed exactly the same one on their own.
 */
describe('shared broker parser specs', () => {
  const db = useTestDatabase();

  const HEADERS = ['Trade Date', 'Symbol', 'ISIN', 'Quantity', 'Price', 'Currency', 'Action'];
  const MAPPING: PortfolioColumnMapping = { currency: 'Currency', isin: 'ISIN', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Trade Date', transactionType: 'Action', unitPrice: 'Price' };
  const LAYOUT = { dataStartRowIndex: 1, headerRowIndex: 0 };
  /** Comma decimals, dot thousands and month-first dates: rules that suit one household's own file only. */
  const SWAPPED: PortfolioColumnMappingTransformations = { dateFormat: 'MM/dd/yyyy', decimalSeparator: ',', thousandsSeparator: '.' };
  /** A broker's ordinary export: dot decimals, day-first dates. */
  const GENUINE_CSV = [HEADERS.join(','), '10/02/2026,WRLD,XX0000000011,12.5,101.25,EUR,BUY', '11/02/2026,WRLD,XX0000000011,3,99.5,EUR,SELL'].join('\n');

  let broker: FinancialBroker;

  beforeEach(async () => {
    const em = db.em();
    for (const [name, key] of Object.entries(FINANCIAL_TRANSACTION_TYPES)) em.create(FinancialTransactionType, { financialTransactionTypeKey: key, name }, { partial: true });
    const stock = em.create(FinancialAssetType, { name: 'Stock' }, { partial: true });
    broker = em.create(FinancialBroker, { displayName: 'Broker', name: 'broker' }, { partial: true });
    await em.flush();
    const eur = (await em.findOne(Currency, { code: 'EUR' })) ?? em.create(Currency, { code: 'EUR', num: '978' }, { partial: true });
    em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: stock, isin: 'XX0000000011', name: 'World fund', symbol: 'WRLD' }, { partial: true });
    await em.flush();
  });

  /** A household with a portfolio of its own. */
  const seedImporter = async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    const portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return { appuser, household, portfolio };
  };
  type Importer = Awaited<ReturnType<typeof seedImporter>>;

  /** Confirming nothing: what a test hands on when a suggestion it expected is missing, so the assertion after it fails. */
  const emptySuggestion = { columnMapping: {}, derivedValues: {}, fixedValues: {}, layout: LAYOUT, transformations: {} };
  const tenantOf = (household: Household) => ({ tenantKey: household.tenant.tenantKey });
  const fileDeps = (csv: string) => ({ getObjectSize: () => Promise.resolve(csv.length), getObjectText: () => Promise.resolve(csv), parseCsvRows });

  /** A trades session for the broker, uploaded and parsed: it waits for its column mapping. */
  const startSession = async (importer: Importer, csv: string) => {
    const session = await portfolioImportSessionService.createSession({ appuser: importer.appuser, brokerId: broker.financialBrokerKey, correlationId: `shared-spec-${Math.random()}`, portfolioId: importer.portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant: tenantOf(importer.household) });
    session.status = PortfolioImportSessionStatus.PARSING;
    await DI.em.flush();
    await new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId: session.portfolioImportSessionKey }, fileDeps(csv));
    return session.portfolioImportSessionKey;
  };

  const suggest = async (importer: Importer, importSessionId: number, csv: string) => {
    const { getObjectSize, getObjectText } = fileDeps(csv);
    return portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser: importer.appuser, importSessionId, tenant: tenantOf(importer.household) }, { getObjectSize, getObjectText });
  };

  /** What the web client sends back: the suggestion as the person accepted it. */
  const confirm = (importer: Importer, importSessionId: number, csv: string, mapping: Pick<PortfolioColumnMappingSuggestion, 'columnMapping' | 'derivedValues' | 'fixedValues' | 'layout' | 'transformations'>, search: () => Promise<never[]> = () => Promise.resolve([])) =>
    portfolioCsvColumnMappingService.confirmColumnMapping({ appuser: importer.appuser, columnMapping: mapping.columnMapping, derivedValues: mapping.derivedValues, fixedValues: mapping.fixedValues, importSessionId, layout: mapping.layout, tenant: tenantOf(importer.household), transformations: mapping.transformations }, {
      getObjectSize: () => Promise.resolve(csv.length),
      getObjectText: () => Promise.resolve(csv),
      resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search }),
    });

  /** What the confirm transition does before the worker runs: the session is importing. */
  const finalize = async (importSessionId: number) => {
    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    return portfolioImportFinalizeService.finalizeImportSession({ importSessionId });
  };

  /** A household maps a file by hand and imports it. */
  const importByHand = async (importer: Importer, csv: string, transformations: PortfolioColumnMappingTransformations) => {
    const importSessionId = await startSession(importer, csv);
    await confirm(importer, importSessionId, csv, { columnMapping: MAPPING, derivedValues: {}, fixedValues: {}, layout: LAYOUT, transformations });
    const result = await finalize(importSessionId);
    const session = await DI.em.fork().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
    return { promotion: session.columnMappingJson?.['parserSpecPromotion'] as undefined | { status: string }, result };
  };

  const globalSpecs = () => DI.em.fork().find(PortfolioImportParserSpec, { deletedAt: undefined, scope: PortfolioImportParserSpecScope.GLOBAL, status: PortfolioImportParserSpecStatus.ACTIVE });

  interface SharedLayout {
    derivedValues?: PortfolioImportDerivedValues;
    fixedValues?: PortfolioImportFixedValues;
    headers?: string[];
    mapping?: PortfolioColumnMapping;
    transformations: PortfolioColumnMappingTransformations;
  }

  /**
   * A GLOBAL spec for the broker layout, and `agreeing` other households that each confirmed exactly
   * that spec for themselves. With none, it is a GLOBAL spec as an earlier version stored it from
   * one household's import.
   */
  const storeGlobalSpec = async (layout: SharedLayout, agreeing: number = GLOBAL_PROMOTION_MIN_TENANTS) => {
    const headers = layout.headers ?? HEADERS;
    const fingerprint = buildPortfolioCsvShapeFingerprint({ headers, layout: LAYOUT });
    const payload = buildPortfolioImportParserSpecPayload({ columnMapping: layout.mapping ?? MAPPING, derivedValues: layout.derivedValues, fixedValues: layout.fixedValues, headers, layout: LAYOUT, transformations: layout.transformations });
    const em = db.em();
    const sharedBroker = await em.findOneOrFail(FinancialBroker, { financialBrokerKey: broker.financialBrokerKey });
    const row = (scope: PortfolioImportParserSpecScope, tenant?: Household['tenant']) => em.create(PortfolioImportParserSpec, { contentHash: hashPortfolioImportParserSpecPayload(payload), engineVersion: PORTFOLIO_IMPORT_SPEC_ENGINE_VERSION, financialBrokerKey: sharedBroker, headerOrderHash: fingerprint.headerOrderHash, headerSetHash: fingerprint.headerSetHash, normalizedHeadersJson: fingerprint.normalizedHeaders, promotedAt: new Date(), schemaVersion: PORTFOLIO_IMPORT_SPEC_SCHEMA_VERSION, scope, shapeHash: fingerprint.shapeHash, source: PortfolioImportParserSpecSource.USER_CONFIRMED, specJson: payload, status: PortfolioImportParserSpecStatus.ACTIVE, successCount: 1, tenantKey: tenant }, { partial: true });
    const global = row(PortfolioImportParserSpecScope.GLOBAL);
    const agreeingSpecs = [];
    for (let index = 0; index < agreeing; index += 1) agreeingSpecs.push(row(PortfolioImportParserSpecScope.TENANT, (await seedHousehold(em)).tenant));
    await em.flush();
    return { agreeingSpecs, global };
  };

  const tradesOf = (importer: Importer) => DI.em.fork().find(FinancialTransaction, { portfolioKey: { portfolioKey: importer.portfolio.portfolioKey } }, { orderBy: { transactionDate: 'asc' }, populate: ['financialTransactionTypeKey'] });

  it('suggests a shared spec\'s columns without its number, date or direction rules, so another household\'s file imports as written', async () => {
    const { global } = await storeGlobalSpec({ derivedValues: { transactionType: 'quantitySign' }, transformations: SWAPPED });
    const other = await seedImporter();
    const importSessionId = await startSession(other, GENUINE_CSV);

    const { columnMapping: suggestion, mappingSource } = await suggest(other, importSessionId, GENUINE_CSV);

    expect(mappingSource).toBe('saved_spec');
    expect(suggestion).toMatchObject({ columnMapping: MAPPING, derivedValues: {}, fixedValues: {}, layout: LAYOUT, transformations: {} });
    await confirm(other, importSessionId, GENUINE_CSV, suggestion ?? emptySuggestion);
    const rows = await DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });
    expect(rows.map((row) => row.status)).toEqual([PortfolioImportRowStatus.READY, PortfolioImportRowStatus.READY]);
    expect(rows.map((row) => [row.normalizedJson?.['quantity'], row.normalizedJson?.['unitPrice']])).toEqual([[12.5, 101.25], [3, 99.5]]);

    await expect(finalize(importSessionId)).resolves.toMatchObject({ importedRows: 2, status: PortfolioImportSessionStatus.SUCCEEDED });
    // A sale is stored with a negative quantity.
    const trades = await tradesOf(other);
    expect(trades.map((trade) => [trade.financialTransactionTypeKey?.name, trade.quantity, trade.settlementUnitAmount, trade.transactionDate?.toISOString().slice(0, 10)])).toEqual([['BUY', 12.5, 101.25, '2026-02-10'], ['SELL', -3, 99.5, '2026-02-11']]);
    // The shared spec itself stays as it was stored: nothing about it changed for the household.
    await expect(DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { portfolioImportParserSpecKey: global.portfolioImportParserSpecKey })).resolves.toMatchObject({ specJson: { transformations: SWAPPED }, status: PortfolioImportParserSpecStatus.ACTIVE });
  });

  it('suggests a known broker export as it is known, not as other households share it, and leaves their spec unmatched', async () => {
    const revolutHeaders = ['Date', 'Ticker', 'Type', 'Quantity', 'Price per share', 'Total Amount', 'Currency', 'FX Rate'];
    const revolutCsv = [revolutHeaders.join(','), '2026-02-10T10:00:00Z,WRLD,BUY - MARKET,2,EUR 100,EUR 200,EUR,1'].join('\n');
    const { global } = await storeGlobalSpec({ headers: revolutHeaders, mapping: { currency: 'Currency', quantity: 'Quantity', ticker: 'Ticker', totalAmount: 'Total Amount', transactionDate: 'Date', transactionType: 'Type' }, transformations: {} });
    const other = await seedImporter();
    const importSessionId = await startSession(other, revolutCsv);

    const { columnMapping: suggestion, mappingSource } = await suggest(other, importSessionId, revolutCsv);

    expect(mappingSource).toBe('local_heuristic');
    expect(suggestion).toMatchObject({ columnMapping: { unitPrice: 'Price per share' }, detectedBroker: 'Revolut' });
    await expect(DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { portfolioImportParserSpecKey: global.portfolioImportParserSpecKey })).resolves.toMatchObject({ failureCount: 0, lastMatchedAt: null });
  });

  it('still suggests a household\'s own spec with every rule it confirmed', async () => {
    await storeGlobalSpec({ transformations: {} });
    const own = await seedImporter();
    const ownCsv = [HEADERS.join(','), '01/05/2026,WRLD,XX0000000011,1.000,2.500,EUR,BUY'].join('\n');
    await importByHand(own, ownCsv, SWAPPED);

    const importSessionId = await startSession(own, ownCsv);
    const { columnMapping: suggestion, mappingSource } = await suggest(own, importSessionId, ownCsv);

    expect(mappingSource).toBe('saved_spec');
    expect(suggestion?.transformations).toEqual(SWAPPED);
    await confirm(own, importSessionId, ownCsv, suggestion ?? emptySuggestion);
    const [row] = await DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } });
    expect(row?.normalizedJson).toMatchObject({ date: '2026-01-05T00:00:00.000Z', quantity: 1000, unitPrice: 2500 });
  });

  it('never shares one household\'s spec after its own import succeeds', async () => {
    const first = await seedImporter();
    const firstCsv = [HEADERS.join(','), '01/05/2026,WRLD,XX0000000011,10,100,EUR,BUY'].join('\n');

    const { promotion, result } = await importByHand(first, firstCsv, SWAPPED);

    expect(result).toMatchObject({ importedRows: 1, status: PortfolioImportSessionStatus.SUCCEEDED });
    expect(promotion?.status).toBe('ineligible');
    await expect(globalSpecs()).resolves.toEqual([]);
  });

  it(`shares a spec once ${GLOBAL_PROMOTION_MIN_TENANTS} households confirmed the same one`, async () => {
    const importers = [];
    for (let index = 0; index < GLOBAL_PROMOTION_MIN_TENANTS; index += 1) importers.push(await seedImporter());

    const outcomes = [];
    for (const importer of importers) {
      const { promotion } = await importByHand(importer, GENUINE_CSV, {});
      outcomes.push({ globalSpecs: (await globalSpecs()).length, promotion: promotion?.status });
    }

    expect(outcomes).toEqual([...Array.from({ length: GLOBAL_PROMOTION_MIN_TENANTS - 1 }, () => ({ globalSpecs: 0, promotion: 'ineligible' })), { globalSpecs: 1, promotion: 'promoted' }]);
    const globals = await globalSpecs();
    expect(globals).toHaveLength(1);
    expect(globals[0]).toMatchObject({ financialBrokerKey: { financialBrokerKey: broker.financialBrokerKey }, tenantKey: null });
  });

  describe('a file whose currency is in a column name', () => {
    const PRICED_HEADERS = ['Trade Date', 'Symbol', 'ISIN', 'Quantity', 'Price EUR'];
    const PRICED_MAPPING: PortfolioColumnMapping = { isin: 'ISIN', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Trade Date', unitPrice: 'Price EUR' };
    const csvWith = (headers: string[], ...rows: string[]) => [headers.join(','), ...rows].join('\n');

    it('reads the currency again from the household\'s own price column', async () => {
      const headers = [...PRICED_HEADERS, 'Action'];
      await storeGlobalSpec({ fixedValues: { currency: 'EUR' }, headers, mapping: { ...PRICED_MAPPING, transactionType: 'Action' }, transformations: {} });
      const other = await seedImporter();
      const csv = csvWith(headers, '10/02/2026,WRLD,XX0000000011,12.5,101.25,BUY');
      const importSessionId = await startSession(other, csv);

      const { columnMapping: suggestion, mappingSource } = await suggest(other, importSessionId, csv);

      expect(mappingSource).toBe('saved_spec');
      expect(suggestion?.fixedValues).toEqual({ currency: 'EUR' });
      await confirm(other, importSessionId, csv, suggestion ?? emptySuggestion);
      const [row] = await DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } });
      expect(row?.normalizedJson).toMatchObject({ quantity: 12.5, settlementCurrencyCode: 'EUR', transactionType: 'BUY', unitPrice: 101.25 });
    });

    it('offers no shared suggestion when the columns alone leave out the direction, and refuses that mapping with a 400', async () => {
      // Its households read buy or sell from the quantity's sign, a rule a shared spec does not pass on.
      await storeGlobalSpec({ derivedValues: { transactionType: 'quantitySign' }, fixedValues: { currency: 'EUR' }, headers: PRICED_HEADERS, mapping: PRICED_MAPPING, transformations: {} });
      const other = await seedImporter();
      const csv = csvWith(PRICED_HEADERS, '10/02/2026,WRLD,XX0000000011,12.5,101.25');
      const importSessionId = await startSession(other, csv);

      const suggested = await suggest(other, importSessionId, csv);

      // Nothing to accept, so the mobile app stops and asks for the file to be mapped on the web.
      expect(suggested).toMatchObject({ mappingSource: 'disabled' });
      expect(suggested.columnMapping).toBeUndefined();
      // What a client sends when it accepts the columns alone, as an older server suggested them.
      await expect(confirm(other, importSessionId, csv, { columnMapping: PRICED_MAPPING, derivedValues: {}, fixedValues: { currency: 'EUR' }, layout: LAYOUT, transformations: {} })).rejects.toMatchObject({ status: 400 });
    });
  });

  it('counts the buys and sales a household is about to import, without rows still in review or another household\'s', async () => {
    const unknownAsset = '12/02/2026,ZZZQ,XX0000000099,1,5,EUR,BUY';
    const csv = [GENUINE_CSV, '11/02/2026,WRLD,XX0000000011,2,99.5,EUR,BUY', unknownAsset].join('\n');
    const [own, other] = [await seedImporter(), await seedImporter()];
    const previews = [];
    for (const [importer, file] of [[own, csv], [other, GENUINE_CSV]] as const) {
      const importSessionId = await startSession(importer, file);
      await confirm(importer, importSessionId, file, { columnMapping: MAPPING, derivedValues: {}, fixedValues: {}, layout: LAYOUT, transformations: {} }, () => Promise.reject(new Error('The search is down')));
      previews.push({ importer, importSessionId });
    }
    const summaries = await Promise.all(previews.map(async ({ importer, importSessionId }) => (await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId, limit: 1, tenant: tenantOf(importer.household) })).summary));

    expect(summaries).toMatchObject([
      { needsAssetReviewRows: 1, readyRows: 3, readyTrades: { buys: 2, dividends: 0, sales: 1 } },
      { needsAssetReviewRows: 0, readyRows: 2, readyTrades: { buys: 1, dividends: 0, sales: 1 } },
    ]);
  });

  describe('a household\'s own saved layout whose direction is not in a column', () => {
    const SIGNED_HEADERS = ['Trade Date', 'Symbol', 'ISIN', 'Quantity', 'Total EUR'];
    const SIGNED_MAPPING: PortfolioColumnMapping = { isin: 'ISIN', quantity: 'Quantity', ticker: 'Symbol', totalAmount: 'Total EUR', transactionDate: 'Trade Date' };
    /** What the model read into the file, and the household's own choice replaced. */
    const transformations: PortfolioColumnMappingTransformations = { quantitySignIndicatesDirection: true };
    const rowsOf = (importSessionId: number) => DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });

    it('imports the next file as the web client accepts its preview: the sign of the total', async () => {
      const chosen: Pick<PortfolioColumnMappingSuggestion, 'derivedValues' | 'fixedValues'> = { derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'EUR' } };
      const directions = ['BUY', 'SELL'];
      const importer = await seedImporter();
      const first = [SIGNED_HEADERS.join(','), '10/02/2026,WRLD,XX0000000011,2,-200', '11/02/2026,WRLD,XX0000000011,3,300'].join('\n');
      const firstSession = await startSession(importer, first);
      await confirm(importer, firstSession, first, { columnMapping: SIGNED_MAPPING, ...chosen, layout: LAYOUT, transformations });
      expect((await rowsOf(firstSession)).map((row) => row.normalizedJson?.['transactionType'])).toEqual(directions);

      const next = first.replaceAll('/02/2026', '/03/2026');
      const nextSession = await startSession(importer, next);
      await expect(suggest(importer, nextSession, next)).resolves.toMatchObject({ mappingSource: 'saved_spec' });
      const preview = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId: nextSession, limit: 5, tenant: tenantOf(importer.household) });
      await confirm(importer, nextSession, next, { ...emptySuggestion, fixedValues: { currency: 'EUR' }, ...(preview.columnMapping?.suggestion as Partial<PortfolioColumnMappingSuggestion>) });

      expect((await rowsOf(nextSession)).map((row) => [row.normalizedJson?.['settlementCurrencyCode'], row.normalizedJson?.['transactionType']])).toEqual(directions.map((direction) => ['EUR', direction]));
    });

    const fileOf = (...rows: string[]) => [SIGNED_HEADERS.join(','), ...rows].join('\n');
    const ONLY_BUYS = fileOf('10/02/2026,WRLD,XX0000000011,10,1000', '11/02/2026,WRLD,XX0000000011,4,480');
    const BUY_AND_SALE = fileOf('10/03/2026,WRLD,XX0000000011,3,300', '11/03/2026,WRLD,XX0000000011,-2,200');
    const directionsOf = async (importSessionId: number) => (await rowsOf(importSessionId)).map((row) => row.normalizedJson?.['transactionType']);
    const savedSpec = (importer: Importer) => DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { scope: PortfolioImportParserSpecScope.TENANT, status: PortfolioImportParserSpecStatus.ACTIVE, tenantKey: { tenantKey: importer.household.tenant.tenantKey } });
    const chosenFor = (fixedValues: PortfolioImportFixedValues, derivedValues: PortfolioImportDerivedValues = {}) => ({ columnMapping: SIGNED_MAPPING, derivedValues, fixedValues, layout: LAYOUT, transformations: { decimalSeparator: '.' as const } });
    /** A file imported with the person's choices, which saves its layout. */
    const importFirst = async (csv: string, chosen: Parameters<typeof confirm>[3]) => {
      const importer = await seedImporter();
      await confirm(importer, await startSession(importer, csv), csv, chosen);
      return importer;
    };
    /** A session whose stored suggestion is the saved layout as it was offered before its direction was left out. */
    const startWithStoredSuggestion = async (importer: Importer, csv: string, suggestion: Parameters<typeof confirm>[3]) => {
      const importSessionId = await startSession(importer, csv);
      const { contentHash, portfolioImportParserSpecKey } = await savedSpec(importer);
      await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { columnMappingJson: { parserSpecContentHash: contentHash, parserSpecKey: portfolioImportParserSpecKey, source: 'spec', suggestion: { ...suggestion, confidence: 1 }, version: 1 } });
      DI.em.clear();
      return importSessionId;
    };
    const ASKS_FOR_DIRECTION = { message: 'Missing required mapping fields: transactionTypeOrDirectionRule', status: 400 };

    it.each([
      ['all buys', 'BUY', {}],
      ['all sales', 'SELL', {}],
      ['all buys, beside a sign rule the model had suggested', 'BUY', { quantitySignIndicatesDirection: true }],
    ] satisfies [string, 'BUY' | 'SELL', PortfolioColumnMappingTransformations][])('asks for the direction again after a file of %s, and keeps the rest of the layout', async (_, transactionType, rules) => {
      // Confirming still saves the choice with the layout, so this is also a layout saved before it was left out.
      const chosen = chosenFor({ currency: 'EUR', transactionType });
      const importer = await importFirst(ONLY_BUYS, { ...chosen, transformations: { ...chosen.transformations, ...rules } });
      await expect(savedSpec(importer)).resolves.toMatchObject({ specJson: { fixedValues: { transactionType } } });

      const next = await startSession(importer, BUY_AND_SALE);
      const offered = await suggest(importer, next, BUY_AND_SALE);

      // With the columns, the app shows the mapping as unfinished instead of saving it at once.
      expect(offered).toMatchObject({ columnMapping: { columnMapping: SIGNED_MAPPING, derivedValues: {}, layout: LAYOUT, transformations: { dateFormat: 'dd/MM/yyyy', decimalSeparator: '.' } }, columns: SIGNED_HEADERS, mappingSource: 'saved_spec' });
      expect(offered.columnMapping?.fixedValues).toEqual({ currency: 'EUR' });
      expect(offered.columnMapping?.transformations.quantitySignIndicatesDirection).toBeUndefined();
      const preview = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId: next, limit: 5, tenant: tenantOf(importer.household) });
      expect(preview.columnMapping?.suggestion).toMatchObject({ columnMapping: SIGNED_MAPPING, fixedValues: { currency: 'EUR' } });
      expect(preview.columnMapping?.suggestion).not.toHaveProperty('fixedValues.transactionType');
      await expect(confirm(importer, next, BUY_AND_SALE, offered.columnMapping ?? emptySuggestion)).rejects.toMatchObject(ASKS_FOR_DIRECTION);

      await confirm(importer, next, BUY_AND_SALE, { ...(offered.columnMapping ?? emptySuggestion), derivedValues: { transactionType: 'quantitySign' } });
      await expect(directionsOf(next)).resolves.toEqual(['BUY', 'SELL']);
    });

    it('asks each time, and never counts it against the layout', async () => {
      const allBuys = chosenFor({ currency: 'EUR', transactionType: 'BUY' });
      const importer = await importFirst(ONLY_BUYS, allBuys);
      for (const month of ['03', '04', '05', '06']) {
        const csv = ONLY_BUYS.replaceAll('/02/2026', `/${month}/2026`);
        const importSessionId = await startSession(importer, csv);
        const offered = await suggest(importer, importSessionId, csv);
        expect(offered).toMatchObject({ columns: SIGNED_HEADERS, mappingSource: 'saved_spec' });
        // Chosen in this import, the same answer counts at once.
        await confirm(importer, importSessionId, csv, { ...(offered.columnMapping ?? emptySuggestion), fixedValues: allBuys.fixedValues });
        await expect(directionsOf(importSessionId)).resolves.toEqual(['BUY', 'BUY']);
      }
      await expect(savedSpec(importer)).resolves.toMatchObject({ failureCount: 0 });
    });

    it('keeps the fixed currency of a layout that names its directions in a column', async () => {
      const headers = ['Trade Date', 'Symbol', 'ISIN', 'Quantity', 'Total', 'Action'];
      const mapping: PortfolioColumnMapping = { ...SIGNED_MAPPING, totalAmount: 'Total', transactionType: 'Action' };
      const csv = [headers.join(','), '10/02/2026,WRLD,XX0000000011,2,200,BUY'].join('\n');
      const importer = await importFirst(csv, { ...chosenFor({ currency: 'EUR' }), columnMapping: mapping });
      const offered = await suggest(importer, await startSession(importer, csv), csv);

      expect(offered).toMatchObject({ columnMapping: { columnMapping: mapping, fixedValues: { currency: 'EUR' } }, mappingSource: 'saved_spec' });
      expect(offered.columns).toBeUndefined();
    });

    it('asks again when the next file contradicts the sign the person chose', async () => {
      const bySign = chosenFor({ currency: 'EUR' }, { transactionType: 'totalAmountSign' });
      const importer = await importFirst(fileOf('10/02/2026,WRLD,XX0000000011,2,-200', '11/02/2026,WRLD,XX0000000011,3,300'), { ...bySign, transformations: { ...bySign.transformations, quantitySignIndicatesDirection: true } });
      const next = await startSession(importer, BUY_AND_SALE);
      const offered = await suggest(importer, next, BUY_AND_SALE);

      expect(offered).toMatchObject({ columnMapping: { columnMapping: SIGNED_MAPPING, derivedValues: {}, fixedValues: { currency: 'EUR' } }, columns: SIGNED_HEADERS, mappingSource: 'saved_spec' });
      expect(offered.columnMapping?.derivedValues.transactionType).toBeUndefined();
      // Nobody chose the model's rule either.
      expect(offered.columnMapping?.transformations.quantitySignIndicatesDirection).toBeUndefined();
    });

    it.each([
      ['all buys', { fixedValues: { currency: 'EUR', transactionType: 'BUY' } }, ONLY_BUYS],
      ['a sign the file contradicts', { derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'EUR' } }, fileOf('10/02/2026,WRLD,XX0000000011,2,-200', '11/02/2026,WRLD,XX0000000011,3,300')],
    ] satisfies [string, { derivedValues?: PortfolioImportDerivedValues; fixedValues: PortfolioImportFixedValues }, string][])('refuses a remembered direction sent back from an import opened earlier, once: %s', async (_, { derivedValues = {}, fixedValues }: { derivedValues?: PortfolioImportDerivedValues; fixedValues: PortfolioImportFixedValues }, first) => {
      const remembered = chosenFor(fixedValues, derivedValues);
      const importer = await importFirst(first, remembered);
      const next = await startWithStoredSuggestion(importer, BUY_AND_SALE, remembered);

      await expect(confirm(importer, next, BUY_AND_SALE, remembered)).rejects.toMatchObject(ASKS_FOR_DIRECTION);

      await expect(directionsOf(next)).resolves.toEqual([]);
      const preview = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId: next, limit: 5, tenant: tenantOf(importer.household) });
      expect(preview.status).toBe(PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING);
      expect(preview.columnMapping?.suggestion).toMatchObject({ columnMapping: SIGNED_MAPPING, fixedValues: { currency: 'EUR' } });
      expect(preview.columnMapping?.suggestion).not.toHaveProperty('fixedValues.transactionType');
      expect(preview.columnMapping?.suggestion).not.toHaveProperty('derivedValues.transactionType');
      await expect(savedSpec(importer)).resolves.toMatchObject({ failureCount: 0 });
      // Sent again, it is the person's answer.
      await confirm(importer, next, BUY_AND_SALE, remembered);
      await expect(directionsOf(next)).resolves.toHaveLength(2);
    });

    it('takes another direction chosen in an import opened earlier at once', async () => {
      const remembered = chosenFor({ currency: 'EUR', transactionType: 'BUY' });
      const importer = await importFirst(ONLY_BUYS, remembered);
      const next = await startWithStoredSuggestion(importer, BUY_AND_SALE, remembered);

      await confirm(importer, next, BUY_AND_SALE, chosenFor({ currency: 'EUR' }, { transactionType: 'quantitySign' }));
      await expect(directionsOf(next)).resolves.toEqual(['BUY', 'SELL']);
    });
  });

  describe('a sign rule the model suggested, when nobody chose one', () => {
    const SIGNED_HEADERS = ['Trade Date', 'Symbol', 'ISIN', 'Quantity', 'Total EUR'];
    const SIGNED_MAPPING: PortfolioColumnMapping = { isin: 'ISIN', quantity: 'Quantity', ticker: 'Symbol', totalAmount: 'Total EUR', transactionDate: 'Trade Date' };
    /** Every quantity is positive: only the total tells the purchase from the sale. */
    const CSV = [SIGNED_HEADERS.join(','), '10/02/2026,WRLD,XX0000000011,10,-1000', '11/02/2026,WRLD,XX0000000011,4,480'].join('\n');
    const BY_QUANTITY: PortfolioColumnMappingTransformations = { quantitySignIndicatesDirection: true };
    const accepted = { columnMapping: SIGNED_MAPPING, derivedValues: {}, fixedValues: { currency: 'EUR' }, layout: LAYOUT } satisfies Partial<PortfolioColumnMappingSuggestion>;
    const directionsOf = async (importSessionId: number) => (await DI.em.fork().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } })).map((row) => row.normalizedJson?.['transactionType']);

    it('refuses a mapping that still carries it, stops showing it as set, and takes the sign the person then chooses', async () => {
      const importer = await seedImporter();
      const importSessionId = await startSession(importer, CSV);
      // As the model answered before its rules were checked against the file.
      await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { columnMappingJson: { source: 'llm', suggestion: { ...accepted, confidence: 0.9, transformations: { ...BY_QUANTITY, decimalSeparator: '.' } }, version: 1 } });
      DI.em.clear();

      await expect(confirm(importer, importSessionId, CSV, { ...accepted, transformations: BY_QUANTITY })).rejects.toMatchObject({ message: 'Missing required mapping fields: transactionTypeOrDirectionRule', status: 400 });

      await expect(directionsOf(importSessionId)).resolves.toEqual([]);
      const preview = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId, limit: 5, tenant: tenantOf(importer.household) });
      expect(preview.status).toBe(PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING);
      expect(preview.columnMapping?.suggestion).toMatchObject({ columnMapping: SIGNED_MAPPING, transformations: { decimalSeparator: '.' } });
      expect(preview.columnMapping?.suggestion).not.toHaveProperty('transformations.quantitySignIndicatesDirection');

      await confirm(importer, importSessionId, CSV, { ...accepted, derivedValues: { transactionType: 'totalAmountSign' }, transformations: BY_QUANTITY });
      await expect(directionsOf(importSessionId)).resolves.toEqual(['BUY', 'SELL']);
      // The review can name one source only: the rule beside the person's choice is not kept.
      const { columnMapping: reviewed } = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId, limit: 5, tenant: tenantOf(importer.household) });
      expect(reviewed?.confirmed).toMatchObject({ derivedValues: { transactionType: 'totalAmountSign' } });
      expect(reviewed?.confirmed).not.toHaveProperty('transformations.quantitySignIndicatesDirection', true);
    });

    it('shows what an import saved before its rules were checked is about to add, read from its stored rows', async () => {
      const importer = await seedImporter();
      const importSessionId = await startSession(importer, CSV);
      await confirm(importer, importSessionId, CSV, { ...accepted, derivedValues: { transactionType: 'totalAmountSign' }, transformations: {} });
      // As an earlier release left it: the quantity's sign decided, so the sale is stored as a purchase.
      const em = db.em();
      const sale = await em.findOneOrFail(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId }, rowNumber: 2 });
      sale.normalizedJson = { ...sale.normalizedJson, transactionType: 'BUY' };
      const stored = await em.findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
      stored.columnMappingJson = { confirmed: { ...accepted, confirmedAt: '2026-12-31T00:00:00.000Z', transformations: BY_QUANTITY }, source: 'user', version: 1 };
      await em.flush();
      DI.em.clear();

      const preview = await portfolioImportSessionPreviewService.getPreview({ appuser: importer.appuser, importSessionId, limit: 5, tenant: tenantOf(importer.household) });

      expect(preview.summary).toMatchObject({ readyRows: 2, readyTrades: { buys: 2, dividends: 0, sales: 0 } });
      expect(preview.columnMapping?.confirmed).toMatchObject({ fixedValues: { currency: 'EUR' }, transformations: BY_QUANTITY });
    });

    it('offers a layout saved with it without the rule, asks for the direction once, and remembers the answer', async () => {
      const importer = await seedImporter();
      const payload = buildPortfolioImportParserSpecPayload({ ...accepted, headers: SIGNED_HEADERS, transformations: { ...BY_QUANTITY, decimalSeparator: '.' } });
      const fingerprint = buildPortfolioCsvShapeFingerprint({ headers: SIGNED_HEADERS, layout: LAYOUT });
      const em = db.em();
      const saved = em.create(PortfolioImportParserSpec, { contentHash: hashPortfolioImportParserSpecPayload(payload), engineVersion: PORTFOLIO_IMPORT_SPEC_ENGINE_VERSION, financialBrokerKey: await em.findOneOrFail(FinancialBroker, { financialBrokerKey: broker.financialBrokerKey }), headerOrderHash: fingerprint.headerOrderHash, headerSetHash: fingerprint.headerSetHash, normalizedHeadersJson: fingerprint.normalizedHeaders, schemaVersion: PORTFOLIO_IMPORT_SPEC_SCHEMA_VERSION, scope: PortfolioImportParserSpecScope.TENANT, shapeHash: fingerprint.shapeHash, source: PortfolioImportParserSpecSource.USER_CONFIRMED, specJson: payload, status: PortfolioImportParserSpecStatus.ACTIVE, tenantKey: importer.household.tenant }, { partial: true });
      await em.flush();

      const first = await startSession(importer, CSV);
      const offered = await suggest(importer, first, CSV);
      // With the columns, the app lets the person choose instead of saving the suggestion at once.
      expect(offered).toMatchObject({ columnMapping: { ...accepted, transformations: { decimalSeparator: '.' } }, columns: SIGNED_HEADERS, mappingSource: 'saved_spec' });
      expect(offered.columnMapping?.transformations).not.toHaveProperty('quantitySignIndicatesDirection');
      await confirm(importer, first, CSV, { ...(offered.columnMapping ?? emptySuggestion), derivedValues: { transactionType: 'totalAmountSign' } });
      await expect(directionsOf(first)).resolves.toEqual(['BUY', 'SELL']);

      // A month with one sale says nothing about which sign decides, and is not asked about again.
      const next = [SIGNED_HEADERS.join(','), '10/03/2026,WRLD,XX0000000011,2,250'].join('\n');
      const second = await startSession(importer, next);
      const remembered = await suggest(importer, second, next);
      expect(remembered).toMatchObject({ columnMapping: { derivedValues: { transactionType: 'totalAmountSign' } }, mappingSource: 'saved_spec' });
      expect(remembered.columns).toBeUndefined();
      await confirm(importer, second, next, remembered.columnMapping ?? emptySuggestion);
      await expect(directionsOf(second)).resolves.toEqual(['SELL']);
      await expect(DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { portfolioImportParserSpecKey: saved.portfolioImportParserSpecKey })).resolves.toMatchObject({ failureCount: 0 });
    });
  });

  describe('which shared specs are served', () => {
    it('no longer suggests a shared spec stored from one household\'s import', async () => {
      await storeGlobalSpec({ transformations: SWAPPED }, 0);
      const other = await seedImporter();
      const importSessionId = await startSession(other, GENUINE_CSV);

      const { columnMapping: suggestion, mappingSource } = await suggest(other, importSessionId, GENUINE_CSV);

      expect(mappingSource).toBe('local_heuristic');
      expect(suggestion?.transformations).toEqual({});
    });

    const tenantKeyOf = (spec: PortfolioImportParserSpec) => spec.tenantKey?.tenantKey ?? 0;
    const withdraw = {
      'its household is deleted': async (spec: PortfolioImportParserSpec) => { await DI.em.fork().nativeUpdate(Tenant, { tenantKey: tenantKeyOf(spec) }, { deletedAt: new Date() }); },
      'its household is inactive': async (spec: PortfolioImportParserSpec) => { await DI.em.fork().nativeUpdate(Tenant, { tenantKey: tenantKeyOf(spec) }, { recordActive: false }); },
      'its spec has other content': async (spec: PortfolioImportParserSpec) => { await DI.em.fork().nativeUpdate(PortfolioImportParserSpec, { portfolioImportParserSpecKey: spec.portfolioImportParserSpecKey }, { contentHash: 'f'.repeat(64) }); },
      'its spec is for another broker': async (spec: PortfolioImportParserSpec) => {
        const em = db.em();
        const other = em.create(FinancialBroker, { displayName: 'Other broker', name: 'other-broker' }, { partial: true });
        await em.flush();
        await em.nativeUpdate(PortfolioImportParserSpec, { portfolioImportParserSpecKey: spec.portfolioImportParserSpecKey }, { financialBrokerKey: other });
      },
      'its spec is replaced': async (spec: PortfolioImportParserSpec) => { await DI.em.fork().nativeUpdate(PortfolioImportParserSpec, { portfolioImportParserSpecKey: spec.portfolioImportParserSpecKey }, { status: PortfolioImportParserSpecStatus.DEPRECATED }); },
    };

    it.each(Object.keys(withdraw) as (keyof typeof withdraw)[])('stops suggesting a shared spec once fewer households agree on it: %s', async (reason) => {
      const { agreeingSpecs: [first] } = await storeGlobalSpec({ transformations: {} });
      if (first) await withdraw[reason](first);
      const other = await seedImporter();
      const importSessionId = await startSession(other, GENUINE_CSV);

      await expect(suggest(other, importSessionId, GENUINE_CSV)).resolves.toMatchObject({ mappingSource: 'local_heuristic' });
    });

    it('replaces a shared spec its households no longer agree on with the one they do', async () => {
      const { global: stale } = await storeGlobalSpec({ transformations: SWAPPED }, 0);
      const importers = [];
      for (let index = 0; index < GLOBAL_PROMOTION_MIN_TENANTS; index += 1) importers.push(await seedImporter());

      const outcomes = [];
      for (const importer of importers) outcomes.push((await importByHand(importer, GENUINE_CSV, {})).promotion?.status);

      expect(outcomes.at(-1)).toBe('promoted');
      const [current] = await globalSpecs();
      expect(current?.specJson).toMatchObject({ transformations: { dateFormat: 'dd/MM/yyyy' } });
      expect(current?.supersedesSpecKey?.portfolioImportParserSpecKey).toBe(stale.portfolioImportParserSpecKey);
      await expect(DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { portfolioImportParserSpecKey: stale.portfolioImportParserSpecKey })).resolves.toMatchObject({ status: PortfolioImportParserSpecStatus.DEPRECATED });
    });

    it('keeps a shared spec its households still agree on when a different one gathers agreement too', async () => {
      const { global: first } = await storeGlobalSpec({ transformations: SWAPPED });
      const importers = [];
      for (let index = 0; index < GLOBAL_PROMOTION_MIN_TENANTS; index += 1) importers.push(await seedImporter());

      const outcomes = [];
      for (const importer of importers) outcomes.push((await importByHand(importer, GENUINE_CSV, {})).promotion?.status);

      expect(outcomes.at(-1)).toBe('conflict');
      await expect(globalSpecs()).resolves.toMatchObject([{ portfolioImportParserSpecKey: first.portfolioImportParserSpecKey }]);
    });
  });

  it('keeps a saved mapping whose files hold trades refused only for their date, and still counts one that misreads them', async () => {
    const importer = await seedImporter();
    await importByHand(importer, GENUINE_CSV, {});
    const savedSpec = () => DI.em.fork().findOneOrFail(PortfolioImportParserSpec, { scope: PortfolioImportParserSpecScope.TENANT, tenantKey: { tenantKey: importer.household.tenant.tenantKey } });
    const reuse = async (row: string) => {
      const csv = [GENUINE_CSV, row].join('\n');
      const importSessionId = await startSession(importer, csv);
      const { columnMapping, mappingSource } = await suggest(importer, importSessionId, csv);
      expect(mappingSource).toBe('saved_spec');
      return confirm(importer, importSessionId, csv, columnMapping ?? emptySuggestion);
    };

    for (const day of ['10/02/2126', '11/02/2126', '10/02/1826']) await expect(reuse(`${day},WRLD,XX0000000011,1,100,EUR,BUY`)).resolves.toMatchObject({ invalidRows: 1 });
    await expect(savedSpec()).resolves.toMatchObject({ failureCount: 0, status: PortfolioImportParserSpecStatus.ACTIVE });

    await reuse('10/02/2026,WRLD,XX0000000011,not a number,100,EUR,BUY');
    await expect(savedSpec()).resolves.toMatchObject({ failureCount: 1 });
  });
});
