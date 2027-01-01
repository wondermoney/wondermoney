import { LockMode, RequestContext } from '@mikro-orm/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { TEST_SERVER_URL, untilSomeoneWaits } from '@app/__tests__/__helpers__/row-locks';
import { useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { FinancialAsset } from '@entity/FinancialAsset';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportRow, PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSession, PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';
import { ConflictError } from '@utils/errors';

import { EXISTING_TRADES_SKIP_REASON, updatePositionRowInclusion } from '../portfolio-import-positions';
import portfolioImportSessionService from '../portfolio-import-session.service';

// Two transactions side by side need a server: PGlite has one connection.
describe.runIf(TEST_SERVER_URL)('including position rows while the import is confirmed', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  let household: Household;
  let setup: PortfolioSetup;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
  });

  async function seedPositions() {
    const em = db.em();
    const session = em.create(PortfolioImportSession, {
      appuserKey: await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
      correlationId: 'import-1',
      importType: PortfolioImportSessionType.POSITIONS,
      portfolioKey: await em.findOneOrFail(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }),
      s3Bucket: 'bucket',
      s3Key: 'key',
      status: PortfolioImportSessionStatus.READY_TO_IMPORT,
      tenantKey: await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }),
    }, { partial: true });
    const asset = await em.findOneOrFail(FinancialAsset, { financialAssetKey: setup.asset.financialAssetKey });
    em.create(PortfolioImportRow, { financialAssetKey: asset, portfolioImportSessionKey: session, rawJson: {}, rowNumber: 1, status: PortfolioImportRowStatus.READY }, { partial: true });
    const heldBack = em.create(PortfolioImportRow, { financialAssetKey: asset, normalizedJson: { existingTrades: true }, portfolioImportSessionKey: session, rawJson: {}, rowNumber: 2, skipReason: EXISTING_TRADES_SKIP_REASON, status: PortfolioImportRowStatus.SKIPPED }, { partial: true });
    await em.flush();
    return { importSessionId: session.portfolioImportSessionKey, rowId: heldBack.portfolioImportRowKey };
  }

  it('cannot make a position confirmable while its asset is still being looked up', async () => {
    const { importSessionId, rowId } = await seedPositions();
    const em = db.em();
    await em.nativeDelete(PortfolioImportRow, { portfolioImportRowKey: rowId });
    await em.nativeUpdate(PortfolioImportSession, { portfolioImportSessionKey: importSessionId }, { status: PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW });
    const owned = { appuser: household.appuser, importSessionId, tenant: { tenantKey: household.tenant.tenantKey } };

    const including = RequestContext.create(db.orm.em, () => updatePositionRowInclusion({ ...owned, allExistingTrades: true }));
    await expect(including).rejects.toThrow(ConflictError);
    expect((await db.em().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId })).status).toBe(PortfolioImportSessionStatus.NEEDS_ASSET_REVIEW);
  });

  it('is refused once the import is confirmed, and leaves the confirm\'s mark alone', async () => {
    const { importSessionId, rowId } = await seedPositions();
    const owned = { appuser: household.appuser, importSessionId, tenant: { tenantKey: household.tenant.tenantKey } };

    // The confirm, held open until the other request is stopped by it. Not `transactional`, which
    // `DI.em` in the other request would join.
    const em = db.em();
    await em.begin();
    const confirmed = await portfolioImportSessionService.getOwnedSession(owned, { em, lockMode: LockMode.PESSIMISTIC_WRITE });
    confirmed.status = PortfolioImportSessionStatus.IMPORTING;
    confirmed.summaryJson = { ...confirmed.summaryJson, confirmCorrelationId: 'confirm-1' };
    await em.flush();
    const including = RequestContext.create(db.orm.em, () => updatePositionRowInclusion({ ...owned, rows: [{ include: true, rowId }] })).catch((error: unknown) => error);
    await untilSomeoneWaits(db.em());
    await em.commit();

    expect(await including).toBeInstanceOf(ConflictError);
    const session = await db.em().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId });
    expect(session).toMatchObject({ status: PortfolioImportSessionStatus.IMPORTING, summaryJson: { confirmCorrelationId: 'confirm-1' } });
    expect((await db.em().findOneOrFail(PortfolioImportRow, { portfolioImportRowKey: rowId })).status).toBe(PortfolioImportRowStatus.SKIPPED);
  });
});
