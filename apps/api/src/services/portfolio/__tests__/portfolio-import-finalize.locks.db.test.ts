import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { isLocked, TEST_SERVER_URL, withoutWaiting } from '@app/__tests__/__helpers__/row-locks';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { FinancialBroker } from '@entity/FinancialBroker';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';

import service from '../portfolio-import-finalize.service';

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
});
