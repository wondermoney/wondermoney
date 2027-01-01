import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { isLocked, TEST_SERVER_URL, withoutWaiting } from '@app/__tests__/__helpers__/row-locks';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { Portfolio } from '@entity/Portfolio';
import { PortfolioImportSession, PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { Tenant } from '@entity/Tenant';
import portfolioImportSessionRoutes from '@route/portfolio-import-session';
import s3Service from '@service/storage/s3';

// Two transactions side by side need a server: PGlite has one connection.
describe.runIf(TEST_SERVER_URL)('an import session locked by a request', () => {
  const db = useTestDatabase({ postgresUrl: TEST_SERVER_URL });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/portfolio-import-sessions', portfolioImportSessionRoutes, { enqueue: { send: () => Promise.resolve('job-1'), sendAfter: vi.fn() } });
  let household: Household;
  let setup: PortfolioSetup;
  let importSessionId: number;

  beforeEach(async () => {
    household = await seedHousehold(db.em());
    setup = await seedPortfolio(db.em(), household);
    const em = db.em();
    const session = em.create(PortfolioImportSession, {
      appuserKey: await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey }),
      correlationId: 'import-1',
      portfolioKey: await em.findOneOrFail(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }),
      s3Bucket: 'bucket',
      s3Key: 'key',
      status: PortfolioImportSessionStatus.UPLOADED,
      tenantKey: await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }),
    }, { partial: true });
    await em.flush();
    importSessionId = session.portfolioImportSessionKey;
  });

  const parse = async (user: Appuser) => (await http.as(user).post(`/v1/portfolio-import-sessions/${importSessionId}/parse`)).status;
  const statusNow = async () => (await db.em().findOneOrFail(PortfolioImportSession, { portfolioImportSessionKey: importSessionId })).status;

  it('leaves the portfolio free while the storage is asked for the file', async () => {
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<number>();
    const storage = vi.spyOn(s3Service, 'getObjectSize').mockImplementation(() => {
      asked.resolve();
      return answer.promise;
    });
    const parsing = parse(household.appuser);
    try {
      await asked.promise;
      expect(await isLocked(db.em(), PortfolioImportSession, { portfolioImportSessionKey: importSessionId })).toBe(true);
      await withoutWaiting(db.em(), (tx) => tx.nativeUpdate(Portfolio, { portfolioKey: setup.portfolio.portfolioKey }, { name: 'Renamed' }));
    } finally {
      answer.resolve(100);
      await parsing;
      storage.mockRestore();
    }

    expect(await parsing).toBeLessThan(300);
    expect(await statusNow()).toBe(PortfolioImportSessionStatus.PARSING);
  });

  it('is found by the person who started it only, in their household', async () => {
    const storage = vi.spyOn(s3Service, 'getObjectSize').mockResolvedValue(100);
    const partner = await addPartner(db.em(), household);
    const outsider = await seedHousehold(db.em());

    expect(await parse(partner)).toBe(404);
    expect(await parse(outsider.appuser)).toBe(404);
    expect(storage).not.toHaveBeenCalled();
    expect(await statusNow()).toBe(PortfolioImportSessionStatus.UPLOADED);
    storage.mockRestore();
  });
});
