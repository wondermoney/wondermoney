import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { handWrittenXlsx } from '@app/__tests__/__helpers__/xlsx-fixtures';
import { Appuser } from '@entity/Appuser';

const mocked = vi.hoisted(() => ({
  findActiveSpecForShape: vi.fn(),
  getLimitedCsvObjectText: vi.fn(),
  getOwnedSession: vi.fn(),
  isExpired: vi.fn(),
  parseCsvRows: vi.fn(),
  persist: vi.fn().mockReturnThis(),
  recordSpecFailure: vi.fn(),
  recordSpecSuccess: vi.fn(),
  requestPortfolioColumnMappingSuggestion: vi.fn(),
  resolveImportSessionAssets: vi.fn(),
  resolveSpecColumnMapping: vi.fn(),
}));

vi.mock('@app/database/di', () => ({ DI: { em: { flush: vi.fn().mockResolvedValue(undefined), persist: mocked.persist } } }));
vi.mock('@service/account/csv-upload-boundary.service', async (importOriginal) => ({ ...(await importOriginal<typeof import('@service/account/csv-upload-boundary.service')>()), getLimitedCsvObjectText: mocked.getLimitedCsvObjectText, parseCsvRows: mocked.parseCsvRows }));
vi.mock('../portfolio-import-session.service', () => ({ default: { getOwnedSession: mocked.getOwnedSession, isExpired: mocked.isExpired, saveIfStill: async (_session: unknown, _status: unknown, entities: object[]) => { const { DI } = await import('@app/database/di'); for (const entity of entities) DI.em.persist(entity); await DI.em.flush(); } } }));
vi.mock('../portfolio-import-asset-resolution.service', () => ({ default: { resolveImportSessionAssets: mocked.resolveImportSessionAssets } }));
vi.mock('../portfolio-import-parser-spec.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: { findActiveSpecForShape: mocked.findActiveSpecForShape, recordSpecFailure: mocked.recordSpecFailure, recordSpecSuccess: mocked.recordSpecSuccess },
  parsePortfolioImportParserSpecPayload: (value: unknown) => value,
  recordSpecFailure: mocked.recordSpecFailure,
  resolveSpecColumnMapping: mocked.resolveSpecColumnMapping,
}));
vi.mock('../portfolio-csv-column-mapping-openai', () => ({
  requestPortfolioColumnMappingSuggestion: mocked.requestPortfolioColumnMappingSuggestion,
  sanitizePortfolioColumnMappingPromptInput: (input: { headers: string[]; rowShapes?: { cellCount: number; emptyCellCount: number; nonEmptyCellCount: number }[]; sampleRows?: { emptyCellCount: number; hasNumericCells: boolean; hasTextCells: boolean; headerCount: number; nonEmptyCellCount: number; rowIndex: number; }[] }) => ({
    headers: input.headers.slice(0, 40).map((header) => header.slice(0, 80)),
    rowShapes: (input.rowShapes ?? []).slice(0, 12),
    sampleRows: (input.sampleRows ?? []).slice(0, 5),
  }),
}));

describe('portfolio csv column mapping service', () => {
  beforeEach(() => {
    vi.resetModules();
    mocked.getLimitedCsvObjectText.mockReset();
    mocked.parseCsvRows.mockReset();
    mocked.persist.mockReset();
    mocked.persist.mockReturnThis();
    mocked.getOwnedSession.mockReset();
    mocked.isExpired.mockReset();
    mocked.isExpired.mockReturnValue(false);
    mocked.requestPortfolioColumnMappingSuggestion.mockReset();
    mocked.findActiveSpecForShape.mockReset();
    mocked.recordSpecFailure.mockReset();
    mocked.recordSpecSuccess.mockReset();
    mocked.resolveSpecColumnMapping.mockReset();
    mocked.resolveImportSessionAssets.mockReset();
  });

  const buildSession = (overrides: Partial<Record<string, unknown>> = {}) => ({ columnMappingJson: undefined, portfolioImportSessionKey: 11, s3Bucket: 'bucket', s3Key: 'key.csv', status: 'needs_column_mapping', summaryJson: {}, ...overrides });
  const completeResolvedMapping = { assetName: 'Asset', currency: 'Currency', quantity: 'Qty', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price' };

  it('calls llm even when generic headers look deterministic and no spec matches', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2024-01-01', Price: '2', Qty: '1' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, detectedBroker: null, layout: { dataStartRowIndex: 1, footerMatchers: null, footerRowCount: null, headerRowIndex: 0 }, transformations: { dateFormat: null, decimalSeparator: null, negativeAmountMeansBuy: null, quantitySignIndicatesDirection: null, thousandsSeparator: null }, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ columnMapping: { confidence: 0.8 }, importSessionId: 11, mappingSource: 'llm', status: 'needs_column_mapping' });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ source: 'llm' }) }));
  });

  it('calls llm without consent after saved spec and local heuristic miss', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, detectedBroker: null, layout: { dataStartRowIndex: 1, footerMatchers: null, footerRowCount: null, headerRowIndex: 0 }, transformations: { dateFormat: null, decimalSeparator: null, negativeAmountMeansBuy: null, quantitySignIndicatesDirection: null, thousandsSeparator: null }, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ importSessionId: 11, mappingSource: 'llm' });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
  });

  it('leaves the mapping to the user, without calling the model, for an account that may not use AI', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ allowModel: false, appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ importSessionId: 11, mappingSource: 'disabled', warning: expect.any(String) });
    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
  });

  it('leaves the mapping to the user, without calling the model, once the household has used today\'s allowance', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    const spendModelCall = vi.fn().mockResolvedValue(false);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, spendModelCall, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ mappingSource: 'disabled', warning: expect.any(String) });
    expect(spendModelCall).toHaveBeenCalledTimes(1);
    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
  });

  it('spends no allowance when a saved spec or heuristic answers without the model', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2024-01-01', Price: '2', Qty: '1', Type: 'BUY' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 77, specJson: { columns: { assetName: { normalizedHeader: 'asset' }, currency: { normalizedHeader: 'currency' }, quantity: { normalizedHeader: 'qty' }, transactionDate: { normalizedHeader: 'date' }, transactionType: { normalizedHeader: 'type' }, unitPrice: { normalizedHeader: 'price' } }, derivedValues: {}, fixedValueOrigins: {}, fixedValues: {}, layout: { dataStartRowIndex: 2, headerRowIndex: 1 }, parser: 'column-mapping-v2', transformations: { dateFormat: 'yyyy-MM-dd' } } });
    mocked.resolveSpecColumnMapping.mockReturnValue(completeResolvedMapping);
    const spendModelCall = vi.fn().mockResolvedValue(true);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, spendModelCall, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ mappingSource: 'saved_spec' });
    expect(spendModelCall).not.toHaveBeenCalled();
  });

  describe('a Revolut stocks statement', () => {
    const revolutRow = { Currency: 'EUR', Date: '2024-01-02T10:11:12.345Z', 'FX Rate': '1.08', 'Price per share': 'EUR 12.5', Quantity: '2', Ticker: 'ACME', 'Total Amount': 'EUR 25', Type: 'BUY - MARKET' };
    const revolutMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Ticker', totalAmount: 'Total Amount', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price per share' };
    const suggestFor = async (row: Record<string, string>) => {
      mocked.getOwnedSession.mockResolvedValue(buildSession());
      mocked.parseCsvRows.mockReturnValue([row]);
      const spendModelCall = vi.fn().mockResolvedValue(true);
      const { default: service } = await import('../portfolio-csv-column-mapping.service');
      const result = await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, spendModelCall, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
      return { result, spendModelCall };
    };

    it('is recognised by its header and mapped completely, without the model or a mapping other households share', async () => {
      mocked.findActiveSpecForShape.mockResolvedValue(undefined);

      const { result, spendModelCall } = await suggestFor(revolutRow);

      expect(mocked.findActiveSpecForShape).toHaveBeenCalledWith(expect.objectContaining({ ownOnly: true }));

      expect(result).toMatchObject({ columnMapping: { columnMapping: revolutMapping, detectedBroker: 'Revolut' }, mappingSource: 'local_heuristic' });
      expect(result.columnMapping?.columnMapping).toEqual(revolutMapping);
      expect(spendModelCall).not.toHaveBeenCalled();
      expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
    });

    it('is recognised whatever the case and spacing of its header names', async () => {
      const { result } = await suggestFor(Object.fromEntries(Object.entries(revolutRow).map(([header, value]) => [` ${header.toUpperCase()}`, value])));

      expect(result.columnMapping).toMatchObject({ columnMapping: { transactionDate: ' DATE', unitPrice: ' PRICE PER SHARE' }, detectedBroker: 'Revolut' });
    });

    it('is not claimed for a file with other columns', async () => {
      const { result } = await suggestFor({ ...revolutRow, Notes: '' });

      expect(result.columnMapping?.detectedBroker).toBeNull();
    });
  });

  it('uses active parser spec without llm after resolving columns', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2024-01-01', Price: '2', Qty: '1', Type: 'BUY' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 77, specJson: { columns: { assetName: { normalizedHeader: 'asset' }, currency: { normalizedHeader: 'currency' }, quantity: { normalizedHeader: 'qty' }, transactionDate: { normalizedHeader: 'date' }, transactionType: { normalizedHeader: 'type' }, unitPrice: { normalizedHeader: 'price' } }, derivedValues: {}, fixedValueOrigins: {}, fixedValues: {}, layout: { dataStartRowIndex: 2, headerRowIndex: 1 }, parser: 'column-mapping-v2', transformations: { dateFormat: 'yyyy-MM-dd' } } });
    mocked.resolveSpecColumnMapping.mockReturnValue(completeResolvedMapping);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ columnMapping: { columnMapping: completeResolvedMapping, confidence: 1 }, importSessionId: 11, mappingSource: 'saved_spec' });
    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ parserSpecKey: 77, source: 'spec' }) }));
  });

  it('suggests only the columns and layout of a global spec, with a currency read from its own price column', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession({ financialBrokerKey: { financialBrokerKey: 7 } }));
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Date: '2025-01-01', 'Price EUR': '10', Qty: '2', Type: 'BUY' }]);
    const globalSpec = { portfolioImportParserSpecKey: 701, scope: 'global', specJson: { columns: { assetName: { normalizedHeader: 'asset' }, quantity: { normalizedHeader: 'qty' }, transactionDate: { normalizedHeader: 'date' }, transactionType: { normalizedHeader: 'type' }, unitPrice: { normalizedHeader: 'price eur' } }, derivedValues: { transactionType: 'quantitySign' }, fixedValueOrigins: { currency: 'embedded_header' }, fixedValues: { currency: 'EUR' }, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, parser: 'column-mapping-v2', transformations: { dateFormat: 'MM/dd/yyyy', decimalSeparator: ',', thousandsSeparator: '.' } } };
    mocked.findActiveSpecForShape.mockResolvedValue(globalSpec);
    mocked.resolveSpecColumnMapping.mockReturnValue({ assetName: 'Asset', quantity: 'Qty', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price EUR' });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 2 }), importSessionId: 11, tenant: { tenantKey: 99 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });

    expect(result.mappingSource).toBe('saved_spec');
    expect(result.columnMapping?.columnMapping).toEqual({ assetName: 'Asset', quantity: 'Qty', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price EUR' });
    expect(result.columnMapping?.derivedValues).toEqual({});
    expect(result.columnMapping?.fixedValues).toEqual({ currency: 'EUR' });
    expect(result.columnMapping?.transformations).toEqual({});
    expect(result.columnMapping?.layout).toEqual({ dataStartRowIndex: 1, headerRowIndex: 0 });
    expect(mocked.findActiveSpecForShape).toHaveBeenCalledWith(expect.objectContaining({ broker: { financialBrokerKey: 7 }, tenant: { tenantKey: 99 } }));
    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
  });

  it('passes over a global spec whose columns alone leave out a required field, without counting it against the spec', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession({ financialBrokerKey: { financialBrokerKey: 7 } }));
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Date: '2025-01-01', 'Price EUR': '10', Qty: '-2' }]);
    // No buy/sell column: its households read the direction from the quantity's sign, a rule a shared spec does not pass on.
    const globalSpec = { portfolioImportParserSpecKey: 702, scope: 'global', specJson: { columns: { assetName: { normalizedHeader: 'asset' }, quantity: { normalizedHeader: 'qty' }, transactionDate: { normalizedHeader: 'date' }, unitPrice: { normalizedHeader: 'price eur' } }, derivedValues: { transactionType: 'quantitySign' }, fixedValueOrigins: { currency: 'embedded_header' }, fixedValues: { currency: 'EUR' }, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, parser: 'column-mapping-v2', transformations: {} } };
    mocked.findActiveSpecForShape.mockResolvedValue(globalSpec);
    mocked.resolveSpecColumnMapping.mockReturnValue({ assetName: 'Asset', quantity: 'Qty', transactionDate: 'Date', unitPrice: 'Price EUR' });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.suggestColumnMapping({ allowModel: false, appuser: entityFixture(Appuser, { appuserKey: 2 }), importSessionId: 11, tenant: { tenantKey: 99 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });

    expect(result.mappingSource).toBe('disabled');
    expect(result.columnMapping).toBeUndefined();
    expect(mocked.recordSpecFailure).not.toHaveBeenCalled();
  });

  it('falls back to llm when spec validation fails and records failure', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 88, specJson: { columns: { transactionDate: { normalizedHeader: 'date' } }, layout: { dataStartRowIndex: 0, headerRowIndex: 0 }, transformations: { decimalSeparator: '.', thousandsSeparator: '.' } } });
    mocked.resolveSpecColumnMapping.mockReturnValue({ transactionDate: 'Date' });
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, detectedBroker: null, layout: { dataStartRowIndex: 1, footerMatchers: null, footerRowCount: null, headerRowIndex: 0 }, transformations: { dateFormat: null, decimalSeparator: null, negativeAmountMeansBuy: null, quantitySignIndicatesDirection: null, thousandsSeparator: null }, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ columnMapping: { confidence: 0.8 }, importSessionId: 11, mappingSource: 'llm' });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ source: 'llm' }) }));
    expect(mocked.recordSpecFailure).toHaveBeenCalledWith(expect.objectContaining({ portfolioImportParserSpecKey: 88 }));
  });

  it('passes shaped data to llm suggestion', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('Date,Foo\n2024-01-01,bar');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalledWith(expect.objectContaining({ headers: ['Date', 'Foo'], rowShapes: expect.any(Array), sampleRows: expect.any(Array) }));
  });

  it.each([
    ['drops a sign rule the model suggested when only the other column has both signs', { quantitySignIndicatesDirection: true }, {}],
    ['keeps the sign rule the file supports', { negativeAmountMeansBuy: true }, { negativeAmountMeansBuy: true }],
  ])('%s', async (_, suggested, kept) => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    const text = 'Date,Product,Quantity,Value EUR\n2026-02-10,ACME,10,-1000\n2026-02-11,ACME,4,480';
    mocked.getLimitedCsvObjectText.mockResolvedValue(text);
    mocked.parseCsvRows.mockReturnValue([{ Date: '2026-02-10', Product: 'ACME', Quantity: '10', 'Value EUR': '-1000' }, { Date: '2026-02-11', Product: 'ACME', Quantity: '4', 'Value EUR': '480' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { assetName: 'Product', quantity: 'Quantity', totalAmount: 'Value EUR', transactionDate: 'Date' }, confidence: 0.95, detectedBroker: null, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: suggested, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve(text), parseCsvRows: mocked.parseCsvRows });

    expect(result.columnMapping?.transformations).toEqual(kept);
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ suggestion: expect.objectContaining({ transformations: kept }) }) }));
  });

  it('normalizes llm headers and converts embedded currency headers to fixed values', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('Date,Quantity,Price,Value EUR,Product\n2024-01-01,2,10,20,ACME');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Price: '10', Product: 'ACME', Quantity: '2', 'Value EUR': '20' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { assetName: 'Product', currency: 'Value EUR', quantity: 'Quantity', totalAmount: 'Value EUR', transactionDate: 'Date', unitPrice: 'Price ' }, confidence: 0.95, detectedBroker: null, layout: { dataStartRowIndex: 1, footerMatchers: null, footerRowCount: null, headerRowIndex: 0 }, transformations: { dateFormat: null, decimalSeparator: null, negativeAmountMeansBuy: null, quantitySignIndicatesDirection: null, thousandsSeparator: null }, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });

    expect(result.columnMapping).toEqual(expect.objectContaining({ columnMapping: expect.objectContaining({ currency: undefined, unitPrice: 'Price' }), fixedValues: { currency: 'EUR' } }));
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ suggestion: expect.objectContaining({ fixedValues: { currency: 'EUR' } }) }) }));
  });

  it('uses non-default layout spec from rawRows and skips llm', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('Note,ignore\nDate,Foo\n2024-01-01,bar');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ portfolioImportParserSpecKey: 91, specJson: { columns: { assetName: { normalizedHeader: 'asset' }, currency: { normalizedHeader: 'currency' }, quantity: { normalizedHeader: 'qty' }, transactionDate: { normalizedHeader: 'date' }, transactionType: { normalizedHeader: 'type' }, unitPrice: { normalizedHeader: 'price' } }, derivedValues: {}, fixedValueOrigins: {}, fixedValues: {}, layout: { dataStartRowIndex: 2, headerRowIndex: 1 }, parser: 'column-mapping-v2', transformations: {} } });
    mocked.resolveSpecColumnMapping.mockReturnValue(completeResolvedMapping);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ columnMapping: { columnMapping: completeResolvedMapping, confidence: 1 }, importSessionId: 11 });
    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
    expect(mocked.findActiveSpecForShape).toHaveBeenNthCalledWith(1, expect.objectContaining({ headers: ['Date', 'Foo'] }));
    expect(mocked.findActiveSpecForShape).toHaveBeenNthCalledWith(2, expect.objectContaining({ headers: ['Note', 'ignore'] }));
    expect(mocked.findActiveSpecForShape).toHaveBeenNthCalledWith(3, expect.objectContaining({ headers: ['Date', 'Foo'] }));
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ parserSpecKey: 91, source: 'spec' }) }));
  });

  it('falls back to llm when spec resolves to no columns', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 77, specJson: { columns: { transactionDate: { normalizedHeader: 'date' } }, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {} } });
    mocked.resolveSpecColumnMapping.mockReturnValue({});
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
  });

  it('falls back to llm when spec resolves to incomplete required mapping', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('Date,Foo\n2024-01-01,bar');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 77, specJson: { columns: { transactionDate: { normalizedHeader: 'date' } }, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {} } });
    mocked.resolveSpecColumnMapping.mockReturnValue({ transactionDate: 'Date' });
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
    expect(mocked.recordSpecFailure).toHaveBeenCalledWith(expect.objectContaining({ portfolioImportParserSpecKey: 77 }));
  });

  it('still calls llm with raw rows when parsed rows fail', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('Generated by Broker\nDate,Foo\n2024-01-01,bar');
    mocked.parseCsvRows.mockImplementation(() => { throw new Error('Invalid Record Length'); });
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 2, headerRowIndex: 1 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalledWith(expect.objectContaining({ headers: [], rowShapes: expect.any(Array), sampleRows: [] }));
  });

  it('falls back to llm when spec columns are malformed and records failure', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue({ portfolioImportParserSpecKey: 77, specJson: { columns: null, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {} } });
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).resolves.toMatchObject({ columnMapping: { confidence: 0.8 }, importSessionId: 11, mappingSource: 'llm' });
    expect(mocked.requestPortfolioColumnMappingSuggestion).toHaveBeenCalled();
    expect(mocked.recordSpecFailure).toHaveBeenCalledWith(expect.objectContaining({ portfolioImportParserSpecKey: 77 }));
  });

  it('never exposes or persists provider details on llm failure', async () => {
    const session = buildSession();
    const providerError = '401 secret provider detail';
    const safeWarning = 'Automatic column mapping suggestion is unavailable';
    mocked.getOwnedSession.mockResolvedValue(session);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockRejectedValue(new Error(providerError));

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });

    expect(result).toMatchObject({ importSessionId: 11, mappingSource: 'disabled', status: 'needs_column_mapping', warning: safeWarning });
    expect(session.columnMappingJson).toEqual(expect.objectContaining({ source: 'error', warning: safeWarning }));
    expect(session.summaryJson).toEqual(expect.objectContaining({ columnMappingWarning: safeWarning }));
    expect(JSON.stringify({ result, session })).not.toContain(providerError);
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ columnMappingJson: expect.objectContaining({ source: 'error', warning: safeWarning }), summaryJson: expect.objectContaining({ columnMappingWarning: safeWarning }) }));
  });

  it('rejects sessions not needing column mapping', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession({ status: 'ready_to_import' }));
    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows })).rejects.toThrow('Import session does not need column mapping');
  });

  it('does not create rows or transactions', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Date: '2024-01-01', Foo: 'bar' }]);
    mocked.findActiveSpecForShape.mockResolvedValue(undefined);
    mocked.requestPortfolioColumnMappingSuggestion.mockResolvedValue({ suggestion: { columnMapping: { transactionDate: 'Date' }, confidence: 0.8, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] }, tokens: { completionTokens: 1, promptTokens: 2, totalTokens: 3 } });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectText: () => Promise.resolve('csv'), parseCsvRows: mocked.parseCsvRows });
    expect(mocked.persist).toHaveBeenCalledWith(expect.objectContaining({ portfolioImportSessionKey: 11, s3Bucket: 'bucket', s3Key: 'key.csv' }));
    expect(mocked.persist).not.toHaveBeenCalledWith(expect.objectContaining({ rawJson: expect.anything() }));
    expect(mocked.persist).not.toHaveBeenCalledWith(expect.objectContaining({ internalTransactionId: expect.anything() }));
  });

  it('refuses a spreadsheet past the row limit as a bad request, without building its rows', async () => {
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockRejectedValue(new Error('Not text'));
    const upload = handWrittenXlsx({ cells: { A1: 'Date', B1: 'Ticker' }, dimension: 'A1:XFD1048576' });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectBuffer: () => Promise.resolve(upload), getObjectSize: () => Promise.resolve(upload.length) })).rejects.toMatchObject({ message: 'CSV exceeds max row count of 10000', status: 400 });

    expect(mocked.requestPortfolioColumnMappingSuggestion).not.toHaveBeenCalled();
  });

  it('keeps the csv error for a text file past the limits, never reading it as a spreadsheet', async () => {
    const { CsvLimitError } = await import('@service/account/csv-upload-boundary.service');
    mocked.getOwnedSession.mockResolvedValue(buildSession());
    mocked.getLimitedCsvObjectText.mockRejectedValue(new CsvLimitError('CSV exceeds max row count of 10000'));
    const upload = Buffer.from('ID;PWXL\nC;Y1;X1000000000;K"x"\nE\n');

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.suggestColumnMapping({ appuser: entityFixture(Appuser, { appuserKey: 1 }), importSessionId: 11, tenant: { tenantKey: 2 } }, { getObjectBuffer: () => Promise.resolve(upload), getObjectSize: () => Promise.resolve(upload.length) })).rejects.toMatchObject({ message: 'CSV exceeds max row count of 10000', status: 400 });
  });
});
