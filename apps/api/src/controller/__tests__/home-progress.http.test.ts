import { describe, expect, it, vi } from 'vitest';

import { addPartner, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import userRoutes from '@route/user';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

const path = '/v1/user/me/home-progress';
const preferences = '/v1/user/me/preferences';

describe('the spending preview on two devices', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  it('serves editors in preview regardless of their signup goals', async () => {
    const { appuser } = await seedHousehold(db.em());
    const client = http.as(appuser);
    expect((await client.get(path)).status).toBe(404);
    await client.patch(preferences).send({ onboardingGoals: ['budget'], previewFeatures: true });
    expect((await client.get(path)).status).toBe(200);
    await client.patch(preferences).send({ onboardingGoals: ['all_in_one', 'spending'] });
    const ready = await client.get(path);
    expect(ready.status).toBe(200);
    expect(ready.body.state).toBe('waiting');
    expect((await client.post(path + '/actions').send({ action: 'seen', revision: ready.body.revision })).status).toBe(409);
  });

  it('persists a handoff without changing another household member’s progress', async () => {
    const em = db.em();
    const owner = await seedHousehold(em);
    const partner = await addPartner(em, owner, {});
    await addTransaction(em, owner, { amount: -42, date: new Date(), status: 'BOOKED' });
    const web = http.as(owner.appuser);
    const phone = http.as(owner.appuser);
    for (const member of [owner.appuser, partner]) {
      await http
        .as(member)
        .patch(preferences)
        .send({ onboardingGoals: ['spending'], previewFeatures: true });
    }
    const ready = await web.get(path);
    expect(ready.body).toMatchObject({ state: 'ready', summary: { count: 1, total: 42 } });
    const see = { action: 'seen', revision: ready.body.revision };
    expect(
      (
        await http
          .as(partner)
          .post(path + '/actions')
          .send(see)
      ).status,
    ).toBe(409);
    expect((await web.post(path + '/actions').send({ ...see, tenantKey: owner.tenant.tenantKey })).status).toBe(400);
    const revealed = await web.post(path + '/actions').send(see);
    expect(revealed.body.state).toBe('answered');
    const onPhone = await phone.get(path);
    expect(onPhone.body.revision).toBe(revealed.body.revision);
    const close = { action: 'close', revision: onPhone.body.revision };
    const one = () => web.post(path + '/actions').send(close);
    const two = () => phone.post(path + '/actions').send(close);
    // PGlite only has one connection. Real Postgres also exercises the concurrent case.
    const [a, b] = process.env['TEST_POSTGRES_URL'] ? await Promise.all([one(), two()]) : [await one(), await two()];
    expect(a.body.state).toBe('closed');
    expect(b.body).toEqual(a.body);
    expect((await web.get(path)).body).toEqual(a.body);
    expect((await http.as(partner).get(path)).body.state).toBe('ready');
  });
  it('lets two clients finish the same review exactly once and rejects a conflicting skip', async () => {
    const em = db.em();
    const h = await seedHousehold(em);
    const web = http.as(h.appuser);
    const phone = http.as(h.appuser);
    const start = '/v1/user/me/weekly-reviews';
    expect((await web.get(start)).status).toBe(404);
    await web.patch(preferences).send({ onboardingGoals: ['spending'], previewFeatures: true });
    const booked = new Date(Date.now() - 7 * 86400000);
    await addTransaction(em, h, { amount: -42, date: booked, status: 'BOOKED' });
    await em
      .getConnection()
      .execute('update appuser_tenant set home_progress=?::jsonb where appuser_key=?', [
        JSON.stringify({ closedAt: '2020-05-01T10:15:00Z', revision: 2, seen: { at: '2020-05-01T10:00:00Z', from: '2020-05-01', to: '2020-05-01' } }),
        h.appuser.appuserKey,
      ]);
    const week = (await web.get(start)).body.current;
    const url = start + '/' + String(week.ref);
    expect((await phone.get(url)).body.summary.total).toBe(42);
    const command = { action: 'finish', revision: week.revision };
    expect((await phone.post(url + '/actions').send({ ...command, tenantKey: 10 })).status).toBe(400);
    const one = () => web.post(url + '/actions').send(command);
    const two = () => phone.post(url + '/actions').send(command);
    const [a, b] = process.env['TEST_POSTGRES_URL'] ? await Promise.all([one(), two()]) : [await one(), await two()];
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(a.body.history).toHaveLength(1);
    expect(a.body.current.status).toBe('finished');
    const conflict = await phone.post(url + '/actions').send({ ...command, action: 'skip' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.current.current.status).toBe('finished');
    expect((await web.get(start + '?before=2026-01-03')).status).toBe(400);
  });
});
