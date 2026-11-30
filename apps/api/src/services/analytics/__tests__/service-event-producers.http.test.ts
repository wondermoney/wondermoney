import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listMcpOAuthGrants: vi.fn(),
  revokeMcpOAuthGrant: vi.fn(),
}));

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => ({
  ...(await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession(),
  listMcpOAuthGrants: mocks.listMcpOAuthGrants,
  revokeMcpOAuthGrant: mocks.revokeMcpOAuthGrant,
}));
vi.mock('@service/email/email', () => ({ sendAccountDeletedEmail: vi.fn(() => Promise.resolve()), sendRenderedEmail: vi.fn(() => Promise.resolve()) }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { deliverAnalyticsOutboxBatch } from '@app/jobs/analytics-outbox.worker';
import { Account } from '@entity/Account';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import goalRoutes from '@route/goal';
import householdRoutes from '@route/household';
import userRoutes from '@route/user';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';
import { getRef } from '@utils/em-helpers';

/*
 * The service events each change records, driven through the real routes and the real outbox:
 * what lands in `analytics_outbox` for whom, with which properties, and what the worker then
 * sends to PostHog. Never a name, an email or a database key.
 */
describe('service event producers', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const goals = tenantHttp('/v1/goals', goalRoutes);
  const households = tenantHttp('/v1/household', householdRoutes);
  const users = tenantHttp('/v1/user', userRoutes);

  let household: Household;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    household = await seedHousehold(db.em());
  });
  afterEach(() => vi.unstubAllEnvs());

  async function events(eventName?: string) {
    const rows = await db.em().fork().find(AnalyticsOutbox, eventName ? { eventName } : {}, { orderBy: { analyticsOutboxKey: 'ASC' } });
    return rows.map((row) => {
      const { $insert_id: _insertId, ...properties } = row.properties;
      return { distinctId: row.distinctId, event: row.eventName, properties };
    });
  }

  async function addInvite(role: HouseholdRole, email: string) {
    const em = db.em();
    const invite = em.create(HouseholdInvite, {
      emailAddress: email, expiresAt: new Date(Date.now() + 86_400_000), inviterAppuserKey: getRef(em, Appuser, household.appuser.appuserKey),
      role, status: HouseholdInviteStatus.PENDING, tenantKey: getRef(em, Tenant, household.tenant.tenantKey), token: randomUUID().replaceAll('-', ''),
    }, { partial: true });
    await em.flush();
    return invite;
  }

  it('records every goal, and the first of each person once', async () => {
    for (const name of ['Trip', 'Car']) {
      expect((await goals.as(household.appuser).post('/v1/goals').send({ name, targetAmount: 1000 })).status).toBe(201);
    }

    expect((await events()).filter((row) => row.event.includes('goal'))).toEqual([
      { distinctId: household.appuser.externalUserId, event: 'goal_created', properties: { platform: 'web', type: 'save_up' } },
      { distinctId: household.appuser.externalUserId, event: 'first_goal_created', properties: { platform: 'web', type: 'save_up' } },
      { distinctId: household.appuser.externalUserId, event: 'goal_created', properties: { platform: 'web', type: 'save_up' } },
    ]);
  });

  it('records an invite sent with its role, and nothing for the email it went to', async () => {
    const response = await households.as(household.appuser).post('/v1/household/invites').send({ email: 'invitee@example.test', role: HouseholdRole.VIEWER });
    expect(response.status).toBe(201);

    expect(await events('household_invite_sent')).toEqual([
      { distinctId: household.appuser.externalUserId, event: 'household_invite_sent', properties: { platform: 'web', role: 'viewer' } },
    ]);
  });

  it('records an invite accepted by an existing account as the person who joined', async () => {
    const joiner = await seedHousehold(db.em());
    await db.em().nativeDelete(Account, { tenantKey: joiner.tenant });
    const invite = await addInvite(HouseholdRole.MEMBER, joiner.appuser.emailAddress);

    expect((await households.as(joiner.appuser).post(`/v1/household/invites/${invite.token}/accept`)).status).toBe(200);

    expect(await events('household_invite_accepted')).toEqual([
      { distinctId: joiner.appuser.externalUserId, event: 'household_invite_accepted', properties: { platform: 'web', role: 'member', via: 'existing_account' } },
    ]);
  });

  it('records nothing for someone who objected', async () => {
    await db.em().nativeUpdate(Appuser, { appuserKey: household.appuser.appuserKey }, { analyticsObjectedAt: new Date() });

    await goals.as(household.appuser).post('/v1/goals').send({ name: 'Trip', targetAmount: 1000 });
    await households.as(household.appuser).post('/v1/household/invites').send({ email: 'invitee@example.test' });

    expect(await events()).toEqual([]);
  });

  it('records a connected and a disconnected AI client for a token with an MCP scope only', async () => {
    const session = users.as(household.appuser);
    const plain = await session.post('/v1/user/api-tokens').send({ expiresInDays: 30, name: 'Dashboard', scopes: ['read'] });
    const mcp = await session.post('/v1/user/api-tokens').send({ expiresInDays: 90, name: 'Claude', scopes: ['mcp:read'] });
    expect([plain.status, mcp.status]).toEqual([201, 201]);
    await session.delete(`/v1/user/api-tokens/${plain.body.apiToken.id}`);
    await session.delete(`/v1/user/api-tokens/${mcp.body.apiToken.id}`);
    await session.delete(`/v1/user/api-tokens/${mcp.body.apiToken.id}`);

    expect((await events()).filter((row) => row.event.startsWith('ai_client'))).toEqual([
      { distinctId: household.appuser.externalUserId, event: 'ai_client_connected', properties: { method: 'api_token' } },
      { distinctId: household.appuser.externalUserId, event: 'ai_client_disconnected', properties: { method: 'api_token' } },
    ]);
  });

  it('records an OAuth client the person disconnects, by the assistant it is and never its host', async () => {
    mocks.listMcpOAuthGrants.mockResolvedValue([{ clientId: 'https://chatgpt.com/oauth/client.json', redirectOrigins: ['https://chatgpt.com'] }]);
    mocks.revokeMcpOAuthGrant.mockResolvedValue(true);

    const response = await users.as(household.appuser).delete(`/v1/user/mcp-clients/${encodeURIComponent('https://chatgpt.com/oauth/client.json')}`);
    expect(response.status).toBe(204);

    expect(await events('ai_client_disconnected')).toEqual([
      { distinctId: household.appuser.externalUserId, event: 'ai_client_disconnected', properties: { client: 'chatgpt', method: 'oauth' } },
    ]);
  });

  it('delivers an account_deleted after the account is gone, tagged, and nothing of a partner', async () => {
    const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
    const externalUserId = partner.externalUserId;
    const deleted = await db.em().fork().findOneOrFail(Appuser, { appuserKey: partner.appuserKey });
    await deleteWonderMoneyAccount(deleted, { adminEmail: () => undefined, authAdmin: { deleteUser: () => Promise.resolve() } });

    expect(await events()).toEqual([{ distinctId: externalUserId, event: 'account_deleted', properties: {} }]);

    const captureBatch = vi.fn(() => Promise.resolve());
    const summary = await deliverAnalyticsOutboxBatch({
      em: db.em().fork(),
      env: { ANALYTICS_OUTBOX_MODE: 'live', APP_ENV: 'production', POSTHOG_API_KEY: 'test-key' },
      logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      posthogClient: { captureBatch },
    });

    expect(summary).toEqual({ blocked: 0, delivered: 1, scanned: 1 });
    expect(captureBatch).toHaveBeenCalledWith([{
      distinctId: externalUserId,
      event: 'account_deleted',
      properties: { $insert_id: `account_deleted.v1:${externalUserId}`, app: 'wondermoney', environment: 'production', surface: 'server' },
    }]);
  });

  it('records no account_deleted for someone who objected', async () => {
    const partner = await addPartner(db.em(), household, { role: HouseholdRole.MEMBER });
    await db.em().nativeUpdate(Appuser, { appuserKey: partner.appuserKey }, { analyticsObjectedAt: new Date() });
    const deleted = await db.em().fork().findOneOrFail(Appuser, { appuserKey: partner.appuserKey });

    await deleteWonderMoneyAccount(deleted, { adminEmail: () => undefined, authAdmin: { deleteUser: () => Promise.resolve() } });

    expect(await events()).toEqual([]);
  });
});
