import { LockMode, RequestContext } from '@mikro-orm/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
const eodhd = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@service/market-data/eodhd.service', () => ({
  default: eodhd,
  handleEodhdError: (error: unknown) => {
    throw error;
  },
}));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialBroker } from '@entity/FinancialBroker';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportAssetGroup, PortfolioImportAssetGroupStatus } from '@entity/PortfolioImportAssetGroup';
import { PortfolioImportAssetMapping } from '@entity/PortfolioImportAssetMapping';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';
import { clearMarketDataMemos } from '@service/market-data/market-data-memo';
import { ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';

import service, { type PortfolioImportAssetMappingDecision } from '../portfolio-import-asset-mapping.service';
import portfolioImportSessionTransitions from '../portfolio-import-session-transitions';
import portfolioImportSessionService from '../portfolio-import-session.service';

const LISTING = { Code: 'NEWCO', Country: 'USA', Currency: 'USD', Exchange: 'US', ISIN: 'US0000000022', Name: 'Newco Inc', Type: 'Common Stock' };

/** A provider that answers only when the test says so, and tells when it was asked. */
function slowProvider() {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  const asked = new Promise<void>((resolve) => {
    eodhd.search.mockImplementation(async () => {
      resolve();
      await answered;
      return [LISTING];
    });
  });
  return { answer, asked };
}

describe.each([{ postgresUrl: undefined, server: 'PGlite' }, { postgresUrl: process.env['TEST_POSTGRES_URL'], server: 'PostgreSQL' }].filter(({ postgresUrl, server }) => server === 'PGlite' || postgresUrl))('saving the matched assets of an import on $server', ({ postgresUrl, server }) => {
  const db = useTestDatabase({ postgresUrl });
  useRequestContextEm(db);
  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd');
    eodhd.search.mockReset();
    clearMarketDataMemos();
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function seedImport(isin?: string) {
    const em = db.em();
    const broker = em.create(FinancialBroker, { displayName: 'Example Broker', name: 'EXAMPLE' }, { partial: true });
    const session = em.create(PortfolioImportSession, {
      appuserKey: await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
      correlationId: 'import-1',
      financialBrokerKey: broker,
      portfolioKey: await em.findOneOrFail(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }),
      s3Bucket: 'bucket',
      s3Key: 'key',
      status: PortfolioImportSessionStatus.READY_TO_IMPORT,
      tenantKey: await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }),
    }, { partial: true });
    const group = em.create(PortfolioImportAssetGroup, { brokerTicker: 'NEWCO', currency: 'USD', identityHash: 'hash', isin, portfolioImportSessionKey: session, status: PortfolioImportAssetGroupStatus.UNMATCHED }, { partial: true });
    em.create(PortfolioImportRow, { assetGroupKey: group, portfolioImportSessionKey: session, rawJson: {}, rowNumber: 1, status: PortfolioImportRowStatus.READY }, { partial: true });
    await em.flush();
    return { groupId: group.portfolioImportAssetGroupKey, importSessionId: session.portfolioImportSessionKey };
  }

  const as = (who: Household, importSessionId: number) => ({ appuser: who.appuser, importSessionId, tenant: { tenantKey: who.tenant.tenantKey } });
  /** Each call is a request of its own, with its own EntityManager. */
  const save = (importSessionId: number, decision: PortfolioImportAssetMappingDecision, who = household) =>
    RequestContext.create(db.orm.em, () => service.confirmAssetMappings({ ...as(who, importSessionId), decisions: [decision] }));
  const statusOf = async (importSessionId: number) => (await db.em().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId })).status;
  const remembered = () => db.em().find(PortfolioImportAssetMapping, {}, { populate: ['financialAssetKey'] });
  const addOwnTransaction = async () => {
    const em = db.em();
    // Without the limit a held lock would only show as a test that times out.
    await em.transactional(async (tx) => {
      await tx.getConnection().execute("set local lock_timeout = '2s'", [], 'run', tx.getTransactionContext());
      await addTransaction(tx, household, { amount: -12, date: new Date('2026-12-01'), status: 'BOOKED' });
    });
  };

  // PGlite is one connection: only a server shows two sessions side by side.
  describe.runIf(server === 'PostgreSQL')('next to other requests', () => {
    it('lets a transaction be added in the household while it waits for the price provider', async () => {
      const { groupId, importSessionId } = await seedImport();
      const provider = slowProvider();
      const saving = save(importSessionId, { action: 'use_external_symbol', groupId, symbol: 'NEWCO' });
      await provider.asked;

      try {
        await addOwnTransaction();
        const idle = await db.em().getConnection().execute("select count(*)::int as open from pg_stat_activity where datname = current_database() and state = 'idle in transaction'");
        expect(idle).toEqual([{ open: 0 }]);
      } finally {
        provider.answer();
      }
      await expect(saving).resolves.toMatchObject({ status: PortfolioImportSessionStatus.READY_TO_IMPORT });
    });

    it('locks the import, and neither its household nor its portfolio', async () => {
      const { importSessionId } = await seedImport();
      await db.em().transactional(async (em) => {
        await portfolioImportSessionService.getOwnedSession(as(household, importSessionId), { em, lockMode: LockMode.PESSIMISTIC_WRITE });

        await addOwnTransaction();
        await db.em().transactional((other) => other.findOneOrFail(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { lockMode: LockMode.PESSIMISTIC_WRITE_OR_FAIL }));
        await expect(db.em().transactional((other) => other.findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { lockMode: LockMode.PESSIMISTIC_WRITE_OR_FAIL }))).rejects.toThrow();
      });
    });

    it('leaves the status alone when it finishes after the confirm', async () => {
      const { groupId, importSessionId } = await seedImport();
      const provider = slowProvider();
      const saving = save(importSessionId, { action: 'use_external_symbol', groupId, symbol: 'NEWCO' });
      await provider.asked;

      await RequestContext.create(db.orm.em, () => portfolioImportSessionTransitions.requestConfirm(as(household, importSessionId), { enqueue: { send: async () => 'job-1', sendAfter: async () => 'job-1' } }));
      provider.answer();

      await expect(saving).rejects.toBeInstanceOf(ConflictError);
      expect(await statusOf(importSessionId)).toBe(PortfolioImportSessionStatus.IMPORTING);
      expect(await remembered()).toEqual([]);
    });
  });

  describe.runIf(server === 'PGlite')('a confirmed ticker', () => {
    const known = async (isin?: string) => {
      const em = db.em();
      const asset = await em.findOneOrFail(FinancialAsset, { financialAssetKey: setup.asset.financialAssetKey });
      asset.isin = isin;
      await em.flush();
      return asset;
    };

    it('is saved as the asset that was shown, without asking a provider, and remembered', async () => {
      const asset = await known('US0000000011');
      const { groupId, importSessionId } = await seedImport('US0000000011');

      await save(importSessionId, { action: 'use_external_symbol', confirmedAssetId: asset.financialAssetKey, groupId, symbol: asset.symbol.toLowerCase() });

      const row = await db.em().findOneOrFail(PortfolioImportRow, { rowNumber: 1 });
      expect(row.financialAssetKey?.financialAssetKey).toBe(asset.financialAssetKey);
      expect((await remembered()).map((mapping) => mapping.financialAssetKey.symbol)).toEqual([asset.symbol]);
      expect(eodhd.search).not.toHaveBeenCalled();
    });

    it('is refused when the file has another ISIN', async () => {
      const asset = await known('US0000000011');
      const { groupId, importSessionId } = await seedImport('NL0000235190');

      await expect(save(importSessionId, { action: 'use_external_symbol', confirmedAssetId: asset.financialAssetKey, groupId, symbol: asset.symbol }))
        .rejects.toMatchObject({ code: ERROR_CODE.IMPORT_ASSET_ISIN_MISMATCH });
      expect(await remembered()).toEqual([]);
    });

    it.each([['the file', 'US0000000011', undefined], ['the asset', undefined, 'US0000000011']])('is taken when %s has no ISIN', async (_, assetIsin, fileIsin) => {
      const asset = await known(assetIsin);
      const { groupId, importSessionId } = await seedImport(fileIsin);

      await expect(save(importSessionId, { action: 'use_external_symbol', confirmedAssetId: asset.financialAssetKey, groupId, symbol: asset.symbol })).resolves.toMatchObject({ status: PortfolioImportSessionStatus.READY_TO_IMPORT });
    });

    it('is refused for an asset with another ticker', async () => {
      const { groupId, importSessionId } = await seedImport();
      await expect(save(importSessionId, { action: 'use_external_symbol', confirmedAssetId: setup.asset.financialAssetKey, groupId, symbol: 'OTHER' })).rejects.toThrow('The confirmed asset has another symbol');
    });

    it('is used for this import but not remembered when nobody confirmed it and nothing can be searched', async () => {
      vi.stubEnv('MARKET_DATA_PROVIDERS', 'stooq');
      const { groupId, importSessionId } = await seedImport();

      await save(importSessionId, { action: 'use_external_symbol', groupId, symbol: setup.asset.symbol });

      expect((await db.em().findOneOrFail(PortfolioImportRow, { rowNumber: 1 })).financialAssetKey?.financialAssetKey).toBe(setup.asset.financialAssetKey);
      expect(await remembered()).toEqual([]);
    });

    it('is refused when nobody confirmed it, nothing can be searched and the file has another ISIN', async () => {
      vi.stubEnv('MARKET_DATA_PROVIDERS', 'stooq');
      const asset = await known('US0000000011');
      const { groupId, importSessionId } = await seedImport('NL0000235190');

      await expect(save(importSessionId, { action: 'use_external_symbol', groupId, symbol: asset.symbol }))
        .rejects.toMatchObject({ code: ERROR_CODE.IMPORT_ASSET_ISIN_MISMATCH });
      expect((await db.em().findOneOrFail(PortfolioImportRow, { rowNumber: 1 })).financialAssetKey).toBeFalsy();
    });

    it('can\'t be saved in another household\'s import', async () => {
      const { groupId, importSessionId } = await seedImport();
      const stranger = await seedHousehold(db.em());
      await expect(save(importSessionId, { action: 'use_external_symbol', confirmedAssetId: setup.asset.financialAssetKey, groupId, symbol: setup.asset.symbol }, stranger)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
