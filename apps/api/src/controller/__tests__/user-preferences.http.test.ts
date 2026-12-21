import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { dashboardLayoutForGoals } from '@wondermoney/shared';

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import userRoutes from '@route/user';

import { ONBOARDING_REQUIRED_FOR_USERS_CREATED_FROM } from '../../onboarding-version.js';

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
    expect(patched.body).toEqual({
      ...DEFAULT_PREFERENCES,
      dashboardLayout: dashboardLayoutForGoals(['credit_card', 'budget']),
      onboardingGoals: ['credit_card', 'budget'],
    });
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

  describe('the first home layout from the onboarding goals', () => {
    const patch = (appuser: Appuser, body: Record<string, unknown>) =>
      http.as(appuser).patch('/v1/user/me/preferences').send(body);
    const read = async (appuser: Appuser): Promise<{ dashboardLayout: unknown }> =>
      (await http.as(appuser).get('/v1/user/me/preferences')).body as { dashboardLayout: unknown };

    it('saves the layout the goals ask for when a new person first saves them', async () => {
      const owner = await seedHousehold(db.em());

      const patched = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(patched.status).toBe(200);
      expect(patched.body.dashboardLayout.map((entry: { id: string }) => entry.id).slice(0, 3)).toEqual([
        'net-worth',
        'credit-cards',
        'this-month',
      ]);
      expect(patched.body.dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
      expect((await read(owner.appuser)).dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
    });

    it('follows the goals when they change before onboarding ends', async () => {
      const owner = await seedHousehold(db.em());
      await patch(owner.appuser, { onboardingGoals: ['investments_net_worth'] });

      const changed = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(changed.body.onboardingGoals).toEqual(['credit_card']);
      expect(changed.body.dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
      expect((await read(owner.appuser)).dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
    });

    it('applies it when goals that arranged nothing change to ones that do', async () => {
      const owner = await seedHousehold(db.em());
      await patch(owner.appuser, { onboardingGoals: ['exploring'] });

      const changed = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(changed.body.dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
    });

    it('leaves a layout arranged after the goals alone when the goals change', async () => {
      const owner = await seedHousehold(db.em());
      await patch(owner.appuser, { onboardingGoals: ['credit_card'] });
      const arranged = dashboardLayoutForGoals(['credit_card']).map((entry) =>
        entry.id === 'loans' ? { ...entry, hidden: true } : entry,
      );
      await patch(owner.appuser, { dashboardLayout: arranged });

      const changed = await patch(owner.appuser, { onboardingGoals: ['investments_net_worth'] });

      expect(changed.body.dashboardLayout).toEqual(arranged);
    });

    it('stops following the goals once onboarding is finished', async () => {
      const owner = await seedHousehold(db.em());
      await patch(owner.appuser, { onboardingGoals: ['credit_card'] });
      await db.em().nativeUpdate(
        Appuser,
        { appuserKey: owner.appuser.appuserKey },
        { onboardingCompletedAt: new Date(), onboardingCompletedVersion: 1 },
      );

      const changed = await patch(owner.appuser, { onboardingGoals: ['investments_net_worth'] });

      expect(changed.body.onboardingGoals).toEqual(['investments_net_worth']);
      expect(changed.body.dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
    });

    it('can be reset to the default order like any saved layout, and stays reset once onboarding is finished', async () => {
      const owner = await seedHousehold(db.em());
      await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      const reset = await patch(owner.appuser, { dashboardLayout: [] });
      await db.em().nativeUpdate(
        Appuser,
        { appuserKey: owner.appuser.appuserKey },
        { onboardingCompletedAt: new Date(), onboardingCompletedVersion: 1 },
      );
      await patch(owner.appuser, { onboardingGoals: ['spending'] });

      expect(reset.body.dashboardLayout).toEqual([]);
      expect((await read(owner.appuser)).dashboardLayout).toEqual([]);
    });

    it('never changes a layout the person arranged', async () => {
      const owner = await seedHousehold(db.em());
      const arranged = [{ hidden: false, id: 'net-worth' }, { hidden: false, id: 'loans' }];
      await patch(owner.appuser, { dashboardLayout: arranged });

      const patched = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(patched.body.dashboardLayout).toEqual(arranged);
    });

    it('keeps a layout sent with the goals in the same patch', async () => {
      const owner = await seedHousehold(db.em());
      const arranged = [{ hidden: true, id: 'loans' }];

      const patched = await patch(owner.appuser, { dashboardLayout: arranged, onboardingGoals: ['credit_card'] });

      expect(patched.body.dashboardLayout).toEqual(arranged);
    });

    it('never changes the home of someone who finished onboarding, as when a device uploads goals it kept', async () => {
      const owner = await seedHousehold(db.em());
      await db.em().nativeUpdate(
        Appuser,
        { appuserKey: owner.appuser.appuserKey },
        { onboardingCompletedAt: new Date('2026-09-01T10:00:00Z'), onboardingCompletedVersion: 1 },
      );

      const patched = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(patched.status).toBe(200);
      expect(patched.body.onboardingGoals).toEqual(['credit_card']);
      expect(patched.body.dashboardLayout).toEqual([]);
      expect((await read(owner.appuser)).dashboardLayout).toEqual([]);
    });

    it('never changes the home of someone whose account predates onboarding, who counts as having finished it', async () => {
      const owner = await seedHousehold(db.em());
      await db.em().nativeUpdate(
        Appuser,
        { appuserKey: owner.appuser.appuserKey },
        { createdAt: new Date(ONBOARDING_REQUIRED_FOR_USERS_CREATED_FROM.getTime() - 24 * 60 * 60 * 1000) },
      );

      const patched = await patch(owner.appuser, { onboardingGoals: ['credit_card'] });

      expect(patched.body.dashboardLayout).toEqual([]);
    });

    it('writes nothing for goals that arrange nothing', async () => {
      const owner = await seedHousehold(db.em());

      const exploring = await patch(owner.appuser, { onboardingGoals: ['exploring'] });

      expect(exploring.body.dashboardLayout).toEqual([]);
    });

    it('changes only the member who saved the goals', async () => {
      const owner = await seedHousehold(db.em());
      const partner = await addPartner(db.em(), owner);

      await patch(partner, { onboardingGoals: ['credit_card'] });

      expect((await read(partner)).dashboardLayout).toEqual(dashboardLayoutForGoals(['credit_card']));
      expect((await read(owner.appuser)).dashboardLayout).toEqual([]);
    });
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
