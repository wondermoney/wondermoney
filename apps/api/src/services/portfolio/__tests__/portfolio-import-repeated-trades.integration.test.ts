import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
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
import { generatePortfolioImportInternalTransactionId } from '../portfolio-csv-column-mapping.utils';
import portfolioHoldingsService from '../portfolio-holdings.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import portfolioImportFinalizeService from '../portfolio-import-finalize.service';
import portfolioImportSessionService from '../portfolio-import-session.service';

/*
 * A broker file lists what was traded: an order filled in parts has a row for each part, and a day's
 * trades come in whatever order the broker writes them. Every row is a trade of its own, and a
 * file imported again, longer or in another order, adds only the trades that are not there yet.
 */
const HEADER = 'Date,Type,Ticker,Quantity,Price,Currency';
const HEADER_WITH_ID = `${HEADER},Order ID`;
const FILL_60 = '2026-01-05,BUY,ACME,60,100,EUR,ord-1';
const FILL_40 = '2026-01-05,BUY,ACME,40,100.5,EUR,ord-1';
const FILL_20 = '2026-01-05,BUY,ACME,20,100.5,EUR,ord-1';
const PLAIN_BUY = '2026-01-05,BUY,ACME,5,100,EUR';

describe('importing a broker file with repeated and same-day trades', () => {
  const db = useTestDatabase();
  let appuser: Appuser;
  let portfolio: Portfolio;
  let tenant: { tenantKey: number };

  beforeEach(async () => {
    const em = db.em();
    for (const [name, key] of Object.entries(FINANCIAL_TRANSACTION_TYPES)) em.create(FinancialTransactionType, { financialTransactionTypeKey: key, name }, { partial: true });
    const stock = em.create(FinancialAssetType, { name: 'Stock' }, { partial: true });
    await em.flush();
    const household = await seedHousehold(em);
    for (const symbol of ['ACME', 'BETA']) em.create(FinancialAsset, { currencyKey: household.currency, financialAssetTypeKey: stock, name: `${symbol} Corp`, symbol }, { partial: true });
    appuser = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    tenant = { tenantKey: household.tenant.tenantKey };
  });

  async function preview(lines: string[], brokerId?: number) {
    const csv = lines.join('\n');
    const session = await portfolioImportSessionService.createSession({ appuser, brokerId, correlationId: `import-${Math.random()}`, portfolioId: portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
    session.status = PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING;
    await DI.em.flush();
    const importSessionId = session.portfolioImportSessionKey;
    const confirmed = await portfolioCsvColumnMappingService.confirmColumnMapping({
      appuser,
      columnMapping: { currency: 'Currency', ...(lines[0]?.includes('Order ID') ? { externalTransactionId: 'Order ID' } : {}), quantity: 'Quantity', ticker: 'Ticker', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price' },
      importSessionId,
      layout: { dataStartRowIndex: 1, headerRowIndex: 0 },
      tenant,
      transformations: { decimalSeparator: '.' },
    }, {
      getObjectSize: () => Promise.resolve(csv.length),
      getObjectText: () => Promise.resolve(csv),
      parseCsvRows,
      resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([]) }),
    });
    return { duplicates: confirmed.duplicateRows, importSessionId, ready: confirmed.readyRows };
  }

  async function finalize(importSessionId: number) {
    await DI.em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
    DI.em.clear();
    const result = await portfolioImportFinalizeService.finalizeImportSession({ importSessionId });
    DI.em.clear();
    return result;
  }

  /** Imports the file, checking that the import does what its preview said. Returns the rows imported. */
  async function importFile(...lines: string[]) {
    const { duplicates, importSessionId, ready } = await preview(lines);
    if (ready === 0) return 0;
    const result = await finalize(importSessionId);
    expect(result).toMatchObject({ duplicateRows: duplicates, failedRows: 0, importedRows: ready });
    return result.importedRows;
  }

  const trades = () => DI.em.fork().find(FinancialTransaction, { portfolioKey: portfolio }, { orderBy: { transactionKey: 'asc' } });
  const quantities = async () => (await trades()).map((trade) => trade.quantity).sort((a, b) => a - b);
  const rowsOf = (importSessionId: number) => DI.em.fork().find(PortfolioImportRow, { portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });

  describe('an order filled in parts', () => {
    it('imports every part, and the first keeps the id the order id alone gives', async () => {
      expect(await importFile(HEADER_WITH_ID, FILL_60, FILL_40)).toBe(2);

      const [first, second] = await trades();
      expect([first?.quantity, second?.quantity]).toEqual([60, 40]);
      expect(first?.internalTransactionId).toBe(generatePortfolioImportInternalTransactionId({ externalTransactionId: 'ord-1', portfolioId: portfolio.portfolioKey, tenantId: tenant.tenantKey }));
    });

    it.each([
      ['again', [FILL_60, FILL_40]],
      ['in reverse', [FILL_40, FILL_60]],
    ])('finds every part when the file is imported %s', async (_name, lines) => {
      await importFile(HEADER_WITH_ID, FILL_60, FILL_40);
      expect(await importFile(HEADER_WITH_ID, ...lines)).toBe(0);
      expect(await quantities()).toEqual([40, 60]);
    });

    it.each([
      ['below', [FILL_60, FILL_40, FILL_20]],
      ['above', [FILL_20, FILL_40, FILL_60]],
    ])('adds only the new part of a file that has grown %s', async (_name, lines) => {
      await importFile(HEADER_WITH_ID, FILL_60, FILL_40);
      expect(await importFile(HEADER_WITH_ID, ...lines)).toBe(1);
      expect(await quantities()).toEqual([20, 40, 60]);
    });

    // Before parts were told apart, only the first row of the order was stored, under the order's id.
    it.each([
      ['in the same order', [FILL_60, FILL_40]],
      ['in reverse', [FILL_40, FILL_60]],
    ])('adds the part an earlier import dropped, %s', async (_name, lines) => {
      await importFile(HEADER_WITH_ID, FILL_60);
      expect(await importFile(HEADER_WITH_ID, ...lines)).toBe(1);
      expect(await quantities()).toEqual([40, 60]);
    });

    it('still knows which part it stored after the person corrected it', async () => {
      await importFile(HEADER_WITH_ID, FILL_60);
      await DI.em.nativeUpdate(FinancialTransaction, { portfolioKey: portfolio }, { quantity: 61 });
      expect(await importFile(HEADER_WITH_ID, FILL_40, FILL_60)).toBe(1);
      expect(await quantities()).toEqual([40, 61]);
    });

    it.each([
      ['a file with only another part', 'kept', [FILL_60], [FILL_40], [40, 60]],
      ['a file with only another part', 'gone', [FILL_60], [FILL_40], [40, 60]],
      ['a file with only a later part of an order already stored in parts', 'kept', [FILL_60, FILL_40], [FILL_20], [20, 40, 60]],
      ['a file with only a later part of an order already stored in parts', 'gone', [FILL_60, FILL_40], [FILL_20], [20, 40, 60]],
      ['a file that has some of the stored parts and a new one', 'kept', [FILL_40, FILL_60], [FILL_60, FILL_20], [20, 40, 60]],
    ])('adds the new part of %s, with the earlier import rows %s', async (_name, earlierRows, before, after, expected) => {
      await importFile(HEADER_WITH_ID, ...before);
      // The rows of an import are deleted after a while; its trades stay.
      if (earlierRows === 'gone') await DI.em.nativeDelete(PortfolioImportRow, {});
      expect(await importFile(HEADER_WITH_ID, ...after)).toBe(1);
      expect(await quantities()).toEqual(expected);
      expect(await importFile(HEADER_WITH_ID, ...after)).toBe(0);
    });

    it.each([
      ['full date-times', '2026-01-05T09:00:00Z', '2026-01-05T09:30:00Z', '2026-01-05T10:00:00Z'],
      ['compact dates and times', '20260105;090000', '20260105;093000', '20260105;100000'],
    ])('tells parts alike but for their time apart across files: %s', async (_name, ...times) => {
      const parts = times.map((time) => FILL_60.replace('2026-01-05', time));
      for (const part of parts) expect(await importFile(HEADER_WITH_ID, part)).toBe(1);
      expect(await importFile(HEADER_WITH_ID, ...parts.toReversed())).toBe(0);
      expect(await quantities()).toEqual([60, 60, 60]);
    });

    it('imports both parts when two previews of one part each are confirmed after one another', async () => {
      const first = await preview([HEADER_WITH_ID, FILL_60]);
      const second = await preview([HEADER_WITH_ID, FILL_40]);
      await finalize(first.importSessionId);
      expect(await finalize(second.importSessionId)).toMatchObject({ duplicateRows: 0, importedRows: 1 });
      expect(await quantities()).toEqual([40, 60]);
    });

    it('knows a corrected trade by its day, side, asset and price once the row it came from is gone', async () => {
      await importFile(HEADER_WITH_ID, FILL_60);
      await DI.em.nativeUpdate(FinancialTransaction, { portfolioKey: portfolio }, { quantity: 61 });
      await DI.em.nativeDelete(PortfolioImportRow, {});
      expect(await importFile(HEADER_WITH_ID, FILL_40, FILL_60)).toBe(1);
      expect(await quantities()).toEqual([40, 61]);
    });

    it.each([['kept', false], ['gone', true]])('finds every part after the ticker is renamed, with the import rows %s', async (_name, purged) => {
      await importFile(HEADER_WITH_ID, FILL_60, FILL_40);
      if (purged) await DI.em.nativeDelete(PortfolioImportRow, {});
      expect(await importFile(HEADER_WITH_ID, ...[FILL_40, FILL_60].map((row) => row.replace('ACME', 'BETA')))).toBe(0);
      expect(await quantities()).toEqual([40, 60]);
    });

    it("finds a part stored under another id by its order, among the same broker's trades only", async () => {
      const em = db.em();
      const [broker, otherBroker] = ['one', 'two'].map((name) => em.create(FinancialBroker, { displayName: name, name }, { partial: true }));
      await em.flush();
      const { importSessionId } = await preview([HEADER_WITH_ID, FILL_60], broker?.financialBrokerKey);
      await finalize(importSessionId);
      await DI.em.nativeUpdate(FinancialTransaction, { portfolioKey: portfolio }, { internalTransactionId: 'restored-1' });

      expect(await preview([HEADER_WITH_ID, FILL_60], broker?.financialBrokerKey)).toMatchObject({ duplicates: 1, ready: 0 });
      expect(await preview([HEADER_WITH_ID, FILL_60], otherBroker?.financialBrokerKey)).toMatchObject({ duplicates: 0, ready: 1 });
    });

    it('does not bring back a part the person deleted, and the preview says so', async () => {
      await importFile(HEADER_WITH_ID, FILL_60, FILL_40);
      await DI.em.nativeUpdate(FinancialTransaction, { portfolioKey: portfolio, quantity: 60 }, { deletedAt: new Date() });
      expect(await preview([HEADER_WITH_ID, FILL_40, FILL_60])).toMatchObject({ duplicates: 2, ready: 0 });
    });

    it('imports each part once when two previews of the file, in opposite orders, are both confirmed', async () => {
      const first = await preview([HEADER_WITH_ID, FILL_60, FILL_40]);
      const second = await preview([HEADER_WITH_ID, FILL_40, FILL_60]);
      await finalize(first.importSessionId);
      await finalize(second.importSessionId);
      expect(await quantities()).toEqual([40, 60]);
    });

    it('keeps two rows apart when any cell differs, and drops one repeated whole', async () => {
      const header = `${HEADER_WITH_ID},Time`;
      const lines = [header, `${FILL_60},09:04`, `${FILL_60},09:05`, `${FILL_60},09:05`];
      const { duplicates, importSessionId, ready } = await preview(lines);
      expect({ duplicates, ready }).toEqual({ duplicates: 1, ready: 2 });
      await finalize(importSessionId);
      expect(await quantities()).toEqual([60, 60]);
      expect(await preview([header, ...lines.slice(1).reverse()])).toMatchObject({ duplicates: 3, ready: 0 });
    });

    it('keeps the trades of different assets under one order id apart', async () => {
      const beta = FILL_60.replace('ACME', 'BETA');
      await importFile(HEADER_WITH_ID, FILL_60);
      expect(await importFile(HEADER_WITH_ID, beta, FILL_60)).toBe(1);
      const stored = await DI.em.fork().find(FinancialTransaction, { portfolioKey: portfolio }, { populate: ['financialAssetKey'] });
      expect(stored.map((trade) => trade.financialAssetKey?.symbol).sort()).toEqual(['ACME', 'BETA']);
    });
  });

  it("adds a household's trades whatever another household stored for the same order", async () => {
    await importFile(HEADER_WITH_ID, FILL_60, FILL_40);
    const em = db.em();
    const other = await seedHousehold(em);
    appuser = await em.findOneOrFail(Appuser, { appuserKey: other.appuser.appuserKey }, { filters: false, populate: ['currencyKey'] });
    portfolio = em.create(Portfolio, { currencyKey: other.currency, name: 'Theirs', portfolioOwnerAppuserKey: appuser, tenantKey: other.tenant }, { partial: true });
    await em.flush();
    tenant = { tenantKey: other.tenant.tenantKey };

    expect(await importFile(HEADER_WITH_ID, FILL_40, FILL_60)).toBe(2);
    expect(await quantities()).toEqual([40, 60]);
  });

  describe('identical trades without an id', () => {
    it('imports each of them, and the first keeps the id it always had', async () => {
      await importFile(HEADER, PLAIN_BUY);
      const [stored] = await trades();
      const { duplicates, importSessionId, ready } = await preview([HEADER, PLAIN_BUY, PLAIN_BUY, PLAIN_BUY]);
      expect({ duplicates, ready }).toEqual({ duplicates: 1, ready: 2 });
      const rows = await rowsOf(importSessionId);
      expect(rows.map((row) => row.status)).toEqual([PortfolioImportRowStatus.DUPLICATE, PortfolioImportRowStatus.READY, PortfolioImportRowStatus.READY]);
      expect(rows[0]?.internalTransactionId).toBe(stored?.internalTransactionId);
      await finalize(importSessionId);
      expect(await quantities()).toEqual([5, 5, 5]);
    });

    it('finds them all when the file is imported again, and only the new one when it has grown', async () => {
      const other = '2026-01-06,BUY,ACME,7,100,EUR';
      await importFile(HEADER, PLAIN_BUY, PLAIN_BUY, other);
      expect(await importFile(HEADER, PLAIN_BUY, PLAIN_BUY, other)).toBe(0);
      expect(await importFile(HEADER, other, PLAIN_BUY, PLAIN_BUY)).toBe(0);
      expect(await importFile(HEADER, other, PLAIN_BUY, PLAIN_BUY, PLAIN_BUY)).toBe(1);
      expect(await quantities()).toEqual([5, 5, 5, 7]);
    });
  });

  describe('a buy and a sale on one day', () => {
    const BUY = '2026-03-10,BUY,ACME,10,100,EUR';
    const SELL = '2026-03-10,SELL,ACME,10,110,EUR';

    it.each([['newest first', [SELL, BUY]], ['oldest first', [BUY, SELL]]])('imports both from a file listed %s', async (_name, lines) => {
      expect(await importFile(HEADER, ...lines)).toBe(2);
      expect(await quantities()).toEqual([-10, 10]);
    });

    const inOrder = async () => (await trades()).map((trade) => [trade.quantity, trade.settlementUnitAmount]);
    const EARLIER_BUY = '2026-03-01,BUY,ACME,10,50,EUR';
    const LATER_BUY = '2026-03-10,BUY,ACME,10,200,EUR';

    it.each([
      ['oldest first', [EARLIER_BUY, SELL, LATER_BUY]],
      ['newest first', [LATER_BUY, SELL, EARLIER_BUY]],
    ])("keeps the day's order the file gives when it is listed %s, so the average cost is that of the shares held", async (_name, lines) => {
      portfolio.costBasisMethod = PortfolioCostBasisMethod.AVERAGE;
      await db.em().nativeUpdate(Portfolio, { portfolioKey: portfolio.portfolioKey }, { costBasisMethod: PortfolioCostBasisMethod.AVERAGE });
      await importFile(HEADER, ...lines);
      expect(await inOrder()).toEqual([[10, 50], [-10, 110], [10, 200]]);
      await expect(portfolioHoldingsService.getRealizedGains(appuser, portfolio.portfolioKey, tenant.tenantKey)).resolves.toMatchObject({ totalRealizedGains: 600 });
    });

    it('moves ahead only the buys a sale needs', async () => {
      await importFile(HEADER, EARLIER_BUY, SELL.replace(',10,', ',15,'), LATER_BUY, LATER_BUY.replace(',200,', ',300,'));
      expect(await inOrder()).toEqual([[10, 50], [10, 200], [-15, 110], [10, 300]]);
    });

    it('moves ahead the buys a sale needs in a file of one day, which shows no direction', async () => {
      await importFile(HEADER, SELL, LATER_BUY, LATER_BUY.replace(',200,', ',300,'));
      expect(await inOrder()).toEqual([[10, 200], [-10, 110], [10, 300]]);
    });

    it('moves no buy for a sale that is refused all the same', async () => {
      const { importSessionId } = await preview([HEADER, EARLIER_BUY, SELL.replace(',10,', ',40,'), SELL, LATER_BUY]);
      expect(await finalize(importSessionId)).toMatchObject({ failedRows: 1, importedRows: 3 });
      expect(await inOrder()).toEqual([[10, 50], [-10, 110], [10, 200]]);
    });

    it('reads the direction of each asset in a file grouped by asset', async () => {
      const beta = (row: string) => row.replace('ACME', 'BETA');
      await importFile(HEADER, EARLIER_BUY, SELL, LATER_BUY, beta(EARLIER_BUY), beta(SELL), beta(LATER_BUY));
      const stored = await DI.em.fork().find(FinancialTransaction, { portfolioKey: portfolio }, { orderBy: { transactionKey: 'asc' }, populate: ['financialAssetKey'] });
      for (const symbol of ['ACME', 'BETA']) expect(stored.filter((trade) => trade.financialAssetKey?.symbol === symbol).map((trade) => trade.quantity)).toEqual([10, -10, 10]);
    });

    it('reads an asset with a single day the way the rest of the file runs', async () => {
      await db.em().nativeUpdate(Portfolio, { portfolioKey: portfolio.portfolioKey }, { costBasisMethod: PortfolioCostBasisMethod.AVERAGE });
      const beta = (row: string) => row.replace('ACME', 'BETA');
      await importFile(HEADER, beta(EARLIER_BUY));
      await importFile(HEADER, '2026-03-12,BUY,ACME,1,100,EUR', '2026-03-01,BUY,ACME,1,100,EUR', beta(LATER_BUY), beta(SELL));
      await expect(portfolioHoldingsService.getRealizedGains(appuser, portfolio.portfolioKey, tenant.tenantKey)).resolves.toMatchObject({ totalRealizedGains: 600 });
    });

    it('still refuses to sell more than the day ends up holding', async () => {
      const { importSessionId } = await preview([HEADER, SELL.replace(',10,', ',11,'), BUY]);
      expect(await finalize(importSessionId)).toMatchObject({ failedRows: 1, importedRows: 1 });
      const [sale] = await rowsOf(importSessionId);
      expect(sale).toMatchObject({ failureReason: 'Sell quantity exceeds available holdings for this portfolio', status: PortfolioImportRowStatus.FAILED });
    });

    it.each([
      ['a full date-time', '2026-03-10T09:00:00Z', '2026-03-10T10:00:00Z'],
      ['a compact date and time', '20260310;090000', '20260310;100000'],
    ])('goes by the times when the date column has them: %s', async (_name, early, late) => {
      const at = (row: string, time: string) => row.replace('2026-03-10', time);
      const soldLater = await preview([HEADER, at(SELL, late), at(BUY, early)]);
      expect(await finalize(soldLater.importSessionId)).toMatchObject({ failedRows: 0, importedRows: 2 });
      const soldEarlier = await preview([HEADER, at(BUY.replace('ACME', 'BETA'), late), at(SELL.replace('ACME', 'BETA'), early)]);
      expect(await finalize(soldEarlier.importSessionId)).toMatchObject({ failedRows: 1, importedRows: 1 });
    });
  });
});
