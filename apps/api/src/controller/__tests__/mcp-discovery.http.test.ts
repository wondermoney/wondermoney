import { describe, expect, it, vi } from 'vitest';

const grants = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => ({
  ...(await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession(),
  listMcpOAuthGrants: grants,
}));

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { ApiToken } from '@entity/ApiToken';
import { FinancialTransaction } from '@entity/FinancialTransaction';
import userRoutes from '@route/user';

describe('AI connection discovery', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);
  const path = '/v1/user/me/mcp-discovery';

  it('requires the member’s own booked data and remembers dismissal through other preference changes', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const member = await addPartner(em, home);
    const api = http.as(home.appuser);
    await addTransaction(em, home, { amount: 1, date: new Date(), status: 'PENDING' });
    await api.get(path).expect(200, { eligible: false });
    await addTransaction(em, home, { amount: 1, date: new Date(), status: 'BOOKED' });
    await http.as(member).get(path).expect(200, { eligible: false });
    await api.get(path).expect(200, { eligible: true });
    await api.patch('/v1/user/me/preferences').send({ aiHidden: true }).expect(200);
    await api.get(path).expect(200, { eligible: false });
    await api.patch('/v1/user/me/preferences').send({ aiHidden: false, mcpDiscoveryDismissed: true }).expect(200);
    await api.patch('/v1/user/me/preferences').send({ previewFeatures: true }).expect(200);
    await api.get(path).expect(200, { eligible: false });
    await api.patch('/v1/user/me/preferences').send({ mcpDiscoveryDismissed: false }).expect(400);
    expect((await http.as(member).get('/v1/user/me/preferences')).body).not.toHaveProperty('mcpDiscoveryDismissed');
  });

  it('counts portfolio activity and suppresses the offer for OAuth grants and live MCP tokens', async () => {
    const em = db.em();
    const home = await seedHousehold(em);
    const { portfolio } = await seedPortfolio(em, home);
    em.create(FinancialTransaction, {
      internalTransactionId: 'purchase', portfolioKey: portfolio, quantity: 1, settlementAmount: 1,
      settlementCurrencyKey: home.currency, settlementUnitAmount: 1, tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
    const api = http.as(home.appuser);
    await api.get(path).expect(200, { eligible: true });
    grants.mockResolvedValueOnce([{ clientId: 'client' }]);
    await api.get(path).expect(200, { eligible: false });
    const token = em.create(ApiToken, {
      appuserKey: home.appuser, expiresAt: new Date(Date.now() + 60000), name: 'Test', prefix: 'test',
      scopes: ['mcp:read'], secretHash: 'test', tenantKey: home.tenant,
    }, { partial: true });
    await em.flush();
    await api.get(path).expect(200, { eligible: false });
    token.revokedAt = new Date();
    await em.flush();
    expect((await api.get(path).expect(200)).body).toEqual({ eligible: true });
  });
});
