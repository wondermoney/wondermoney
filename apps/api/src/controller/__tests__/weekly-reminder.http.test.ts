import { describe, expect, it, vi } from 'vitest';

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { AppuserTenant } from '@entity/AppuserTenant';
import { WeeklySpendingReview } from '@entity/WeeklySpendingReview';
import userRoutes from '@route/user';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () =>
  (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession(),
);

const path = '/v1/user/me/weekly-reminder';
const preferences = '/v1/user/me/preferences';
const token = 'ExpoPushToken[owner-phone-0001]';

describe('weekly reminders over a signed-in session', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  it('enrolls a registered phone after completion and clears consent on preview opt-out', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner);
    const { appuser, tenant } = owner;
    const client = http.as(appuser);
    const preview = { onboardingGoals: ['spending'], previewFeatures: true };
    expect((await client.get(path)).status).toBe(404);
    await client.patch(preferences).send(preview);
    expect((await client.get(path)).body).toMatchObject({ available: false, offer: false });
    expect((await client.put(path).send({ action: 'enable', token })).status).toBe(409);
    expect((await client.put(path).send({ action: 'claim', token })).status).toBe(400);

    const now = new Date();
    await em.execute('insert into better_auth."user" ("id","name","email","emailVerified") values (?,?,?,true)', [
      appuser.externalUserId,
      'Test',
      appuser.emailAddress,
    ]);
    await em.execute(
      'insert into better_auth."session" ("id","expiresAt","token","createdAt","updatedAt","userId") values (?,?,?,?,?,?)',
      [
        'session-' + appuser.externalUserId,
        new Date(now.getTime() + 3600000),
        'test-session-token',
        now,
        now,
        appuser.externalUserId,
      ],
    );
    expect((await client.post('/v1/user/me/push-devices').send({ platform: 'ios', token })).status).toBe(204);
    const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: appuser, tenantKey: tenant });
    membership.homeProgress = {
      revision: 1,
      seen: { at: '2025-12-28T15:00:00Z', from: '2025-12-01', to: '2025-12-28' },
    };
    em.create(WeeklySpendingReview, {
      finishedAt: now,
      membership,
      ref: 'a'.repeat(64),
      revision: 1,
      weekStart: '2025-12-29',
    });
    await em.flush();

    expect((await client.put(path).send({ action: 'claim' })).body.claimed).toBe(true);
    expect((await client.put(path).send({ action: 'claim' })).body.claimed).toBe(false);
    const enabled = await client.put(path).send({ action: 'enable', token });
    expect(enabled.status).toBe(200);
    expect(enabled.headers['cache-control']).toBe('private, no-store');
    expect(enabled.body).toMatchObject({ enabled: true, offer: false, thisPhone: true });
    expect(enabled.text).not.toContain(token);
    expect((await client.get('/v1/user/me/push-preferences')).body.weeklyReview).toBe(true);
    await http.as(partner).patch(preferences).send(preview);
    expect((await http.as(partner).get(path)).body).toMatchObject({ enabled: false, thisPhone: false });
    await client.patch(preferences).send({ onboardingGoals: ['budget'] });
    expect((await client.get(path)).body).toMatchObject({ enabled: true });
    await client.patch(preferences).send({ previewFeatures: false });
    expect((await client.get('/v1/user/me/push-preferences')).body).not.toHaveProperty('weeklyReview');
    await client.patch(preferences).send(preview);
    expect((await client.get(path)).body).toMatchObject({ enabled: false, offer: false });
  });
});
