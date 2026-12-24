import { PassThrough } from 'node:stream';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES as TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { Currency } from '@entity/Currency';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialAssetType } from '@entity/FinancialAssetType';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportParserSpec } from '@entity/PortfolioImportParserSpec';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { writeHouseholdExport } from '@service/data-export/household-export';
import type { PortfolioColumnMapping } from '@service/portfolio/portfolio-csv-column-mapping.schema';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

import portfolioCsvColumnMappingService from '../portfolio-csv-column-mapping.service';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import portfolioImportFinalizeService from '../portfolio-import-finalize.service';
import portfolioImportSessionService from '../portfolio-import-session.service';
import portfolioTransactionService from '../portfolio-transaction.service';

/*
 * A certificate's quantity is the principal and its unit price 1, so in a file the total is the one
 * column left to say what a redemption paid. On any other certificate row it can only repeat the principal.
 */
describe('importing what a savings certificate redemption paid', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T21:30:00Z'), toFake: ['Date'] });
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    const eur = await setup.em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
    const type = setup.em.create(FinancialAssetType, { name: 'Savings Certificate' }, { partial: true });
    setup.em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: 'Certificado de Aforro — Série F', symbol: 'CA-SERIE-F' }, { partial: true });
    await setup.em.flush();
  });
  afterEach(() => { vi.useRealTimers(); });

  const WITH_TOTAL: PortfolioColumnMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', totalAmount: 'Total', transactionDate: 'Date', transactionType: 'Type' };
  const WITH_PRICE_AND_TOTAL: PortfolioColumnMapping = { ...WITH_TOTAL, unitPrice: 'Price' };
  const fileOf = (...rows: string[]) => ['Date,Type,Symbol,Quantity,Price,Total,Currency,Order', ...rows].join('\n');
  const BOUGHT = '2024-12-10,BUY,CA-SERIE-F,10000,1,10000,EUR,a';

  const readerOf = (csv: string) => ({
    getObjectSize: () => Promise.resolve(csv.length),
    getObjectText: () => Promise.resolve(csv),
    resolveImportSessionAssets: async (input: { importSessionId: number }) => {
      const resolved = await portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([{ Code: 'XX', Name: 'Something else' }]) });
      // A file that names the certificate its own way: the person picks it in the asset review.
      const picked = await DI.em.findOneOrFail(FinancialAsset, { symbol: 'CA-SERIE-F' });
      await DI.em.nativeUpdate(PortfolioImportRow, { portfolioImportSessionKey: { portfolioImportSessionKey: input.importSessionId }, status: PortfolioImportRowStatus.NEEDS_ASSET_REVIEW }, { financialAssetKey: picked, status: PortfolioImportRowStatus.READY });
      return resolved;
    },
  });
  async function newSession(portfolio = setup.portfolio) {
    const session = await portfolioImportSessionService.createSession({ appuser: setup.appuser, correlationId: `ca-${Math.random()}`, portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant: household.tenant });
    session.status = PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING;
    await DI.em.flush();
    return session.portfolioImportSessionKey;
  }
  async function preview(csv: string, columnMapping: PortfolioColumnMapping) {
    const importSessionId = await newSession();
    await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser: setup.appuser, columnMapping, importSessionId, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, tenant: household.tenant, transformations: {} }, readerOf(csv));
    return importSessionId;
  }
  async function finalize(importSessionId: number) {
    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    return portfolioImportFinalizeService.finalizeImportSession({ importSessionId });
  }
  const importFile = async (csv: string, columnMapping: PortfolioColumnMapping) => finalize(await preview(csv, columnMapping));
  const rowsOf = async (importSessionId: number) => (await db.em().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } }));
  const statusesOf = async (importSessionId: number) => (await rowsOf(importSessionId)).map(({ status }) => status);
  const stored = async (portfolio = setup.portfolio) => (await db.em().find(FinancialTransaction, { portfolioKey: { portfolioKey: portfolio.portfolioKey } }, { filters: false, orderBy: { transactionDate: 'asc', transactionKey: 'asc' } }))
    .map(({ quantity, settlementAmount, settlementUnitAmount }) => [quantity, settlementUnitAmount, settlementAmount]);

  it.each([
    ['a total and no unit price', WITH_TOTAL, '10500.50'],
    ['a unit price of 1 beside the total', WITH_PRICE_AND_TOTAL, '10500.50'],
    ['a total written as money out of the holding', WITH_PRICE_AND_TOTAL, '-10500.50'],
  ])('records the total as the amount received, from %s', async (_name, mapping, total) => {
    const importSessionId = await preview(fileOf(BOUGHT, `2026-12-18,SELL,CA-SERIE-F,10000,1,${total},EUR,b`), mapping);
    const rows = await rowsOf(importSessionId);
    expect(rows.map(({ status }) => status)).toEqual(['ready', 'ready']);
    expect(rows[1]?.normalizedJson).toMatchObject({ quantity: 10_000, totalAmount: Number(total), unitPrice: 1 });

    await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 0, importedRows: 2 });
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000], [-10_000, 1, -10_500.5]]);
    const { disposals } = await portfolioHoldingsService.getRealizedGainsReport(setup.appuser, { tenantKey: household.tenant.tenantKey });
    expect(disposals).toEqual([expect.objectContaining({ costBasis: 10_000, proceeds: 10_500.5, realizedGain: 500.5 })]);
  });

  it.each([
    ['the principal as its total', WITH_PRICE_AND_TOTAL, '4000'],
    ['an empty total', WITH_PRICE_AND_TOTAL, ''],
    ['only the principal as its total', WITH_TOTAL, '4000'],
  ])('records a redemption with %s at its principal', async (_name, mapping, total) => {
    await importFile(fileOf(BOUGHT, `2026-12-18,SELL,CA-SERIE-F,4000,1,${total},EUR,b`), mapping);
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000], [-4000, 1, -4000]]);
  });

  it.each([['with a total only', WITH_TOTAL], ['with a unit price of 1 too', WITH_PRICE_AND_TOTAL]])('refuses a subscription whose total is not its principal, in the preview, %s', async (_name, mapping) => {
    const importSessionId = await preview(fileOf(BOUGHT, '2025-01-10,BUY,CA-SERIE-F,1000,1,1050,EUR,b'), mapping);
    const rows = await rowsOf(importSessionId);
    expect(rows.map(({ status }) => status)).toEqual(['ready', 'invalid']);
    expect(rows[1]?.failureReason).toMatch(/redemption/);
    await finalize(importSessionId);
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000]]);
  });

  it('holds a certificate the person picked in the asset review to the same rules', async () => {
    const named = (row: string) => row.replace('CA-SERIE-F', 'AFORRO F');
    const importSessionId = await preview(fileOf(...[BOUGHT, '2025-01-10,BUY,CA-SERIE-F,1000,1,1050,EUR,b', '2026-12-18,SELL,CA-SERIE-F,4000,1,4200.20,EUR,c'].map(named)), WITH_TOTAL);
    await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 1, importedRows: 2 });
    expect((await rowsOf(importSessionId))[1]?.failureReason).toMatch(/redemption/);
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000], [-4000, 1, -4200.2]]);
  });

  it('still refuses a certificate priced at anything but 1', async () => {
    const importSessionId = await preview(fileOf(BOUGHT, '2026-12-18,SELL,CA-SERIE-F,10000,1.05,10500,EUR,b'), WITH_PRICE_AND_TOTAL);
    await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 1, importedRows: 1 });
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000]]);
  });

  it('refuses an amount received in another currency', async () => {
    const importSessionId = await preview(fileOf(BOUGHT, '2026-12-18,SELL,CA-SERIE-F,10000,1,10500.50,USD,b'), WITH_PRICE_AND_TOTAL);
    await expect(finalize(importSessionId)).resolves.toMatchObject({ importedRows: 1 });
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000]]);
  });

  it('leaves a share’s total, which can include costs, out of its amount as before', async () => {
    await importFile(fileOf('2026-01-10,BUY,AAPL,10,5,51,USD,a', '2026-02-10,SELL,AAPL,10,6,59,USD,b'), WITH_PRICE_AND_TOTAL);
    await expect(stored()).resolves.toEqual([[10, 5, 50], [-10, 6, -60]]);
  });

  it.each([['with order ids', { externalTransactionId: 'Order' }], ['without', {}]])('recognises the redemption when the file is imported again, %s', async (_name, order) => {
    const file = fileOf(BOUGHT, '2026-12-18,SELL,CA-SERIE-F,10000,1,10500.50,EUR,b');
    await importFile(file, { ...WITH_TOTAL, ...order });
    const again = await preview(file, { ...WITH_PRICE_AND_TOTAL, ...order });
    await expect(statusesOf(again)).resolves.toEqual(['duplicate', 'duplicate']);
    // Its rows go in time; the stored trades still tell.
    await DI.em.nativeDelete(PortfolioImportRow, {});
    const later = await preview(file, { ...WITH_TOTAL, ...order });
    await expect(statusesOf(later)).resolves.toEqual(['duplicate', 'duplicate']);
    await expect(stored()).resolves.toHaveLength(2);
  });

  describe.each([
    ['first with a total only', WITH_TOTAL, WITH_TOTAL],
    ['then with a unit price too', WITH_TOTAL, WITH_PRICE_AND_TOTAL],
    ['first with a unit price too', WITH_PRICE_AND_TOTAL, WITH_TOTAL],
  ])('of a certificate the person picked, %s', (_name, first, then) => {
    const file = fileOf('2024-12-10,BUY,AFORRO F,10000,1,10000,EUR,a', '2026-12-18,SELL,AFORRO F,4000,1,4200.20,EUR,b');

    it.each([['while its first rows are kept', false], ['once they are gone', true]])('recognises the redemption by its order id %s', async (_when, purged) => {
      await importFile(file, { ...first, externalTransactionId: 'Order' });
      if (purged) await DI.em.nativeDelete(PortfolioImportRow, {});
      const again = await preview(file, { ...then, externalTransactionId: 'Order' });
      await expect(statusesOf(again)).resolves.toEqual(['duplicate', 'duplicate']);
      await finalize(again);
      await expect(stored()).resolves.toEqual([[10_000, 1, 10_000], [-4000, 1, -4200.2]]);
    });
  });

  it.each([['by its symbol', 'CA-SERIE-F'], ['picked by the person', 'AFORRO F']])('tells two redemptions of one principal in an order by what they paid, %s', async (_name, ticker) => {
    const sale = (total: string) => `2026-12-18,SELL,${ticker},4000,1,${total},EUR,b`;
    const mapping = { ...WITH_PRICE_AND_TOTAL, externalTransactionId: 'Order' };
    await importFile(fileOf(`2024-12-10,BUY,${ticker},10000,1,10000,EUR,a`, sale('4200.20')), mapping);
    await DI.em.nativeDelete(PortfolioImportRow, {});
    const again = await preview(fileOf(sale('4100.10'), sale('4200.20')), mapping);
    await expect(statusesOf(again)).resolves.toEqual(['ready', 'duplicate']);
  });

  describe.each([['while its first rows are kept', false], ['once they are gone', true]])('an order with another asset beside a stored certificate, %s', (_when, purged) => {
    it.each([
      ['another série', 'BUY,CA-SERIE-F,1000,1,1000', 'BUY,CA-SERIE-E,1000,1,1000', '1000'],
      ['another série redeemed for the same amount', 'SELL,CA-SERIE-F,1000,1,1050.05', 'SELL,CA-SERIE-E,1000,1,1050.05', '1050.05'],
      ['another série redeemed for the amount first stored', 'SELL,CA-SERIE-F,1000,1,1050.05', 'SELL,CA-SERIE-E,1000,1,1060.06', '1050.05'],
      ['a share', 'BUY,AAPL,1000,1,1000', 'BUY,CA-SERIE-E,1000,1,1000', '1000'],
    ])('keeps %s apart, whichever comes first', async (_name, other, certificate, storedTotal) => {
      const type = await setup.em.findOneOrFail(FinancialAssetType, { name: 'Savings Certificate' });
      const eur = await setup.em.findOneOrFail(Currency, { currencyKey: household.currency.currencyKey });
      setup.em.create(FinancialAsset, { currencyKey: eur, financialAssetTypeKey: type, name: 'Certificado de Aforro — Série E', symbol: 'CA-SERIE-E' }, { partial: true });
      await setup.em.flush();
      const line = (trade: string) => `2026-12-18,${trade},EUR,x`;
      const mapping = { ...WITH_PRICE_AND_TOTAL, externalTransactionId: 'Order' };
      const first = certificate.replace(/[^,]+$/, storedTotal);
      await importFile(fileOf('2024-12-10,BUY,CA-SERIE-E,5000,1,5000,EUR,a', line(first)), mapping);
      if (purged) await DI.em.nativeDelete(PortfolioImportRow, {});
      await expect(statusesOf(await preview(fileOf(line(other), line(certificate)), mapping))).resolves.toEqual(['ready', 'duplicate']);
      await expect(statusesOf(await preview(fileOf(line(certificate), line(other)), mapping))).resolves.toEqual(['duplicate', 'ready']);
    });
  });

  it('still imports another redemption of the same order', async () => {
    const sale = '2026-12-18,SELL,AFORRO F,4000,1,4200.20,EUR,b';
    const mapping = { ...WITH_TOTAL, externalTransactionId: 'Order' };
    await importFile(fileOf('2024-12-10,BUY,AFORRO F,10000,1,10000,EUR,a', sale), mapping);
    await DI.em.nativeDelete(PortfolioImportRow, {});
    const again = await preview(fileOf(sale, '2026-12-18,SELL,AFORRO F,1000,1,1050.05,EUR,b'), mapping);
    await expect(statusesOf(again)).resolves.toEqual(['duplicate', 'ready']);
  });

  it.each([['the symbol', 'CA-SERIE-F'], ['a name of its own', 'AFORRO F']])('finds a subscription stored before its total was refused, under %s', async (_name, ticker) => {
    const file = (total: string) => fileOf(`2024-12-10,BUY,${ticker},10000,1,${total},EUR,a`);
    const mapping = { ...WITH_PRICE_AND_TOTAL, externalTransactionId: 'Order' };
    await importFile(file('10000'), mapping);
    await expect(statusesOf(await preview(file('10500'), mapping))).resolves.toEqual(['duplicate']);
  });

  it('does not count a refused total against the saved mapping', async () => {
    await preview(fileOf(BOUGHT, '2025-01-10,BUY,CA-SERIE-F,1000,1,1050,EUR,b'), WITH_PRICE_AND_TOTAL);
    await expect(db.em().count(PortfolioImportParserSpec, {}, { filters: false })).resolves.toBe(1);
  });

  it('knows a certificate by its symbol in any case', async () => {
    const importSessionId = await preview(fileOf(BOUGHT.replace('CA-SERIE-F', 'ca-serie-f'), '2025-01-10,BUY,ca-serie-f,1000,1,1050,EUR,b'), WITH_TOTAL);
    await expect(statusesOf(importSessionId)).resolves.toEqual(['ready', 'invalid']);
  });

  it('leaves a redemption an older version imported at its principal as it is', async () => {
    const file = fileOf(BOUGHT, '2026-12-18,SELL,CA-SERIE-F,10000,1,10500.50,EUR,b');
    await importFile(file, WITH_PRICE_AND_TOTAL);
    await DI.em.nativeUpdate(FinancialTransaction, { quantity: -10_000 }, { settlementAmount: -10_000 });
    const again = await preview(file, WITH_PRICE_AND_TOTAL);
    await expect(statusesOf(again)).resolves.toEqual(['duplicate', 'duplicate']);
    await expect(stored()).resolves.toEqual([[10_000, 1, 10_000], [-10_000, 1, -10_000]]);
  });

  it('reads back the CSV the app exports, with the amounts received', async () => {
    const eur = household.currency.currencyKey;
    const trade = (financialTransactionTypeId: number, day: string, quantity: number, amountReceived?: number) => portfolioTransactionService.createPortfolioTransaction(setup.appuser, {
      amountReceived, assetSymbol: 'CA-SERIE-F', financialTransactionTypeId, portfolioId: setup.portfolio.portfolioKey, quantity, settlementCurrencyId: eur, skipMaintenance: true, tenantId: household.tenant.tenantKey, transactionDate: new Date(`${day}T12:00:00.000Z`), unitPrice: 1,
    });
    await trade(TYPES.BUY, '2024-12-10', 10_000);
    await trade(TYPES.SELL, '2026-12-01', 4000, 4200.2);
    await trade(TYPES.SELL, '2026-12-18', 1000);
    const chunks: Buffer[] = [];
    const output = new PassThrough().on('data', (chunk: Buffer) => chunks.push(chunk));
    await writeHouseholdExport(db.em(), { appuserKey: setup.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, output);
    const csv = strFromU8(unzipSync(new Uint8Array(Buffer.concat(chunks)))['csv/portfolio-transactions.csv']!);

    const other = DI.em.create(Portfolio, { currencyKey: setup.portfolio.currencyKey, name: 'Copy', portfolioOwnerAppuserKey: setup.appuser, tenantKey: setup.portfolio.tenantKey }, { partial: true });
    await DI.em.flush();
    const importSessionId = await newSession(other);
    const { columnMapping: suggestion } = await portfolioCsvColumnMappingService.suggestColumnMapping({ allowModel: false, appuser: setup.appuser, importSessionId, tenant: household.tenant }, readerOf(csv));
    expect(suggestion?.columnMapping).toMatchObject({ quantity: 'quantity', totalAmount: 'amount', unitPrice: 'unit_price' });
    await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser: setup.appuser, columnMapping: suggestion!.columnMapping, importSessionId, layout: suggestion!.layout, tenant: household.tenant, transformations: suggestion!.transformations }, readerOf(csv));
    await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 0, importedRows: 3 });

    await expect(stored(other)).resolves.toEqual(await stored());
    await expect(stored(other)).resolves.toEqual([[10_000, 1, 10_000], [-4000, 1, -4200.2], [-1000, 1, -1000]]);
  });
});
