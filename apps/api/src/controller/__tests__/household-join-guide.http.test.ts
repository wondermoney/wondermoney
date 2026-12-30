import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/email/email', () => ({ sendRenderedEmail: vi.fn() }));

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import householdRoutes from '@route/household';

describe('the first step after joining a household', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const households = tenantHttp('/v1/household', householdRoutes);
  const guide = '/v1/household/join-guide';

  it('checks the new membership and only visible accounts, including after a role change and removal', async () => {
    const em = db.em();
    const target = await seedHousehold(em);
    const joiner = await seedHousehold(em);
    await em.nativeDelete(Account, { tenantKey: joiner.tenant });
    target.account.isPrivate = true;
    const invite = em.create(HouseholdInvite, {
      emailAddress: joiner.appuser.emailAddress, expiresAt: new Date(Date.now() + 60_000), inviterAppuserKey: target.appuser,
      role: HouseholdRole.VIEWER, status: HouseholdInviteStatus.PENDING, tenantKey: target.tenant, token: randomUUID(),
    }, { partial: true });
    await em.flush();

    const client = households.as(joiner.appuser);
    const accept = `/v1/household/invites/${invite.token}/accept?guide=1`;
    const joined = await client.post(accept).expect(200);
    const scope = joined.body.joinScope;
    expect(scope).toMatch(/^[a-f0-9]{64}$/);
    expect((await client.post(accept).expect(400)).body.joinScope).toBeUndefined();
    expect((await client.get(guide).expect(200)).body).toEqual({ hasAccounts: false, joinScope: scope, role: 'viewer' });
    expect((await households.as(target.appuser).get(guide)).body).toBeNull();

    const member = { appuserKey: joiner.appuser, tenantKey: target.tenant };
    await em.nativeUpdate(AppuserTenant, member, { role: HouseholdRole.MEMBER });
    await em.nativeUpdate(Account, { tenantKey: target.tenant }, { isPrivate: false });
    expect((await client.get(guide).expect(200)).body).toEqual({ hasAccounts: true, joinScope: scope, role: 'member' });

    await em.nativeUpdate(AppuserTenant, member, { recordActive: false });
    expect((await client.get(guide)).body.joinScope).toBeUndefined();
  });
});
