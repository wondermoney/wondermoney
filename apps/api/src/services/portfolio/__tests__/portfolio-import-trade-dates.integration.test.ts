import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { DI } from '@app/database/di';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { parseCsvRows } from '@service/account/csv-upload-boundary.service';
import type { PortfolioColumnMapping } from '@service/portfolio/portfolio-csv-column-mapping.schema';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('../portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));

import portfolioCsvColumnMappingService from '../portfolio-csv-column-mapping.service';
import PortfolioCsvParsePreviewService from '../portfolio-csv-parse-preview.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import portfolioImportFinalizeService from '../portfolio-import-finalize.service';
import portfolioImportSessionService from '../portfolio-import-session.service';

/*
 * An imported trade is held to the days a trade entered by hand is: from 1900 to a day that has
 * started somewhere. The preview lists the others as invalid, and the import writes what the
 * preview said it would.
 */
describe('the trade dates a portfolio import accepts', () => {
  const db = useTestDatabase();
  let household: Household;
  let setup: PortfolioSetup;

  // 10:00 UTC on the 20th: the 21st has just started at UTC+14, the 22nd nowhere.
  const setNow = (time: string) => vi.setSystemTime(new Date(time));

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-11-20T10:00:00Z'), toFake: ['Date'] });
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });
  afterEach(() => { vi.useRealTimers(); });

  const TRADE_MAPPING: PortfolioColumnMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price' };
  const POSITION_MAPPING: PortfolioColumnMapping = { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Date', unitPrice: 'Price' };

  /** One row per date; the quantity is the row's number. */
  const fileOf = (dates: string[]) => ['Date,Type,Symbol,Quantity,Price,Currency,Order', ...dates.map((date, index) => `${date},BUY,AAPL,${index + 1},10,USD,order-${index + 1}`)].join('\n');
  const internalFileOf = (dates: string[]) => ['date,assetSymbol,transactionTypeId,quantity,unitPrice,settlementCurrencyId,internalTransactionId', ...dates.map((date, index) => `${date},AAPL,${FINANCIAL_TRANSACTION_TYPES.BUY},${index + 1},10,${setup.usd.currencyKey},own-${index + 1}`)].join('\n');

  // The internal layout names no currency, so its asset is found by the mapping a person confirmed.
  const resolveImportSessionAssets = async (input: { importSessionId: number }) => {
    const resolved = await portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([{ Code: 'AAPL', Currency: 'USD', Exchange: 'US', Name: 'Apple' }]) });
    await DI.em.nativeUpdate(PortfolioImportRow, { portfolioImportSessionKey: { portfolioImportSessionKey: input.importSessionId }, status: PortfolioImportRowStatus.NEEDS_ASSET_REVIEW }, { financialAssetKey: setup.asset, status: PortfolioImportRowStatus.READY });
    return resolved;
  };
  const readerOf = (csv: string) => ({ getObjectSize: () => Promise.resolve(csv.length), getObjectText: () => Promise.resolve(csv), resolveImportSessionAssets });

  async function parse(csv: string, importType?: PortfolioImportSessionType) {
    const session = await portfolioImportSessionService.createSession({ appuser: setup.appuser, correlationId: `dates-${Math.random()}`, importType, portfolioId: setup.portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant: household.tenant });
    session.status = PortfolioImportSessionStatus.PARSING;
    await DI.em.flush();
    await new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId: session.portfolioImportSessionKey }, { ...readerOf(csv), parseCsvRows });
    return session.portfolioImportSessionKey;
  }

  async function mapColumns(importSessionId: number, csv: string, columnMapping: PortfolioColumnMapping) {
    await portfolioCsvColumnMappingService.confirmColumnMapping({ appuser: setup.appuser, columnMapping, importSessionId, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, tenant: household.tenant, transformations: {} }, readerOf(csv));
    return importSessionId;
  }

  const layouts = {
    'a mapped trade history': async (dates: string[]) => mapColumns(await parse(fileOf(dates)), fileOf(dates), TRADE_MAPPING),
    'a mapped trade history with order ids': async (dates: string[]) => mapColumns(await parse(fileOf(dates)), fileOf(dates), { ...TRADE_MAPPING, externalTransactionId: 'Order' }),
    'current positions': async (dates: string[]) => mapColumns(await parse(fileOf(dates), PortfolioImportSessionType.POSITIONS), fileOf(dates), POSITION_MAPPING),
    'the internal layout': (dates: string[]) => parse(internalFileOf(dates)),
  };

  async function finalize(importSessionId: number) {
    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    return portfolioImportFinalizeService.finalizeImportSession({ importSessionId });
  }
  async function rowsOf(importSessionId: number) {
    const rows = await db.em().find(PortfolioImportRow, { deletedAt: undefined, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });
    return rows.map((row) => [row.status, row.failureReason ?? null]);
  }
  const storedDays = async () => (await db.em().find(FinancialTransaction, { portfolioKey: { portfolioKey: setup.portfolio.portfolioKey } }, { filters: false, orderBy: { transactionDate: 'asc' } })).map((trade) => trade.transactionDate?.toISOString().slice(0, 10));

  const FUTURE = 'Date cannot be in the future';
  const TOO_EARLY = 'Date cannot be before 1900-01-01';

  describe.each(Object.entries(layouts))('%s', (name, preview) => {
    it('lists a trade on a day still to come, or before 1900, as invalid and imports the rest', async () => {
      const importSessionId = await preview(['2026-11-19', '2026-11-22', '2026-11-21', '2027-03-01', '1899-12-31']);

      expect(await rowsOf(importSessionId)).toEqual([['ready', null], ['invalid', FUTURE], ['ready', null], ['invalid', FUTURE], ['invalid', TOO_EARLY]]);
      await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 0, importedRows: 2, invalidRows: 3 });
      expect(await storedDays()).toEqual(['2026-11-19', '2026-11-21']);
    });

    it('refuses tomorrow until it has started somewhere', async () => {
      setNow('2026-11-20T09:59:00Z');
      expect(await rowsOf(await preview(['2026-11-20', '2026-11-21']))).toEqual([['ready', null], ['invalid', FUTURE]]);
    });

    it('imports the refused trade once its day has come', async () => {
      await finalize(await preview(['2026-11-19', '2026-11-25']));
      setNow('2026-11-25T12:00:00Z');
      const again = await preview(['2026-11-19', '2026-11-25']);
      // A position whose asset already has trades waits for the person.
      const isPosition = name === 'current positions';
      expect(await rowsOf(again)).toEqual([['duplicate', null], [isPosition ? 'skipped' : 'ready', null]]);
      if (isPosition) return;
      await finalize(again);
      expect(await storedDays()).toEqual(['2026-11-19', '2026-11-25']);
    });

    it('still recognises a future trade stored before they were refused', async () => {
      setNow('2026-12-01T12:00:00Z');
      await finalize(await preview(['2026-11-19', '2026-11-25']));
      setNow('2026-11-20T10:00:00Z');
      expect(await rowsOf(await preview(['2026-11-19', '2026-11-25', '2026-11-26']))).toEqual([['duplicate', null], ['duplicate', null], ['invalid', FUTURE]]);
      expect(await storedDays()).toEqual(['2026-11-19', '2026-11-25']);
    });

    it('fails only the future row of a file previewed before they were refused', async () => {
      setNow('2026-12-01T12:00:00Z');
      const importSessionId = await preview(['2026-11-19', '2026-11-25']);
      setNow('2026-11-20T10:00:00Z');
      await expect(finalize(importSessionId)).resolves.toMatchObject({ failedRows: 1, importedRows: 1 });
      expect(await rowsOf(importSessionId)).toEqual([['imported', null], ['failed', FUTURE]]);
      expect(await storedDays()).toEqual(['2026-11-19']);
    });
  });
});
