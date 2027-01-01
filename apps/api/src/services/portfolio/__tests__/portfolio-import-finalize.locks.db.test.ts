import { RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { isLocked, TEST_SERVER_URL, untilSomeoneWaits, withoutWaiting } from '@app/__tests__/__helpers__/row-locks';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { FINANCIAL_TRANSACTION_TYPES } from '@app/constants/financial-transaction-types';
import { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialBroker } from '@entity/FinancialBroker';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';
import { parseCsvRows } from '@service/account/csv-upload-boundary.service';

import type { PortfolioColumnMapping } from '../portfolio-csv-column-mapping.schema';
import portfolioCsvColumnMappingService from '../portfolio-csv-column-mapping.service';
import PortfolioCsvParsePreviewService from '../portfolio-csv-parse-preview.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import service from '../portfolio-import-finalize.service';
import { EXISTING_TRADES_SKIP_REASON } from '../portfolio-import-positions';
import portfolioImportSessionService from '../portfolio-import-session.service';
import portfolioTransactionService from '../portfolio-transaction.service';

vi.mock('../stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));

// Two transactions side by side need a server: PGlite has one connection.
describe.runIf(TEST_SERVER_URL)('what an import being written keeps from others', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  let household: Household;
  /** Another household, with the same currency. */
  let neighbour: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    neighbour = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });

  async function seedImport(values: Partial<Pick<PortfolioImportSession, 'columnMappingJson' | 'summaryJson'>> & { status: PortfolioImportSessionStatus }) {
    const em = db.em();
    const session = em.create(PortfolioImportSession, {
      appuserKey: await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
      correlationId: 'import-1',
      financialBrokerKey: em.create(FinancialBroker, { displayName: 'Example Broker', name: 'EXAMPLE' }, { partial: true }),
      portfolioKey: await em.findOneOrFail(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }),
      s3Bucket: 'bucket',
      s3Key: 'key',
      tenantKey: await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }),
      ...values,
    }, { partial: true });
    em.create(PortfolioImportRow, {
      financialAssetKey: await em.findOneOrFail(FinancialAsset, { financialAssetKey: setup.asset.financialAssetKey }),
      internalTransactionId: 'row-1',
      normalizedJson: { date: '2026-11-19', quantity: 2, settlementCurrencyCode: 'USD', transactionType: 'BUY', unitPrice: 10 },
      portfolioImportSessionKey: session,
      rawJson: {},
      rowNumber: 1,
      status: PortfolioImportRowStatus.READY,
    }, { partial: true });
    await em.flush();
    return session.portfolioImportSessionKey;
  }

  /** What others do while the import's transaction is open, and whether the import itself is theirs to change. */
  async function meanwhile(importSessionId: number) {
    for (const who of [neighbour, household]) {
      await withoutWaiting(db.em(), (tx) => addTransaction(tx, who, { amount: -12, date: new Date('2026-12-01'), status: 'BOOKED' }));
    }
    return isLocked(db.em(), PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
  }

  it('lets every household add a transaction in the importer\'s currency while the trades are written', async () => {
    const importSessionId = await seedImport({ status: PortfolioImportSessionStatus.IMPORTING });
    const seen = vi.fn();

    await service.finalizeImportSession({ importSessionId }, {
      // A row that fails is only noted on the import, so what happened here is kept for after it.
      createPortfolioTransaction: async () => { seen(await meanwhile(importSessionId).catch((error: unknown) => error)); },
      triggerMaintenance: () => Promise.resolve(),
    });

    expect(seen.mock.calls).toEqual([[true]]);
  });

  it('lets them while a confirmed file layout is shared again', async () => {
    const importSessionId = await seedImport({
      columnMappingJson: { candidateParserSpecContentHash: 'hash', candidateParserSpecKey: 1, parserSpecPromotion: { attemptCount: 1, status: 'failed' } },
      status: PortfolioImportSessionStatus.SUCCEEDED,
      summaryJson: { failedRows: 0, importedRows: 1, invalidRows: 0, terminalKind: 'success' },
    });
    const seen = vi.fn();

    await service.retryParserSpecPromotion({ importSessionId }, {
      promoteParserSpec: async () => {
        seen(await meanwhile(importSessionId).catch((error: unknown) => error));
        return { status: 'ineligible' };
      },
    });

    expect(seen.mock.calls).toEqual([[true]]);
  });

  it('refuses to write into a portfolio outside the import household', async () => {
    const importSessionId = await seedImport({ status: PortfolioImportSessionStatus.IMPORTING });
    await db.em().nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { tenantKey: neighbour.tenant });

    await expect(service.finalizeImportSession({ importSessionId }, { triggerMaintenance: () => Promise.resolve() })).rejects.toThrow('Portfolio not found');

    expect(await db.em().count(FinancialTransaction, {}, { filters: false })).toBe(0);
  });

  it('makes deleting the portfolio wait', async () => {
    const importSessionId = await seedImport({ status: PortfolioImportSessionStatus.IMPORTING });
    const seen = vi.fn();

    await service.finalizeImportSession({ importSessionId }, {
      createPortfolioTransaction: async () => {
        seen(await withoutWaiting(db.em(), (tx) => tx.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { deletedAt: new Date() })).catch((error: unknown) => error));
      },
      triggerMaintenance: () => Promise.resolve(),
    });

    expect(seen.mock.calls).toEqual([[expect.objectContaining({ message: expect.stringContaining('lock timeout') })]]);
  });

  describe('next to another import of the portfolio', () => {
    const inRequest = <T>(work: () => Promise<T>) => RequestContext.create(db.orm.em, work);

    /** A confirmed import of a file with these trades, each `type quantity`, each with its number as order id when `numbered`. */
    const confirmed = (trades: string[], { numbered = false } = {}) => confirmedFile(
      ['Date,Type,Symbol,Quantity,Price,Currency,Order', ...trades.map((trade, index) => {
        const [type, quantity] = trade.split(' ');
        return `2026-11-${10 + index},${type},AAPL,${quantity},10,USD,${index + 1}`;
      })],
      { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Date', transactionType: 'Type', unitPrice: 'Price', ...(numbered ? { externalTransactionId: 'Order' } : {}) },
    );

    /** A confirmed import of a file that says this many AAPL shares are held. */
    const confirmedPosition = (quantity: number) => confirmedFile(
      ['Symbol,Quantity,Average cost,Currency,Acquired', `AAPL,${quantity},9,USD,2026-11-02`],
      { currency: 'Currency', quantity: 'Quantity', ticker: 'Symbol', transactionDate: 'Acquired', unitPrice: 'Average cost' },
      PortfolioImportSessionType.POSITIONS,
    );

    async function confirmedFile(lines: string[], columnMapping: PortfolioColumnMapping, importType = PortfolioImportSessionType.TRADES) {
      const csv = lines.join('\n');
      const reader = { getObjectSize: () => Promise.resolve(csv.length), getObjectText: () => Promise.resolve(csv) };
      const appuser = await db.em().findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
      const tenant = { tenantKey: household.tenant.tenantKey };
      return inRequest(async () => {
        const { portfolioImportSessionKey: importSessionId } = await portfolioImportSessionService.createSession({ appuser, correlationId: `import-${Math.random()}`, importType, portfolioId: setup.portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant });
        await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.PARSING });
        await inRequest(() => new PortfolioCsvParsePreviewService().parseImportSession({ importSessionId }, { ...reader, parseCsvRows }));
        await inRequest(() => portfolioCsvColumnMappingService.confirmColumnMapping({
          appuser,
          columnMapping,
          importSessionId,
          layout: { dataStartRowIndex: 1, headerRowIndex: 0 },
          tenant,
          transformations: {},
        }, { ...reader, resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search: () => Promise.resolve([{ Code: 'AAPL', Currency: 'USD', Exchange: 'US', Name: 'Apple' }]) }) }));
        await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
        return importSessionId;
      });
    }

    /** Writes `first`, and starts `second` when the first has written its trades and not committed them. */
    async function overlapping(first: number, second: number) {
      const rows = await db.em().count(PortfolioImportRow, { portfolioImportSessionKey: { portfolioImportSessionKey: first } });
      let written!: () => void;
      const allWritten = new Promise<void>((resolve) => { written = resolve; });
      let finish!: () => void;
      const mayFinish = new Promise<void>((resolve) => { finish = resolve; });
      let count = 0;
      const writingFirst = inRequest(() => service.finalizeImportSession({ importSessionId: first }, {
        createPortfolioTransaction: async (...trade) => {
          await portfolioTransactionService.createPortfolioTransaction(...trade);
          count += 1;
          if (count < rows) return;
          written();
          await mayFinish;
        },
        triggerMaintenance: () => Promise.resolve(),
      }));
      await allWritten;
      const writingSecond = inRequest(() => service.finalizeImportSession({ importSessionId: second }, { triggerMaintenance: () => Promise.resolve() }));
      await Promise.race([untilSomeoneWaits(db.em()), writingSecond]);
      finish();
      return [await writingFirst, await writingSecond] as const;
    }

    const stored = () => db.em().count(FinancialTransaction, {}, { filters: false });

    it('stores the same trades once when only the second file numbers them', async () => {
      const plain = await confirmed(['BUY 1', 'BUY 2']);
      const numbered = await confirmed(['BUY 1', 'BUY 2'], { numbered: true });

      const [first, second] = await overlapping(plain, numbered);

      expect(first).toMatchObject({ failedRows: 0, importedRows: 2 });
      expect(second).toMatchObject({ duplicateRows: 2, failedRows: 0, importedRows: 0 });
      expect(await stored()).toBe(2);
    });

    it('sells shares the other import is still buying', async () => {
      const buys = await confirmed(['BUY 5']);
      const sells = await confirmed(['BUY 1', 'SELL 6']);

      const [first, second] = await overlapping(buys, sells);

      expect(first).toMatchObject({ failedRows: 0, importedRows: 1 });
      expect(second).toMatchObject({ failedRows: 0, importedRows: 2 });
      expect(await stored()).toBe(3);
    });

    it('holds a position back when the other import is still writing its trades', async () => {
      const trades = await confirmed(['BUY 5']);
      const position = await confirmedPosition(5);

      const [first, second] = await overlapping(trades, position);

      expect(first).toMatchObject({ failedRows: 0, importedRows: 1 });
      expect(second).toMatchObject({ failedRows: 0, importedRows: 0, skippedRows: 1, status: PortfolioImportSessionStatus.PARTIAL });
      expect(await stored()).toBe(1);
      expect(await db.em().findOneOrFail(PortfolioImportRow, { portfolioImportSessionKey: { portfolioImportSessionKey: position } })).toMatchObject({ failureReason: null, skipReason: EXISTING_TRADES_SKIP_REASON, status: PortfolioImportRowStatus.SKIPPED });
    });

    it('writes a position that comes before the other import\'s trades, and the trades after it', async () => {
      const position = await confirmedPosition(5);
      const trades = await confirmed(['BUY 1', 'SELL 6']);

      const [first, second] = await overlapping(position, trades);

      expect(first).toMatchObject({ failedRows: 0, importedRows: 1, status: PortfolioImportSessionStatus.SUCCEEDED });
      // A file of trades adds to what is held, as it does when the position was there from the start.
      expect(second).toMatchObject({ failedRows: 0, importedRows: 2, status: PortfolioImportSessionStatus.SUCCEEDED });
      expect(await stored()).toBe(3);
    });

    describe('and a trade saved by hand', () => {
      const byHand = (type: 'BUY' | 'SELL', quantity: number, beforeItCommits?: () => Promise<void>) => inRequest(async () => portfolioTransactionService.createPortfolioTransaction(
        await db.em().findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
        {
          assetSymbol: 'AAPL',
          financialAsset: await db.em().findOneOrFail(FinancialAsset, { financialAssetKey: setup.asset.financialAssetKey }),
          financialTransactionTypeId: FINANCIAL_TRANSACTION_TYPES[type],
          portfolioId: setup.portfolio.portfolioKey,
          quantity,
          settlementCurrencyId: setup.usd.currencyKey,
          skipMaintenance: true,
          tenantId: household.tenant.tenantKey,
          transactionDate: new Date('2026-11-20'),
          unitPrice: 10,
        },
        undefined,
        { enqueue: { send: () => Promise.resolve(null), sendAfter: () => Promise.resolve(null) }, saveAnswer: beforeItCommits },
      ));
      const write = (importSessionId: number, deps: Parameters<typeof service.finalizeImportSession>[1] = {}) => inRequest(() => service.finalizeImportSession({ importSessionId }, { triggerMaintenance: () => Promise.resolve(), ...deps }));

      /** Stops what runs `reached` there, until `letGo`. The others start outside of it: inside, `DI.em` joins its transaction. */
      function stop() {
        const hold = Promise.withResolvers<void>();
        const reach = Promise.withResolvers<void>();
        return { isReached: reach.promise, letGo: hold.resolve, reached: () => { reach.resolve(); return hold.promise; } };
      }

      it('holds a position back for a trade that is being saved', async () => {
        const position = await confirmedPosition(5);
        const written = stop();
        const saving = byHand('BUY', 5, written.reached);
        await written.isReached;

        const writing = write(position);
        await Promise.race([untilSomeoneWaits(db.em()), writing]);
        written.letGo();

        await saving;
        expect(await writing).toMatchObject({ importedRows: 0, skippedRows: 1, status: PortfolioImportSessionStatus.PARTIAL });
        expect(await stored()).toBe(1);
      });

      it('doesn\'t make a trade wait for an import that is being written', async () => {
        const position = await confirmedPosition(5);
        const checked = stop();
        const writing = write(position, {
          createPortfolioTransaction: async (...trade) => {
            await portfolioTransactionService.createPortfolioTransaction(...trade);
            await checked.reached();
          },
        });
        await checked.isReached;

        // It comes after the import, like one that is added the next day: both are kept.
        await byHand('BUY', 1);
        expect(await stored()).toBe(1);
        checked.letGo();

        expect(await writing).toMatchObject({ failedRows: 0, importedRows: 1, status: PortfolioImportSessionStatus.SUCCEEDED });
        expect(await stored()).toBe(2);
      });

      it.each(['the import of trades', 'the sale'])('lets a sale, a trades import and a positions import all through, %s first', async (first) => {
        const trades = await confirmed(['BUY 5', 'SELL 2'], { numbered: true });
        const position = await confirmedPosition(5);
        await byHand('BUY', 10);
        // Both hold the portfolio's trades when they stop, the import having its first row written.
        const stopped = stop();
        const writeTrades = (reached?: () => Promise<void>) => write(trades, {
          createPortfolioTransaction: async (...trade) => {
            await portfolioTransactionService.createPortfolioTransaction(...trade);
            await reached?.();
          },
        });
        const importFirst = first === 'the import of trades';
        const running = importFirst ? [writeTrades(stopped.reached)] : [byHand('SELL', 3, stopped.reached)];
        await stopped.isReached;
        const waiting = [importFirst ? byHand('SELL', 3) : writeTrades(), write(position)];
        await untilSomeoneWaits(db.em(), 2);
        stopped.letGo();

        const [one, two, positions] = await Promise.all([...running, ...waiting]);

        expect(importFirst ? one : two).toMatchObject({ failedRows: 0, importedRows: 2 });
        expect(positions).toMatchObject({ failedRows: 0, importedRows: 0, skippedRows: 1 });
        expect(await stored()).toBe(4);
      });
    });
  });
});
