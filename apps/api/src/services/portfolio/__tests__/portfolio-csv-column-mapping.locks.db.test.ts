import { LockMode, RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ askModel: vi.fn() }));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../portfolio-csv-column-mapping-openai', async (importOriginal) => ({ ...(await importOriginal<object>()), requestPortfolioColumnMappingSuggestion: mocked.askModel }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { TEST_SERVER_URL, untilSomeoneWaits } from '@app/__tests__/__helpers__/row-locks';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { PortfolioImportRow } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { ConflictError } from '@utils/errors';

import service from '../portfolio-csv-column-mapping.service';
import portfolioImportAssetMappingReuseService from '../portfolio-import-asset-mapping-reuse.service';
import portfolioImportAssetResolutionService from '../portfolio-import-asset-resolution.service';
import transitions from '../portfolio-import-session-transitions';
import portfolioImportSessionService from '../portfolio-import-session.service';

const MAPPING = { currency: 'Money', quantity: 'Amount', ticker: 'Thing', transactionDate: 'Day', transactionType: 'What', unitPrice: 'Each' };
const CSV = ['Day,What,Thing,Amount,Each,Money', '2026-11-10,BUY,AAPL,2,10,USD', '2026-11-11,BUY,AAPL,3,11,USD'].join('\n');

// Two transactions side by side need a server: PGlite has one connection.
describe.runIf(TEST_SERVER_URL)('an answer for the columns of an import that has moved on', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  let household: Household;
  let setup: PortfolioSetup;
  let appuser: Appuser;
  let importSessionId: number;
  let owned: { appuser: Appuser; importSessionId: number; tenant: { tenantKey: number } };

  const inRequest = <T>(work: () => Promise<T>) => RequestContext.create(db.orm.em, work);
  const reader = { getObjectSize: () => Promise.resolve(CSV.length), getObjectText: () => Promise.resolve(CSV) };
  const search = () => Promise.resolve([{ Code: 'AAPL', Currency: 'USD', Exchange: 'US', Name: 'Apple' }]);

  beforeEach(async () => {
    mocked.askModel.mockReset();
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    appuser = await db.em().findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
    const tenant = { tenantKey: household.tenant.tenantKey };
    ({ portfolioImportSessionKey: importSessionId } = await inRequest(() => portfolioImportSessionService.createSession({ appuser, correlationId: 'import-1', portfolioId: setup.portfolio.portfolioKey, s3Bucket: 'bucket', s3Key: 'key', tenant })));
    await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING });
    owned = { appuser, importSessionId, tenant };
  });

  const confirm = (deps: Parameters<typeof service.confirmColumnMapping>[1] = {}) => inRequest(() => service.confirmColumnMapping(
    { ...owned, columnMapping: MAPPING, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {} },
    { ...reader, resolveImportSessionAssets: (input) => portfolioImportAssetResolutionService.resolveImportSessionAssets(input, { search }), ...deps },
  ));
  const suggest = () => inRequest(() => service.suggestColumnMapping(owned, reader));

  const stored = async () => {
    const em = db.em();
    const { columnMappingJson, status, summaryJson } = await em.findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
    const rows = await em.find(PortfolioImportRow, { deletedAt: null, portfolioImportSessionKey: { portfolioImportSessionKey: importSessionId } }, { orderBy: { rowNumber: 'asc' } });
    return { columnMappingJson, rows: rows.map((row) => [row.rowNumber, row.status]), status, summaryJson };
  };

  /** Runs `work` up to where it waits for the import, which another request meanwhile starts to write. */
  async function whileItIsConfirmed(work: () => Promise<unknown>) {
    // Not `transactional`, which `DI.em` in the other request would join.
    const em = db.em();
    await em.begin();
    const session = await portfolioImportSessionService.getOwnedSession(owned, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    session.status = PortfolioImportSessionStatus.IMPORTING;
    session.summaryJson = { confirmCorrelationId: 'confirm-1' };
    await em.flush();
    const outcome = work().catch((error: unknown) => error);
    await untilSomeoneWaits(db.em());
    await em.commit();
    return outcome;
  }

  it('the model\'s is dropped, when the person answered first', async () => {
    let before: unknown;
    mocked.askModel.mockImplementation(async () => {
      await confirm();
      before = await stored();
      return { suggestion: { columnMapping: { ticker: 'What' }, confidence: 0.9, derivedValues: {}, fixedValues: {}, layout: { dataStartRowIndex: 1, headerRowIndex: 0 }, transformations: {}, warnings: [] } };
    });

    await expect(suggest()).rejects.toThrow(ConflictError);

    expect(mocked.askModel).toHaveBeenCalledOnce();
    expect(before).toMatchObject({ columnMappingJson: { source: 'user' }, rows: [[1, 'ready'], [2, 'ready']], status: PortfolioImportSessionStatus.READY_TO_IMPORT });
    expect(await stored()).toEqual(before);
  });

  it('so is that the model failed', async () => {
    mocked.askModel.mockImplementation(async () => {
      await confirm();
      throw new Error('model unavailable');
    });

    await expect(suggest()).rejects.toThrow(ConflictError);

    const { columnMappingJson, summaryJson } = await stored();
    expect(columnMappingJson).toMatchObject({ source: 'user' });
    expect(summaryJson).not.toHaveProperty('columnMappingWarning');
  });

  it('the person\'s second is refused, and the rows stay once', async () => {
    let answeredFirst: unknown;
    const second = confirm({ getObjectText: async () => { answeredFirst = await confirm(); return CSV; } });

    await expect(second).rejects.toThrow(ConflictError);

    expect(answeredFirst).toMatchObject({ readyRows: 2 });
    expect(await stored()).toMatchObject({ rows: [[1, 'ready'], [2, 'ready']], status: PortfolioImportSessionStatus.READY_TO_IMPORT });
  });

  it('leaves the import alone if it no longer belongs to the same household', async () => {
    const other = await seedHousehold(db.em());
    const before = await stored();
    const answer = confirm({ getObjectText: async () => {
      await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { tenantKey: other.tenant });
      return CSV;
    } });

    await expect(answer).rejects.toThrow(ConflictError);
    expect(await stored()).toEqual(before);
  });

  it('a suggestion and an answer that wait for a confirm both leave it alone', async () => {
    mocked.askModel.mockRejectedValue(new Error('model unavailable'));
    for (const work of [confirm, suggest]) {
      await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.NEEDS_COLUMN_MAPPING });
      expect(await whileItIsConfirmed(work)).toBeInstanceOf(ConflictError);
      expect(await stored()).toMatchObject({ rows: [], status: PortfolioImportSessionStatus.IMPORTING, summaryJson: { confirmCorrelationId: 'confirm-1' } });
    }
  });

  it.each([false, true])('refuses to queue the import while its assets are being matched (invalid row: %s)', async (invalid) => {
    const enqueue = { send: vi.fn().mockResolvedValue('job-1'), sendAfter: vi.fn() };
    const request = () => inRequest(() => transitions.requestConfirm(owned, { enqueue }));
    const reached = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const lookup = vi.spyOn(portfolioImportAssetMappingReuseService, 'findReusableAsset').mockImplementationOnce(async () => {
      reached.resolve();
      await resume.promise;
      return undefined;
    });
    const answer = confirm({ getObjectText: () => Promise.resolve(invalid ? CSV + '\n2026-11-12,BUY,AAPL,broken,10,USD' : CSV) });
    try {
      await Promise.race([reached.promise, answer]);
      await expect(request()).rejects.toThrow(ConflictError);
      expect(enqueue.send).not.toHaveBeenCalled();
      expect(await stored()).toMatchObject({ status: PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW, summaryJson: { canConfirm: false } });
    } finally {
      resume.resolve();
      lookup.mockRestore();
      await answer.catch(() => undefined);
    }
    await expect(answer).resolves.toMatchObject({ canConfirm: true, readyRows: 2, status: invalid ? PortfolioImportSessionStatus.PARTIAL : PortfolioImportSessionStatus.READY_TO_IMPORT });
    await expect(request()).resolves.toMatchObject({ status: 'importing' });
    expect(enqueue.send).toHaveBeenCalledOnce();
  });

  it('the assets found for it leave an import that was confirmed meanwhile alone', async () => {
    const looking = vi.spyOn(portfolioImportAssetMappingReuseService, 'findReusableAsset').mockImplementationOnce(async () => {
      await db.em().nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.IMPORTING });
      return undefined;
    });

    await expect(confirm()).rejects.toThrow(ConflictError);

    expect(looking).toHaveBeenCalledOnce();
    expect(await stored()).toMatchObject({ rows: [[1, 'ready'], [2, 'ready']], status: PortfolioImportSessionStatus.IMPORTING });
  });
});
