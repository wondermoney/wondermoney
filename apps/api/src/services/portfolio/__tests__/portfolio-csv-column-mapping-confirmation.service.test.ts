import { parse as parseCsv } from 'csv-parse/sync';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { handWrittenXlsx } from '@app/__tests__/__helpers__/xlsx-fixtures';

import type { PortfolioColumnMappingTransformations } from '../portfolio-csv-column-mapping.schema';
import type { ConfirmPortfolioColumnMappingInput } from '../portfolio-csv-column-mapping.service';

const mocked = vi.hoisted(() => ({
  applyPortfolioCsvLayout: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  getLimitedCsvObjectText: vi.fn(),
  getOwnedSession: vi.fn(),
  parseCsvRows: vi.fn(),
  parseRawCsvRowsForLayout: vi.fn(),
  persist: vi.fn().mockReturnThis(),
  recordSpecFailureByKey: vi.fn(),
  resolveImportSessionAssets: vi.fn(),
  saveConfirmedSpec: vi.fn(),
  sentryCaptureMessage: vi.fn(),
}));

vi.mock('@app/database/di', () => ({ DI: { em: { find: mocked.find, findOne: mocked.findOne, flush: vi.fn().mockResolvedValue(undefined), persist: mocked.persist } } }));
vi.mock('@service/account/csv-upload-boundary.service', async (importOriginal) => ({ ...(await importOriginal<typeof import('@service/account/csv-upload-boundary.service')>()), getLimitedCsvObjectText: mocked.getLimitedCsvObjectText, parseCsvRows: mocked.parseCsvRows }));
vi.mock('../portfolio-csv-layout.utils', () => ({ applyPortfolioCsvLayout: mocked.applyPortfolioCsvLayout, parseRawCsvRowsForLayout: mocked.parseRawCsvRowsForLayout }));
vi.mock('../portfolio-import-session.service', () => ({ default: { getOwnedSession: mocked.getOwnedSession, saveIfStill: async (_session: unknown, _status: unknown, entities: object[]) => { const { DI } = await import('@app/database/di'); const [first] = entities; await DI.em.persist(first && entities.length === 1 ? first : entities).flush(); } } }));
vi.mock('../portfolio-import-asset-resolution.service', () => ({ default: { resolveImportSessionAssets: mocked.resolveImportSessionAssets } }));
vi.mock('../portfolio-import-parser-spec.service', () => ({
  buildPortfolioImportParserSpecPayload: (input: Record<string, unknown>) => ({ columns: {}, derivedValues: input['derivedValues'] ?? {}, fixedValueOrigins: {}, fixedValues: input['fixedValues'] ?? {}, layout: input['layout'], parser: 'column-mapping-v2', transformations: input['transformations'] ?? {} }),
  default: { recordSpecFailureByKey: mocked.recordSpecFailureByKey, saveConfirmedSpec: mocked.saveConfirmedSpec },
  hashPortfolioImportParserSpecPayload: () => 'confirmed-hash',
  resolveSpecColumnMapping: vi.fn(),
}));
vi.mock('@sentry/node', () => ({ captureMessage: mocked.sentryCaptureMessage }));

describe('portfolio csv column mapping confirmation service', () => {
  beforeEach(() => {
    vi.resetModules();
    mocked.find.mockReset();
    mocked.findOne.mockReset();
    mocked.getLimitedCsvObjectText.mockReset();
    mocked.getOwnedSession.mockReset();
    mocked.saveConfirmedSpec.mockReset();
    mocked.saveConfirmedSpec.mockResolvedValue({ contentHash: 'candidate-hash-501', portfolioImportParserSpecKey: 501 });
    mocked.applyPortfolioCsvLayout.mockReset();
    mocked.parseRawCsvRowsForLayout.mockReset();
    mocked.parseCsvRows.mockReset();
    mocked.persist.mockReset();
    mocked.persist.mockReturnThis();
    mocked.persist.mockImplementation(() => ({ flush: vi.fn().mockResolvedValue(undefined) }));
    mocked.resolveImportSessionAssets.mockReset();
    mocked.recordSpecFailureByKey.mockReset();
    mocked.sentryCaptureMessage.mockReset();
    mocked.resolveImportSessionAssets.mockResolvedValue({ ambiguousGroups: 0, matchedGroups: 0, providerErrorGroups: 0, status: 'ready_to_import', totalGroups: 0, unmatchedGroups: 0 });
  });

  const session = (overrides: Record<string, unknown> = {}) => ({ columnMappingJson: { suggestion: { confidence: 0.9 } }, financialBrokerKey: { financialBrokerKey: 7 }, portfolioImportSessionKey: 11, portfolioKey: { portfolioKey: 12 }, s3Bucket: 'bucket', s3Key: 'key.csv', status: 'needs_column_mapping', summaryJson: {}, tenantKey: { tenantKey: 2 }, ...overrides });
  /** Every trade looked up is stored already; the session has no draft rows. */
  const alreadyStored = (entity: { name: string }, where: { internalTransactionId?: { $in: string[] } }) => Promise.resolve(entity.name === 'FinancialTransaction' ? (where.internalTransactionId?.$in ?? []).map((internalTransactionId) => ({ internalTransactionId, quantity: 2, settlementUnitAmount: 10 })) : []);
  const transformations: PortfolioColumnMappingTransformations = { dateFormat: 'yyyy-MM-dd', decimalSeparator: ',', thousandsSeparator: '.' };
  const input = { appuser: { appuserKey: 1 } as unknown as ConfirmPortfolioColumnMappingInput['appuser'], columnMapping: { assetName: 'Asset', currency: 'Currency', externalTransactionId: 'ExtId', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date' }, derivedValues: { transactionType: 'totalAmountSign' } as const, importSessionId: 11, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, tenant: { tenantKey: 2 }, transformations };

  it('uses the confirmed decimal convention only for spreadsheet text cells', async () => {
    const upload = handWrittenXlsx({
      cells: {
        A1: 'Date', A2: '2026-01-01', B1: 'Asset', B2: 'ACME', C1: 'Currency', C2: 'EUR',
        D1: 'Qty', D2: 1.234, E1: 'Total', E2: '-12,34', F1: 'ExtId', F2: 'trade-1',
      },
    });
    const boundary = await vi.importActual<typeof import('@service/account/csv-upload-boundary.service')>('@service/account/csv-upload-boundary.service');
    mocked.getLimitedCsvObjectText.mockImplementationOnce(boundary.getLimitedCsvObjectText);
    mocked.parseCsvRows.mockImplementationOnce(boundary.parseCsvRows);
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    const result = await service.confirmColumnMapping(input, {
      getObjectBuffer: () => Promise.resolve(upload),
      getObjectSize: () => Promise.resolve(upload.length),
      getObjectText: () => Promise.resolve(upload.toString('utf8')),
    });

    expect(result).toMatchObject({ invalidRows: 0, readyRows: 1 });
    const savedRow = mocked.persist.mock.calls[0]?.[0]?.[1];
    expect(savedRow?.normalizedJson).toMatchObject({ quantity: 1.234, totalAmount: -12.34, unitPrice: 10 });
  });

  it('keeps the calendar day of a native spreadsheet date through column mapping', async () => {
    const upload = handWrittenXlsx({
      cells: {},
      sheetData: `<row r="1">
        <c r="A1" t="inlineStr"><is><t>Date</t></is></c>
        <c r="B1" t="inlineStr"><is><t>Asset</t></is></c>
        <c r="C1" t="inlineStr"><is><t>Qty</t></is></c>
        <c r="D1" t="inlineStr"><is><t>Total</t></is></c>
      </row><row r="2">
        <c r="A2" t="d"><v>2026-01-02T00:00:00</v></c>
        <c r="B2" t="inlineStr"><is><t>ACME</t></is></c>
        <c r="C2"><v>2</v></c>
        <c r="D2"><v>-20</v></c>
      </row>`,
    });
    const boundary = await vi.importActual<typeof import('@service/account/csv-upload-boundary.service')>('@service/account/csv-upload-boundary.service');
    mocked.getLimitedCsvObjectText.mockImplementationOnce(boundary.getLimitedCsvObjectText);
    mocked.parseCsvRows.mockImplementationOnce(boundary.parseCsvRows);
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    const result = await service.confirmColumnMapping({
      ...input,
      columnMapping: { assetName: 'Asset', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date' },
      fixedValues: { currency: 'EUR' },
    }, {
      getObjectBuffer: () => Promise.resolve(upload),
      getObjectSize: () => Promise.resolve(upload.length),
      getObjectText: () => Promise.resolve(upload.toString('utf8')),
    });

    expect(result).toMatchObject({ invalidRows: 0, readyRows: 1 });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2026-01-02T00:00:00.000Z' }) }),
    ]));
  });

  it('keeps broker dividends as income even when sign-based trade derivation is enabled', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Action: 'Dividend (Ordinary)', Asset: 'ACME', Currency: 'EUR', Date: '2026-01-01', ExtId: 'div-1', Qty: '10', Total: '2,50' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    const result = await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, transactionType: 'Action' } });

    expect(result).toMatchObject({ invalidRows: 0, readyRows: 1 });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ quantity: 10, transactionType: 'DIVIDEND', unitPrice: 0.25 }) })]));
  });

  it('reads a side followed by an order type, as Revolut exports trades, and leaves cash rows out', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    const row = (Action: string, ExtId: string) => ({ Action, Asset: 'ACME', Currency: 'EUR', Date: '2026-01-01', ExtId, Qty: '2', Total: '20' });
    mocked.parseCsvRows.mockReturnValue([row('BUY - MARKET', 'r1'), row('Sell - Limit', 'r2'), row('BUY - STOP', 'r3'), row('CASH TOP-UP', 'r4')]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    const result = await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, transactionType: 'Action' } });

    expect(result).toMatchObject({ invalidRows: 0, readyRows: 3, skippedRows: 1 });
    const persisted = mocked.persist.mock.calls.flat(2) as { normalizedJson?: { transactionType?: string }; rawJson?: { Action?: string }; status?: string }[];
    const typeOf = (action: string) => persisted.find((entry) => entry.rawJson?.Action === action);
    expect(typeOf('BUY - MARKET')?.normalizedJson?.transactionType).toBe('BUY');
    expect(typeOf('Sell - Limit')?.normalizedJson?.transactionType).toBe('SELL');
    expect(typeOf('BUY - STOP')?.normalizedJson?.transactionType).toBe('BUY');
    expect(typeOf('CASH TOP-UP')?.status).toBe('skipped');
  });

  describe('a broker statement read through its columns', () => {
    const statementMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Ticker', totalAmount: 'Total Amount', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price per share' };
    const statementRow = (values: Partial<Record<'Currency' | 'Date' | 'Price per share' | 'Quantity' | 'Ticker' | 'Total Amount' | 'Type', string>>) => ({ Currency: 'EUR', Date: '2024-01-02T10:11:12Z', 'FX Rate': '1.08', 'Price per share': 'EUR 12.5', Quantity: '2', Ticker: 'ACME', 'Total Amount': 'EUR 25', Type: 'BUY - MARKET', ...values });
    interface PersistedRow { failureReason?: string; normalizedJson?: Record<string, unknown>; rawJson?: Record<string, string>; skipReason?: string; status?: string }
    const confirmStatement = async (rows: Record<string, string>[]) => {
      const owned = session();
      mocked.getOwnedSession.mockResolvedValue(owned);
      mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
      mocked.parseCsvRows.mockReturnValue(rows);
      mocked.find.mockResolvedValue([]);
      mocked.findOne.mockResolvedValue(null);
      const { default: service } = await import('../portfolio-csv-column-mapping.service');
      const result = await service.confirmColumnMapping({ ...input, columnMapping: statementMapping, transformations: {} });
      const persisted = (mocked.persist.mock.calls.flat(2) as PersistedRow[]).filter((entry) => entry.rawJson);
      return { persisted, result, summary: owned.summaryJson as Record<string, unknown> };
    };

    it('reads an ISO 8601 date-time as the instant it names, whatever its fraction of a second', async () => {
      const { persisted, result } = await confirmStatement([
        statementRow({ Date: '2024-01-02T10:11:12.345Z' }),
        statementRow({ Date: '2024-01-03T10:11:12Z' }),
        statementRow({ Date: '2024-01-04T10:11:12.345678Z' }),
        statementRow({ Date: '2024-01-05T10:11:12+01:00' }),
      ]);

      expect(result).toMatchObject({ invalidRows: 0, readyRows: 4 });
      expect(persisted.map((row) => row.normalizedJson?.['date'])).toEqual(['2024-01-02T10:11:12.345Z', '2024-01-03T10:11:12.000Z', '2024-01-04T10:11:12.345Z', '2024-01-05T09:11:12.000Z']);
    });

    it('rejects a date-time that names no time zone or no real day', async () => {
      const { persisted } = await confirmStatement([statementRow({ Date: '2024-01-02T10:11:12' }), statementRow({ Date: '2024-02-30T10:11:12Z' })]);

      expect(persisted.map((row) => [row.status, row.failureReason])).toEqual([['invalid', 'Invalid transactionDate'], ['invalid', 'Invalid transactionDate']]);
    });

    it('reads an amount written after its currency code, a negative one included, and keeps every decimal of the quantity', async () => {
      const { persisted } = await confirmStatement([
        statementRow({ 'Price per share': 'EUR 12.5', Quantity: '0.12345678', 'Total Amount': 'EUR 100' }),
        statementRow({ Currency: 'USD', 'Price per share': 'USD 3', 'Total Amount': 'USD -10', Type: 'SELL - LIMIT' }),
      ]);

      expect(persisted.map((row) => row.normalizedJson && [row.normalizedJson['quantity'], row.normalizedJson['unitPrice'], row.normalizedJson['totalAmount'], row.normalizedJson['settlementCurrencyCode']])).toEqual([
        [0.12345678, 12.5, 100, 'EUR'],
        [2, 3, -10, 'USD'],
      ]);
    });

    it('rejects an amount in another currency than the currency column, naming the amount column and not its value', async () => {
      const { persisted, result } = await confirmStatement([statementRow({ 'Price per share': 'USD 12.5' }), statementRow({ 'Total Amount': 'GBP 25' })]);

      expect(result).toMatchObject({ invalidRows: 2, readyRows: 0 });
      expect(persisted.map((row) => row.failureReason)).toEqual([
        'Amount currency differs from the currency column: Price per share',
        'Amount currency differs from the currency column: Total Amount',
      ]);
    });

    it('records a dividend without a share count as one payment of its total', async () => {
      const { persisted, result } = await confirmStatement([statementRow({ Currency: 'USD', 'Price per share': '', Quantity: '', 'Total Amount': 'USD 1.5', Type: 'DIVIDEND' })]);

      expect(result).toMatchObject({ invalidRows: 0, readyRows: 1 });
      expect(persisted[0]?.normalizedJson).toMatchObject({ quantity: 1, transactionType: 'DIVIDEND', unitPrice: 1.5 });
    });

    it('records a dividend without a share count at its total, even when the price column holds a per-share figure', async () => {
      const { persisted } = await confirmStatement([statementRow({ 'Price per share': 'EUR 0.3', Quantity: '', 'Total Amount': 'EUR 1.5', Type: 'DIVIDEND' })]);

      expect(persisted[0]?.normalizedJson).toMatchObject({ quantity: 1, transactionType: 'DIVIDEND', unitPrice: 1.5 });
    });

    it('rejects a time zone offset no place on Earth uses', async () => {
      const { persisted } = await confirmStatement([statementRow({ Date: '2024-01-02T10:11:12+25:00' }), statementRow({ Date: '2024-01-02T10:11:12+01:75' })]);

      expect(persisted.map((row) => row.failureReason)).toEqual(['Invalid transactionDate', 'Invalid transactionDate']);
    });

    it('does not leave out a transfer that moves shares', async () => {
      const { persisted } = await confirmStatement([statementRow({ 'Price per share': '', Quantity: '3', 'Total Amount': '', Type: 'TRANSFER IN' })]);

      expect(persisted[0]?.status).not.toBe('skipped');
    });

    it('still needs a share count for a buy or a sale', async () => {
      const { persisted } = await confirmStatement([statementRow({ 'Price per share': '', Quantity: '' })]);

      expect(persisted[0]).toMatchObject({ failureReason: 'Missing required quantity', status: 'invalid' });
    });

    it('leaves out cash, fee, tax, split and transfer rows with a reason, and the trades stay confirmable', async () => {
      const notTrades = ['CASH TOP-UP', 'CASH WITHDRAWAL', 'COMMISSION REFUND', 'CUSTODY FEE', 'DIVIDEND TAX (CORRECTION)', 'STOCK SPLIT', 'TRANSFER FROM ANOTHER ACCOUNT'];
      const { persisted, result } = await confirmStatement([
        statementRow({ Type: 'BUY - MARKET' }),
        ...notTrades.map((Type) => statementRow({ 'Price per share': '', Quantity: '', Ticker: Type.startsWith('CASH') ? '' : 'ACME', 'Total Amount': 'EUR -1', Type })),
      ]);

      expect(result).toMatchObject({ canConfirm: true, invalidRows: 0, readyRows: 1, skippedRows: notTrades.length });
      const skipped = persisted.filter((row) => row.status === 'skipped');
      expect(skipped.map((row) => row.rawJson?.['Type'])).toEqual(notTrades);
      for (const row of skipped) {
        expect(row.skipReason).toEqual(expect.any(String));
        // Nothing of a skipped row reaches asset matching.
        expect(row.normalizedJson).toBeUndefined();
      }
    });

    it("leaves out Trading 212's deposits, withdrawals, interest, currency conversions and card rows", async () => {
      const notTrades = ['Deposit', 'Withdrawal', 'Interest on cash', 'Lending interest', 'Currency conversion', 'Spending cashback', 'Card debit', 'Card credit'];
      const { persisted, result } = await confirmStatement([
        statementRow({ Type: 'Market buy' }),
        ...notTrades.map((Type) => statementRow({ 'Price per share': '', Quantity: '', Ticker: '', 'Total Amount': 'EUR 10', Type })),
      ]);

      expect(result).toMatchObject({ canConfirm: true, invalidRows: 0, readyRows: 1, skippedRows: notTrades.length });
      expect(persisted.filter((row) => row.status === 'skipped').map((row) => row.rawJson?.['Type'])).toEqual(notTrades);
    });

    it('does not leave out a deposit or a withdrawal that moves shares', async () => {
      const { persisted } = await confirmStatement([statementRow({ Quantity: '3', Type: 'Deposit' }), statementRow({ Quantity: '3', Type: 'Withdrawal' })]);

      expect(persisted.map((row) => row.status)).not.toContain('skipped');
    });

    it('counts the rows left out by kind, without their values, for the preview', async () => {
      const { summary } = await confirmStatement([
        statementRow({}),
        ...['CASH TOP-UP', 'Deposit', 'CUSTODY FEE', 'Deposit'].map((Type) => statementRow({ 'Price per share': '', Quantity: '', Ticker: '', 'Total Amount': 'EUR 10', Type })),
      ]);

      expect(summary['skippedRowReasons']).toEqual([{ reason: 'cash_movement', rows: 3 }, { reason: 'fee', rows: 1 }]);
    });

    it('keeps a row of a type it does not know invalid', async () => {
      const { persisted, result } = await confirmStatement([statementRow({}), statementRow({ Type: 'SPINOFF' })]);

      expect(result).toMatchObject({ invalidRows: 1, readyRows: 1 });
      expect(persisted[1]).toMatchObject({ failureReason: 'Unable to derive transaction type', status: 'invalid' });
    });
  });

  function withResolver(status = 'partial') {
    return vi.fn().mockResolvedValue({ ambiguousGroups: 0, matchedGroups: 0, providerErrorGroups: 0, status, totalGroups: 1, unmatchedGroups: 0 });
  }

  it('rejects incomplete confirmed mapping and does not persist', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([]);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { currency: 'Currency', quantity: 'Qty', transactionDate: 'Date' } })).rejects.toThrow('Missing required mapping fields');
    expect(mocked.persist).not.toHaveBeenCalled();
    expect(mocked.saveConfirmedSpec).not.toHaveBeenCalled();
  });

  it('uses confirmed non-first header layout before normalizing rows', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseRawCsvRowsForLayout.mockReturnValue([['preamble'], ['Asset', 'Currency', 'Date', 'ExtId', 'Qty', 'Total'], ['ACME', 'EUR', '2025-01-01', 'abc-1', '2', '20'], ['footer']]);
    mocked.applyPortfolioCsvLayout.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, layout: { dataStartRowIndex: 2, footerRowCount: 1, headerRowIndex: 1 } })).resolves.toMatchObject({ duplicateRows: 0, invalidRows: 0, readyRows: 1, status: 'ready_to_import', totalRows: 1 });
    expect(mocked.applyPortfolioCsvLayout).toHaveBeenCalledWith([['preamble'], ['Asset', 'Currency', 'Date', 'ExtId', 'Qty', 'Total'], ['ACME', 'EUR', '2025-01-01', 'abc-1', '2', '20'], ['footer']], { dataStartRowIndex: 2, footerRowCount: 1, headerRowIndex: 1 });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ internalTransactionId: expect.stringMatching(/^portfolio-import:external:/), normalizedJson: expect.objectContaining({ assetSymbol: 'ACME', date: '2025-01-01T00:00:00.000Z', settlementCurrencyCode: 'EUR', transactionType: 'SELL' }), rawJson: { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }, status: 'ready' })]));
  });

  it('passes footer matcher layout through before row confirmation', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseRawCsvRowsForLayout.mockReturnValue([['Asset', 'Currency', 'Date', 'ExtId', 'Qty', 'Total'], ['ACME', 'EUR', '2025-01-01', 'abc-1', '2', '20'], ['Disclaimer', 'EUR', '2025-01-02', 'footer-1', '999', '999']]);
    mocked.applyPortfolioCsvLayout.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, layout: { dataStartRowIndex: 1, footerMatchers: ['disclaimer'], footerRowCount: 1, headerRowIndex: 0 } })).resolves.toMatchObject({ readyRows: 1, totalRows: 1 });
    expect(mocked.applyPortfolioCsvLayout).toHaveBeenCalledWith([['Asset', 'Currency', 'Date', 'ExtId', 'Qty', 'Total'], ['ACME', 'EUR', '2025-01-01', 'abc-1', '2', '20'], ['Disclaimer', 'EUR', '2025-01-02', 'footer-1', '999', '999']], { dataStartRowIndex: 1, footerMatchers: ['disclaimer'], footerRowCount: 1, headerRowIndex: 0 });
  });

  it('uses parseCsvRows for default layout and does not require layout helper', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ readyRows: 1, totalRows: 1 });
    expect(mocked.parseCsvRows).toHaveBeenCalledWith('csv');
    expect(mocked.parseRawCsvRowsForLayout).not.toHaveBeenCalled();
    expect(mocked.applyPortfolioCsvLayout).not.toHaveBeenCalled();
  });

  it('normalizes a complete synthetic IBKR statement before asset resolution', async () => {
    const csv = [
      'AssetClass,SubCategory,Symbol,Description,ISIN,ListingExchange,CurrencyPrimary,TradeDate,Quantity,TradePrice,IBCommission,TransactionID,Buy/Sell',
      'STK,ETF,SPYL,SPDR S&P 500 UCITS ETF ACC,IE000XZSV718,AEB,EUR,20240102,2.5,100,0.1,SYN-SPY-BUY-1,BUY',
      'STK,ETF,SPYL,SPDR S&P 500 UCITS ETF ACC,IE000XZSV718,AEB,EUR,20240103,1.25,120,0.1,SYN-SPY-BUY-2,BUY',
      'STK,ETF,SPYL,SPDR S&P 500 UCITS ETF ACC,IE000XZSV718,AEB,EUR,20240104,-3,150,0.2,SYN-SPY-SELL-1,SELL',
      'STK,COMMON,AMD,ADVANCED MICRO DEVICES,US0079031078,NASDAQ,USD,20240102,0.25,100,0.05,SYN-AMD-BUY-1,BUY',
      'STK,COMMON,AMD,ADVANCED MICRO DEVICES,US0079031078,NASDAQ,USD,20240103,0.25,120,0.05,SYN-AMD-BUY-2,BUY',
      'CASH,,EUR.USD,EUR.USD,,,USD,20240104,1,1.08,0,SYN-FX-1,SELL',
    ].join('\n');
    const syntheticMapping = {
      columnMapping: {
        assetName: 'Description',
        brokerExchange: 'ListingExchange',
        currency: 'CurrencyPrimary',
        externalTransactionId: 'TransactionID',
        feeAmount: 'IBCommission',
        isin: 'ISIN',
        quantity: 'Quantity',
        ticker: 'Symbol',
        transactionDate: 'TradeDate',
        transactionType: 'Buy/Sell',
        unitPrice: 'TradePrice',
      },
      derivedValues: {},
      fixedValues: {},
      layout: { dataStartRowIndex: 1, headerRowIndex: 0 },
      transformations: {
        dateFormat: 'yyyyMMdd',
        decimalSeparator: '.',
        thousandsSeparator: 'none',
      },
    } satisfies {
      columnMapping: ConfirmPortfolioColumnMappingInput['columnMapping'];
      derivedValues: ConfirmPortfolioColumnMappingInput['derivedValues'];
      fixedValues: ConfirmPortfolioColumnMappingInput['fixedValues'];
      layout: ConfirmPortfolioColumnMappingInput['layout'];
      transformations: ConfirmPortfolioColumnMappingInput['transformations'];
    };
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue(csv);
    mocked.parseCsvRows.mockReturnValue(parseCsv<Record<string, string>>(csv, { bom: true, columns: true, skip_empty_lines: true }));
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    const result = await service.confirmColumnMapping({
      ...input,
      columnMapping: syntheticMapping.columnMapping,
      derivedValues: syntheticMapping.derivedValues,
      fixedValues: syntheticMapping.fixedValues,
      layout: syntheticMapping.layout,
      transformations: syntheticMapping.transformations,
    });

    expect(result).toMatchObject({ invalidRows: 0, totalRows: 6 });
    const persistedRows = mocked.persist.mock.calls[0]?.[0] as { normalizedJson?: Record<string, unknown>; rowNumber: number; status: string }[];
    expect(persistedRows).toHaveLength(7); // session plus all six normalized rows
    const fxRow = persistedRows.find((row) => row.rowNumber === 6);
    expect(fxRow).toMatchObject({
      normalizedJson: { assetSymbol: 'EUR.USD', date: '2024-01-04T00:00:00.000Z', quantity: 1, settlementCurrencyCode: 'USD', transactionType: 'SELL', unitPrice: 1.08 },
      status: 'ready',
    });
    expect(persistedRows.filter((row) => row.rowNumber > 0 && row.status === 'invalid')).toHaveLength(0);
    expect(mocked.resolveImportSessionAssets).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid confirmed layout with a client error', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseRawCsvRowsForLayout.mockReturnValue([['Asset', 'Currency'], ['ACME', 'EUR']]);
    mocked.applyPortfolioCsvLayout.mockImplementation(() => { throw new Error('bad layout'); });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, layout: { dataStartRowIndex: 2, footerRowCount: 1, headerRowIndex: 1 } })).rejects.toThrow('Invalid CSV layout');
    expect(mocked.persist).not.toHaveBeenCalled();
    expect(mocked.saveConfirmedSpec).not.toHaveBeenCalled();
  });

  it('saves reusable parser spec after successful confirmation', async () => {
    mocked.getOwnedSession.mockResolvedValue(session({ columnMappingJson: { source: 'spec', suggestion: { confidence: 0.9 } } }));
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping(input);

    expect(mocked.saveConfirmedSpec).toHaveBeenCalledWith(expect.objectContaining({ appuser: input.appuser, columnMapping: input.columnMapping, headers: ['Asset', 'Currency', 'Date', 'ExtId', 'Qty', 'Total'], layout: input.layout, suggestionSource: 'spec', tenant: input.tenant, transformations: input.transformations }));
    expect((mocked.persist.mock.calls.at(-1)?.[0] as { columnMappingJson?: Record<string, unknown> }).columnMappingJson).toMatchObject({ candidateParserSpecContentHash: 'candidate-hash-501', candidateParserSpecKey: 501, parserSpecKey: 501, parserSpecPromotion: { status: 'awaiting_finalization' } });
  });

  it('calls asset resolver after confirming mapped rows', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const resolveImportSessionAssets = withResolver();
    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping(input, { resolveImportSessionAssets });

    expect(mocked.persist).toHaveBeenCalledTimes(3);
    expect(resolveImportSessionAssets).toHaveBeenCalledWith({ importSessionId: 11 });
    expect(resolveImportSessionAssets.mock.invocationCallOrder[0]!).toBeGreaterThan(mocked.persist.mock.invocationCallOrder[0]!);
  });

  it('preserves assetGroups summary when resolver updates status', async () => {
    const ownedSession = session({ summaryJson: { existing: true } });
    mocked.getOwnedSession.mockResolvedValue(ownedSession);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockImplementation(() => {
      ownedSession.summaryJson = { ...ownedSession.summaryJson, assetGroups: { matchedGroups: 1 }, resolverNote: 'set by resolver' };
      return Promise.resolve({ ambiguousGroups: 2, matchedGroups: 0, providerErrorGroups: 0, status: 'needs_asset_review', totalGroups: 1, unmatchedGroups: 1 });
    });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping(input);

    expect((mocked.persist.mock.calls.at(-1)?.[0] as undefined | { summaryJson?: Record<string, unknown> })?.summaryJson).toEqual(expect.objectContaining({ assetGroups: { matchedGroups: 1 }, existing: true, resolverNote: 'set by resolver', status: 'needs_asset_review' }));
  });

  it('returns and persists post-resolution mixed supported and skipped counts', async () => {
    const ownedSession = session();
    mocked.getOwnedSession.mockResolvedValue(ownedSession);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue(Array.from({ length: 77 }, (_, index) => ({ Asset: `Asset ${index}`, Currency: 'EUR', Date: '2025-01-01', ExtId: `row-${index}`, Qty: '2', Total: '20' })));
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockImplementation(() => {
      ownedSession.status = 'partial';
      ownedSession.summaryJson = {
        ...ownedSession.summaryJson,
        assetGroups: { ambiguousGroups: 0, matchedGroups: 11, providerErrorGroups: 0, skippedGroups: 1, totalGroups: 12, unmatchedGroups: 1 },
        blockingRows: 46,
        canConfirm: true,
        duplicateRows: 0,
        importableRows: 31,
        invalidRows: 0,
        needsAssetReviewRows: 0,
        readyRows: 31,
        skippedRows: 46,
        status: 'partial',
        totalRows: 77,
        unsupportedAssets: [{ skippedRows: 46, symbol: 'EUR.USD' }],
      };
      return Promise.resolve({ ambiguousGroups: 0, matchedGroups: 11, providerErrorGroups: 0, status: 'partial', totalGroups: 12, unmatchedGroups: 1 });
    });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.confirmColumnMapping(input);

    expect(result).toMatchObject({ canConfirm: true, importableRows: 31, needsAssetReviewRows: 0, readyRows: 31, skippedRows: 46, status: 'partial', unsupportedAssets: [{ skippedRows: 46, symbol: 'EUR.USD' }] });
    expect(ownedSession.summaryJson).toMatchObject({ assetGroups: { matchedGroups: 11, skippedGroups: 1, unmatchedGroups: 1 }, importableRows: 31, readyRows: 31, skippedRows: 46, unsupportedAssets: [{ skippedRows: 46, symbol: 'EUR.USD' }] });
    expect((mocked.persist.mock.calls.at(-1)?.[0] as undefined | { summaryJson?: Record<string, unknown> })?.summaryJson).toEqual(ownedSession.summaryJson);
  });

  it('keeps all-supported resolver counts ready and unskipped', async () => {
    const ownedSession = session();
    mocked.getOwnedSession.mockResolvedValue(ownedSession);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue(Array.from({ length: 9 }, (_, index) => ({ Asset: `Asset ${index}`, Currency: 'EUR', Date: '2025-01-01', ExtId: `degiro-${index}`, Qty: '2', Total: '20' })));
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockImplementation(() => {
      ownedSession.status = 'ready_to_import';
      ownedSession.summaryJson = { ...ownedSession.summaryJson, canConfirm: true, importableRows: 9, needsAssetReviewRows: 0, readyRows: 9, skippedRows: 0, status: 'ready_to_import', totalRows: 9, unsupportedAssets: [] };
      return Promise.resolve({ ambiguousGroups: 0, matchedGroups: 9, providerErrorGroups: 0, status: 'ready_to_import', totalGroups: 9, unmatchedGroups: 0 });
    });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ canConfirm: true, importableRows: 9, readyRows: 9, skippedRows: 0, status: 'ready_to_import', unsupportedAssets: [] });
  });

  it('persists recoverable resolver failures and resolves with needs asset review', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockRejectedValueOnce(new Error('resolver boom'));

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ status: 'needs_asset_review' });
  });

  it('marks session needs asset review when resolver throws', async () => {
    const ownedSession = session();
    mocked.getOwnedSession.mockResolvedValue(ownedSession);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockRejectedValueOnce(new Error('resolver boom'));

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ status: 'needs_asset_review' });

    expect((ownedSession as { status: string; summaryJson?: Record<string, unknown> }).status).toBe('needs_asset_review');
    expect((ownedSession as { summaryJson?: Record<string, unknown> }).summaryJson).toEqual(expect.objectContaining({ assetResolutionError: { code: 'ASSET_RESOLUTION_FAILED', message: 'The assets could not be matched automatically' } }));
  });

  it('returns needs asset review when resolver requests it', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const resolveImportSessionAssets = withResolver('needs_asset_review');
    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input, { resolveImportSessionAssets })).resolves.toMatchObject({ status: 'needs_asset_review' });
  });

  it('parses localized numeric values and date format', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '31/12/2025', Qty: '1.234,56', Total: '12.345,67' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'dd/MM/yyyy', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-12-31T00:00:00.000Z', quantity: 1234.56, totalAmount: 12345.67 }) })]));
  });

  it('parses hyphenated day-first dates when dateFormat is dd-MM-yyyy', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '15-08-2025', Qty: '1', Total: '10' }, { Asset: 'ACME', Currency: 'EUR', Date: '31-03-2025', Qty: '1', Total: '10' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'dd-MM-yyyy', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } })).resolves.toMatchObject({ invalidRows: 0, readyRows: 2, status: 'ready_to_import', totalRows: 2 });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-08-15T00:00:00.000Z' }) })]));
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-03-31T00:00:00.000Z' }) })]));
  });

  it('parses uppercase date format aliases', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '12-06-2026', Qty: '1', Total: '10' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'DD-MM-YYYY', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } })).resolves.toMatchObject({ readyRows: 1, status: 'ready_to_import' });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2026-06-12T00:00:00.000Z' }) })]));
  });

  it('resolves wrong yyyy-MM-dd metadata to day-first for disambiguating samples and persists corrected transformations', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '12-06-2026', Qty: '1', Total: '10' }, { Asset: 'ACME', Currency: 'EUR', Date: '15-08-2025', Qty: '1', Total: '10' }, { Asset: 'ACME', Currency: 'EUR', Date: '31-03-2025', Qty: '1', Total: '10' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: '.', negativeAmountMeansBuy: true, thousandsSeparator: 'none' } })).resolves.toMatchObject({ invalidRows: 0, readyRows: 3, status: 'ready_to_import', totalRows: 3 });
    expect((mocked.persist.mock.calls[0]![0] as { columnMappingJson?: { confirmed?: { transformations?: { dateFormat?: string } } } }[])[0]!.columnMappingJson?.confirmed?.transformations?.dateFormat).toBe('dd/MM/yyyy');
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2026-06-12T00:00:00.000Z' }) })]));
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-08-15T00:00:00.000Z' }) })]));
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-03-31T00:00:00.000Z' }) })]));
  });

  it('keeps explicit month-first date format when it parses all ambiguous samples', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '04-05-2025', Qty: '1', Total: '10' }, { Asset: 'ACME', Currency: 'EUR', Date: '06-07-2025', Qty: '1', Total: '10' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'MM/dd/yyyy', decimalSeparator: '.', negativeAmountMeansBuy: true, thousandsSeparator: 'none' } })).resolves.toMatchObject({ invalidRows: 0, readyRows: 2, status: 'ready_to_import' });
    expect((mocked.persist.mock.calls[0]![0] as { columnMappingJson?: { confirmed?: { transformations?: { dateFormat?: string } } } }[])[0]!.columnMappingJson?.confirmed?.transformations?.dateFormat).toBe('MM/dd/yyyy');
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-04-05T00:00:00.000Z' }) })]));
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-06-07T00:00:00.000Z' }) })]));
  });

  it('falls back to day-first when ambiguous samples cannot be parsed by configured metadata', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '04-05-2025', Qty: '1', Total: '10' }, { Asset: 'ACME', Currency: 'EUR', Date: '06-07-2025', Qty: '1', Total: '10' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'bad-format', decimalSeparator: '.', negativeAmountMeansBuy: true, thousandsSeparator: 'none' } })).resolves.toMatchObject({ invalidRows: 0, readyRows: 2, status: 'ready_to_import' });
    expect((mocked.persist.mock.calls[0]![0] as { columnMappingJson?: { confirmed?: { transformations?: { dateFormat?: string } } } }[])[0]!.columnMappingJson?.confirmed?.transformations?.dateFormat).toBe('dd/MM/yyyy');
  });

  it('uses fixed currency when the file has no currency column', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Date: '2025-01-01', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { assetName: 'Asset', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date' }, fixedValues: { currency: 'EUR' } as unknown as ConfirmPortfolioColumnMappingInput['fixedValues'], transformations });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ settlementCurrencyCode: 'EUR' }) })]));
  });

  it('uses fixed transaction type when the file has no type column', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { assetName: 'Asset', currency: 'Currency', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date' }, fixedValues: { transactionType: 'BUY' } as unknown as ConfirmPortfolioColumnMappingInput['fixedValues'], transformations });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ transactionType: 'BUY' }) })]));
  });

  it('derives transaction type from signed total amount', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '-20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { assetName: 'Asset', currency: 'Currency', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date' }, derivedValues: { transactionType: 'totalAmountSign' } as unknown as ConfirmPortfolioColumnMappingInput['derivedValues'], transformations });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ transactionType: 'BUY' }) })]));
  });

  it('parses compact broker dates', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '20250131', Qty: '2', Total: '20' }, { Asset: 'ACME', Currency: 'EUR', Date: '20250131;235959', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'yyyyMMdd', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ date: '2025-01-31T00:00:00.000Z' }) })]));
  });

  it('derives unit price from localized total amount and quantity', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '1.234,56' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ unitPrice: 617.28 }) })]));
  });

  it('derives unit price when mapped unit price cell is blank', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '20', UnitPrice: '   ' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { assetName: 'Asset', currency: 'Currency', quantity: 'Qty', totalAmount: 'Total', transactionDate: 'Date', unitPrice: 'UnitPrice' }, transformations });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ unitPrice: 10 }) })]));
  });

  it('rejects blank required cells', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: ' ', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '20' }, { Asset: 'ACME', Currency: ' ', Date: '2025-01-01', Qty: '2', Total: '20' }, { Asset: 'ACME', Currency: 'EUR', Date: ' ', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } })).resolves.toMatchObject({ invalidRows: 3 });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ status: 'invalid' })]));
  });

  it('falls back to row hash for blank external ids', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: '   ', Qty: '2', Total: '20' }, { Asset: 'BETA', Currency: 'EUR', Date: '2025-01-01', ExtId: '   ', Qty: '2', Total: '20' }]);
    await service.confirmColumnMapping(input);
    const rows = (mocked.persist.mock.calls[0]![0] as { internalTransactionId: string }[]).slice(1);
    expect(rows[0]!.internalTransactionId).toMatch(/^portfolio-import:row-hash:/);
    expect(rows[1]!.internalTransactionId).toMatch(/^portfolio-import:row-hash:/);
    expect(rows[0]!.internalTransactionId).not.toBe(rows[1]!.internalTransactionId);
  });

  it('invalidates impossible calendar dates', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '31/02/2025', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'dd/MM/yyyy', decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } })).resolves.toMatchObject({ invalidRows: 1 });
    expect(mocked.sentryCaptureMessage).toHaveBeenCalledTimes(1);
  });

  it('invalidates impossible iso-like dates', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-02-31', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { decimalSeparator: ',', negativeAmountMeansBuy: true, thousandsSeparator: '.' } })).resolves.toMatchObject({ invalidRows: 1 });
  });

  it('marks invalid rows and partial session', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: 'bad', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } })).resolves.toMatchObject({ invalidRows: 1, status: 'partial' });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ failureReason: expect.any(String), status: 'invalid' })]));
  });

  it('reports why rows were invalid as readable text, without the cell values', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '4711abc', Total: '20' },
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '9055xyz', Total: '20' },
      { Asset: 'ACME', Currency: 'EUR', Date: '', Qty: '2', Total: '20' },
    ]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } });

    const report = mocked.sentryCaptureMessage.mock.calls[0]?.[1] as { extra: Record<string, unknown> };
    const reasons = report.extra['invalidRowReasons'] as string[];
    // Sentry cuts nested objects off at depth 3, so each reason is one string.
    expect(reasons.every((reason) => typeof reason === 'string')).toBe(true);
    expect(reasons.join('\n')).toMatch(/invalid mapped number/i);
    expect(reasons.join('\n')).toMatch(/transactionDate/);
    expect(JSON.stringify(report.extra)).not.toMatch(/4711|9055/);
  });

  it('records applied spec failure for unchanged confirmed mapping with invalid rows', async () => {
    mocked.getOwnedSession.mockResolvedValue(session({ columnMappingJson: { parserSpecContentHash: 'confirmed-hash', parserSpecKey: 77, source: 'spec' } }));
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: 'bad', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } });

    expect(mocked.recordSpecFailureByKey).toHaveBeenCalledWith({ contentHash: 'confirmed-hash', parserSpecKey: 77 });
  });

  it('marks duplicate rows with skip reason', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockImplementation(alreadyStored);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ duplicateRows: 1, status: 'partial' });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ skipReason: 'Duplicate internalTransactionId', status: 'duplicate' })]));
  });

  it('creates duplicate rows for repeated internal ids in file', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'same', Qty: '2', Total: '20' }, { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'same', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ duplicateRows: 1, readyRows: 1, status: 'partial' });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ skipReason: 'Duplicate internalTransactionId', status: 'duplicate' })]));
  });

  it('uses quantity sign direction when configured', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '-2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: ',', quantitySignIndicatesDirection: true, thousandsSeparator: '.' } });
    expect(mocked.persist).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ normalizedJson: expect.objectContaining({ quantity: 2, transactionType: 'SELL' }) })]));
  });

  it('stores explicit SELL quantities as positive magnitudes regardless of source sign', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'sell-negative', Qty: '-6', Total: '60', Type: 'Sell' },
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-02', ExtId: 'sell-positive', Qty: '6', Total: '60', Type: 'Sell' },
    ]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, transactionType: 'Type' }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: '.', thousandsSeparator: 'none' } });

    const rows = ((mocked.persist.mock.calls[0]?.[0] as undefined | { normalizedJson?: Record<string, unknown> }[]) ?? []).slice(1);
    expect(rows.map((row) => row.normalizedJson)).toEqual([
      expect.objectContaining({ quantity: 6, transactionType: 'SELL' }),
      expect.objectContaining({ quantity: 6, transactionType: 'SELL' }),
    ]);
  });

  it('derives direction from signed quantity before storing its positive magnitude', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'derived-sell', Qty: '-6', Total: '60' },
      { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-02', ExtId: 'derived-buy', Qty: '6', Total: '60' },
    ]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, derivedValues: { transactionType: 'quantitySign' } as unknown as ConfirmPortfolioColumnMappingInput['derivedValues'], transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: '.', thousandsSeparator: 'none' } });

    const rows = ((mocked.persist.mock.calls[0]?.[0] as undefined | { normalizedJson?: Record<string, unknown> }[]) ?? []).slice(1);
    expect(rows.map((row) => row.normalizedJson)).toEqual([
      expect.objectContaining({ quantity: 6, transactionType: 'SELL' }),
      expect.objectContaining({ quantity: 6, transactionType: 'BUY' }),
    ]);
  });

  it('canonicalizes explicit and sign-derived negative SELL rows to the same fallback id', async () => {
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    const { default: service } = await import('../portfolio-csv-column-mapping.service');

    mocked.getOwnedSession.mockResolvedValueOnce(session());
    mocked.parseCsvRows.mockReturnValueOnce([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '-6', Total: '60', Type: 'Sell' }]);
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined, transactionType: 'Type' }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: '.', thousandsSeparator: 'none' } });
    const explicitRow = (mocked.persist.mock.calls[0]?.[0] as undefined | { internalTransactionId?: string; normalizedJson?: Record<string, unknown> }[])?.[1];
    if (!explicitRow) throw new Error('Expected explicit SELL row');

    mocked.getOwnedSession.mockResolvedValueOnce(session());
    mocked.parseCsvRows.mockReturnValueOnce([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '-6', Total: '60' }]);
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, transformations: { dateFormat: 'yyyy-MM-dd', decimalSeparator: '.', quantitySignIndicatesDirection: true, thousandsSeparator: 'none' } });
    const derivedRow = (mocked.persist.mock.calls[3]?.[0] as undefined | { internalTransactionId?: string; normalizedJson?: Record<string, unknown> }[])?.[1];
    if (!derivedRow) throw new Error('Expected sign-derived SELL row');

    expect(explicitRow.normalizedJson).toEqual(expect.objectContaining({ quantity: 6, transactionType: 'SELL' }));
    expect(derivedRow.normalizedJson).toEqual(expect.objectContaining({ quantity: 6, transactionType: 'SELL' }));
    expect(explicitRow.internalTransactionId).toBe(derivedRow.internalTransactionId);
  });

  it('uses deterministic external hash ids and row-hash ids', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    await service.confirmColumnMapping(input);
    const extId = (mocked.persist.mock.calls[0]![0] as { internalTransactionId: string }[])[1]!.internalTransactionId;
    mocked.persist.mockReset();
    mocked.persist.mockImplementation(() => ({ flush: vi.fn().mockResolvedValue(undefined) }));
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '20' }]);
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } });
    const rowHashId = (mocked.persist.mock.calls[0]![0] as { internalTransactionId: string }[])[1]!.internalTransactionId;
    expect(extId).toMatch(/^portfolio-import:external:/);
    expect(rowHashId).toMatch(/^portfolio-import:row-hash:/);
  });

  it('soft deletes existing draft rows and never persists transactions', async () => {
    const existing = [{ deletedAt: undefined }];
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue(existing);
    mocked.findOne.mockResolvedValue(null);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined } });
    expect(existing[0]!.deletedAt).toBeInstanceOf(Date);
    expect(mocked.persist).not.toHaveBeenCalledWith(expect.objectContaining({ transactionKey: expect.anything() }));
  });

  it('never persists final financial transactions during confirmation', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);

    const resolveImportSessionAssets = withResolver();
    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping(input, { resolveImportSessionAssets });

    const persisted = mocked.persist.mock.calls.reduce<unknown[]>((acc, [value]) => acc.concat(Array.isArray(value) ? value : [value]), []);
    expect(persisted.some((value) => value?.constructor?.name === 'FinancialTransaction')).toBe(false);
  });

  it('does not call resolver for duplicate-only or invalid-only outcomes', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockImplementation(alreadyStored);

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await service.confirmColumnMapping(input);
    expect(mocked.resolveImportSessionAssets).not.toHaveBeenCalled();

    mocked.getOwnedSession.mockResolvedValue(session({ portfolioImportSessionKey: 12 }));
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', Qty: 'bad', Total: '20' }]);
    await service.confirmColumnMapping({ ...input, columnMapping: { ...input.columnMapping, externalTransactionId: undefined }, importSessionId: 12 });
    expect(mocked.resolveImportSessionAssets).not.toHaveBeenCalled();
  });

  it('keeps partial when resolver returns ready_to_import', async () => {
    mocked.getOwnedSession.mockResolvedValue(session());
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }, { Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockResolvedValueOnce({ ambiguousGroups: 0, matchedGroups: 0, providerErrorGroups: 0, status: 'ready_to_import', totalGroups: 1, unmatchedGroups: 0 });

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    await expect(service.confirmColumnMapping(input)).resolves.toMatchObject({ duplicateRows: 1, invalidRows: 0, readyRows: 1, skippedRows: 0, status: 'partial' });
  });

  it('recomputes canConfirm to false when asset resolution fails and falls back to needs_asset_review', async () => {
    const draftSession = session();
    mocked.getOwnedSession.mockResolvedValue(draftSession);
    mocked.getLimitedCsvObjectText.mockResolvedValue('csv');
    mocked.parseCsvRows.mockReturnValue([{ Asset: 'ACME', Currency: 'EUR', Date: '2025-01-01', ExtId: 'abc-1', Qty: '2', Total: '20' }]);
    mocked.find.mockResolvedValue([]);
    mocked.findOne.mockResolvedValue(null);
    mocked.resolveImportSessionAssets.mockRejectedValueOnce(new Error('provider unavailable'));

    const { default: service } = await import('../portfolio-csv-column-mapping.service');
    const result = await service.confirmColumnMapping(input);

    expect(result.status).toBe('needs_asset_review');
    expect(draftSession.summaryJson).toMatchObject({
      assetResolutionError: { code: 'ASSET_RESOLUTION_FAILED', message: 'The assets could not be matched automatically' },
      canConfirm: false,
      status: 'needs_asset_review',
    });
  });
});
