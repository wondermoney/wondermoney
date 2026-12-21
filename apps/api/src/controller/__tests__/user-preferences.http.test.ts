import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import userRoutes from '@route/user';

const DEFAULT_PREFERENCES = { aiHidden: false, dashboardLayout: [], onboardingGoals: [], previewFeatures: false };

/*
 * `/v1/user/me/preferences` is self-scoped: the handler reads the appuser from the
 * session, never from a path parameter, so one household member can never read or
 * change the other's document.
 */
describe('/v1/user/me/preferences', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  it('defaults preview features off and persists a patch', async () => {
    const owner = await seedHousehold(db.em());

    const initial = await http.as(owner.appuser).get('/v1/user/me/preferences');
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual(DEFAULT_PREFERENCES);

    const patched = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ previewFeatures: true });
    expect(patched.status).toBe(200);
    expect(patched.body).toEqual({ ...DEFAULT_PREFERENCES, previewFeatures: true });

    const stored = await db.em().findOne(Appuser, { appuserKey: owner.appuser.appuserKey });
    expect(stored?.preferences).toEqual({ ...DEFAULT_PREFERENCES, previewFeatures: true });
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body).toEqual({
      ...DEFAULT_PREFERENCES,
      previewFeatures: true,
    });
  });

  it('persists the AI-hidden choice and reads it back', async () => {
    const owner = await seedHousehold(db.em());

    const patched = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ aiHidden: true });

    expect(patched.status).toBe(200);
    expect(patched.body.aiHidden).toBe(true);
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body.aiHidden).toBe(true);
  });

  it('persists the dashboard layout in order and reads it back', async () => {
    const owner = await seedHousehold(db.em());
    const dashboardLayout = [
      { hidden: false, id: 'net-worth' },
      { hidden: false, id: 'loans' },
      { hidden: true, id: 'this-month' },
    ];

    const patched = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ dashboardLayout });
    expect(patched.status).toBe(200);
    expect(patched.body.dashboardLayout).toEqual(dashboardLayout);

    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body.dashboardLayout).toEqual(
      dashboardLayout,
    );
  });

  it('keeps a section id this release does not render', async () => {
    const owner = await seedHousehold(db.em());

    const patched = await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({ dashboardLayout: [{ hidden: true, id: 'insights' }] });

    expect(patched.status).toBe(200);
    expect(patched.body.dashboardLayout).toEqual([{ hidden: true, id: 'insights' }]);
  });

  it('deduplicates a repeated section instead of rejecting the patch', async () => {
    const owner = await seedHousehold(db.em());

    const patched = await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({
        dashboardLayout: [
          { hidden: true, id: 'loans' },
          { hidden: false, id: 'loans' },
        ],
      });

    expect(patched.status).toBe(200);
    expect(patched.body.dashboardLayout).toEqual([{ hidden: true, id: 'loans' }]);
  });

  it('restores the default order when the layout is cleared', async () => {
    const owner = await seedHousehold(db.em());
    await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({ dashboardLayout: [{ hidden: true, id: 'loans' }] });

    const cleared = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ dashboardLayout: [] });

    expect(cleared.status).toBe(200);
    expect(cleared.body.dashboardLayout).toEqual([]);
  });

  it('persists the onboarding goals and reads them back', async () => {
    const owner = await seedHousehold(db.em());

    const patched = await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({ onboardingGoals: ['credit_card', 'budget'] });

    expect(patched.status).toBe(200);
    expect(patched.body).toEqual({ ...DEFAULT_PREFERENCES, onboardingGoals: ['credit_card', 'budget'] });
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body.onboardingGoals).toEqual([
      'credit_card',
      'budget',
    ]);
  });

  it('keeps the goals when another preference is patched', async () => {
    const owner = await seedHousehold(db.em());
    await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ onboardingGoals: ['spending'] });

    const patched = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ previewFeatures: true });

    expect(patched.body.onboardingGoals).toEqual(['spending']);
  });

  it('rejects more than two goals, or goals that are not strings, without changing the stored document', async () => {
    const owner = await seedHousehold(db.em());
    await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ onboardingGoals: ['spending'] });

    const tooMany = await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({ onboardingGoals: ['budget', 'spending', 'exploring'] });
    const notStrings = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ onboardingGoals: [1, 2] });

    expect(tooMany.status).toBe(400);
    expect(notStrings.status).toBe(400);
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body.onboardingGoals).toEqual(['spending']);
  });

  it('still answers when the stored goals are damaged, with the valid ones', async () => {
    const owner = await seedHousehold(db.em());
    await db.em().nativeUpdate(
      Appuser,
      { appuserKey: owner.appuser.appuserKey },
      { preferences: { onboardingGoals: ['NOT VALID', 'credit_card', 7, 'budget', 'spending'] } },
    );

    const read = await http.as(owner.appuser).get('/v1/user/me/preferences');

    expect(read.status).toBe(200);
    expect(read.body.onboardingGoals).toEqual(['credit_card', 'budget']);
  });

  it('keeps one member\'s goals out of another member\'s document', async () => {
    const owner = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), owner);

    await http.as(partner).patch('/v1/user/me/preferences').send({ onboardingGoals: ['credit_card'] });

    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body.onboardingGoals).toEqual([]);
    expect((await http.as(partner).get('/v1/user/me/preferences')).body.onboardingGoals).toEqual(['credit_card']);
  });

  it('rejects an invalid value without changing the stored document', async () => {
    const owner = await seedHousehold(db.em());

    const rejected = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ previewFeatures: 'yes' });

    expect(rejected.status).toBe(400);
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body).toEqual(DEFAULT_PREFERENCES);
  });

  it('rejects a malformed layout without changing the stored document', async () => {
    const owner = await seedHousehold(db.em());

    const rejected = await http
      .as(owner.appuser)
      .patch('/v1/user/me/preferences')
      .send({ dashboardLayout: [{ hidden: 'yes', id: 'loans' }] });

    expect(rejected.status).toBe(400);
    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body).toEqual(DEFAULT_PREFERENCES);
  });

  it('drops unknown keys instead of storing them', async () => {
    const owner = await seedHousehold(db.em());

    const patched = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ futureToggle: 'on', previewFeatures: true });

    expect(patched.status).toBe(200);
    expect(patched.body).toEqual({ ...DEFAULT_PREFERENCES, previewFeatures: true });
    const stored = await db.em().findOne(Appuser, { appuserKey: owner.appuser.appuserKey });
    expect(stored?.preferences).toEqual({ ...DEFAULT_PREFERENCES, previewFeatures: true });
  });

  it('refuses a patch with no known preference', async () => {
    const owner = await seedHousehold(db.em());

    const rejected = await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ futureToggle: true });

    expect(rejected.status).toBe(400);
  });

  it('keeps each household member on their own preferences', async () => {
    const owner = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), owner);

    await http.as(partner).patch('/v1/user/me/preferences').send({ previewFeatures: true });

    expect((await http.as(owner.appuser).get('/v1/user/me/preferences')).body).toEqual(DEFAULT_PREFERENCES);
    expect((await http.as(partner).get('/v1/user/me/preferences')).body).toEqual({
      ...DEFAULT_PREFERENCES,
      previewFeatures: true,
    });

    await http.as(owner.appuser).patch('/v1/user/me/preferences').send({ previewFeatures: false });
    expect((await http.as(partner).get('/v1/user/me/preferences')).body).toEqual({
      ...DEFAULT_PREFERENCES,
      previewFeatures: true,
    });
  });

  it('refuses an unauthenticated caller', async () => {
    const response = await request(http.app).get('/v1/user/me/preferences');

    expect(response.status).toBe(401);
  });
});
