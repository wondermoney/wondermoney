import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import portfolioRoutes from '@route/portfolio';

describe('GET /v1/portfolio/:portfolioId/dashboard', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/portfolio', portfolioRoutes);
  let setup: PortfolioSetup;

  beforeEach(async () => {
    const em = db.em();
    setup = await seedPortfolio(em, await seedHousehold(em));
  });

  it('returns 404 when a dashboard link points to a deleted portfolio', async () => {
    const path = `/v1/portfolio/${setup.portfolio.portfolioKey}`;
    const client = http.as(setup.appuser);
    await client.delete(path).expect(204);

    const response = await client.get(`${path}/dashboard`);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'not_found' });
  });

  it('returns 404 for a portfolio in another household', async () => {
    const otherHousehold = await seedHousehold(db.em());

    const response = await http.as(otherHousehold.appuser).get(`/v1/portfolio/${setup.portfolio.portfolioKey}/dashboard`);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'not_found' });
  });
});
