import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 7).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { SentEmail } from '@entity/SentEmail';
import userRoutes from '@route/user';
import { sendWelcomeEmailOnce } from '@service/email/welcome-email.service';

/*
 * `/v1/user/me/service-analytics` is the person's own objection to service analytics: self-scoped
 * like every `/me` route, and a viewer may change it, since it is theirs and not the household's.
 */
describe('/v1/user/me/service-analytics', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/user', userRoutes);

  afterEach(() => vi.unstubAllEnvs());

  it('only confirms the signed-in person’s own recent accepted welcome action', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    vi.stubEnv('EMAIL_DRIVER', 'smtp');
    const owner = await seedHousehold(db.em());
    const member = await addPartner(db.em(), owner);
    const provider = { send: vi.fn().mockResolvedValue({ providerMessageIds: ['accepted'], type: 'accepted' }) };
    const action = async (user: Appuser) => {
      const response = await http.as(user).get('/v1/user/me/service-analytics?include=welcome').expect(200);
      return (response.body as { welcomeCampaign?: string }).welcomeCampaign;
    };

    await sendWelcomeEmailOnce(db.em(), owner.appuser, provider);
    expect(await action(owner.appuser)).toBe('welcome_setup');
    expect(await action(member)).toBeUndefined();
    await sendWelcomeEmailOnce(db.em(), member, provider);
    expect(await action(member)).toBe('welcome_home');
    expect((await http.as(member).get('/v1/user/me/service-analytics')).body).not.toHaveProperty('welcomeCampaign');

    vi.stubEnv('ANALYTICS_INTERNAL_EMAILS', owner.appuser.emailAddress);
    expect(await action(owner.appuser)).toBeUndefined();
    vi.stubEnv('ANALYTICS_INTERNAL_EMAILS', '');
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'off');
    expect(await action(owner.appuser)).toBeUndefined();
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    await http.as(member).put('/v1/user/me/service-analytics').send({ enabled: false });
    expect(await action(member)).toBeUndefined();
    await http.as(member).put('/v1/user/me/service-analytics').send({ enabled: true });
    await db.em().nativeUpdate(AppuserTenant, { appuserKey: member }, { createdAt: new Date() });
    expect(await action(member)).toBeUndefined();
    await db.em().nativeUpdate(Appuser, { appuserKey: owner.appuser.appuserKey }, { createdAt: new Date(Date.now() - 7 * 86_400_000) });
    expect(await action(owner.appuser)).toBeUndefined();
  });

  it('never confirms a failed, unknown, intercepted or unmarked welcome', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    vi.stubEnv('EMAIL_DRIVER', 'smtp');
    const { appuser } = await seedHousehold(db.em());
    await sendWelcomeEmailOnce(db.em(), appuser, { send: () => Promise.resolve({ type: 'intercepted' }) });
    for (const change of [
      { status: 'sent' },
      { providerOutcome: 'unknown', status: 'unknown' },
      { providerOutcome: 'rejected', status: 'failed' },
      { metadata: {}, providerOutcome: 'accepted', status: 'sent' },
    ] as const) {
      await db.em().nativeUpdate(SentEmail, { appuser }, change);
      expect((await http.as(appuser).get('/v1/user/me/service-analytics?include=welcome')).body).not.toHaveProperty('welcomeCampaign');
    }
  });

  it('is on until the person objects, and records when they did', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    const owner = await seedHousehold(db.em());

    expect((await http.as(owner.appuser).get('/v1/user/me/service-analytics')).body).toEqual({ available: true, crashReportsEnabled: true, distinctId: owner.appuser.externalUserId, enabled: true });

    const objected = await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: false });
    expect(objected.status).toBe(200);
    expect(objected.body).toEqual({ available: true, crashReportsEnabled: true, distinctId: null, enabled: false });
    const stored = await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey });
    expect(stored.analyticsObjectedAt).toBeInstanceOf(Date);

    const allowed = await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: true });
    expect(allowed.body).toEqual({ available: true, crashReportsEnabled: true, distinctId: owner.appuser.externalUserId, enabled: true });
    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey })).analyticsObjectedAt).toBeNull();
  });

  it('removes the sign-up\'s country when the person objects, and does not bring it back when they allow analytics again', async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    const owner = await seedHousehold(db.em());
    await db.em().nativeUpdate(Appuser, { appuserKey: owner.appuser.appuserKey }, { signupCountry: 'PT' });
    const read = async () => db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey });

    await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: false });
    expect((await read()).signupCountry).toBe('PT');

    await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: false });
    expect((await read()).signupCountry).toBeNull();

    await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: true });
    expect((await read()).signupCountry).toBeNull();
  });

  it('says when this server records no service analytics at all, and then names no analytics id', async () => {
    const owner = await seedHousehold(db.em());

    expect((await http.as(owner.appuser).get('/v1/user/me/service-analytics')).body).toEqual({ available: false, crashReportsEnabled: true, distinctId: null, enabled: true });
  });

  /*
   * Crash reports are the apps' own Sentry reports, so the switch is kept on any server, one that
   * records no service analytics included, and it is apart from the analytics one.
   */
  it('keeps the crash report choice on the account, apart from the analytics one, on any server', async () => {
    const owner = await seedHousehold(db.em());
    const read = async () => db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey });

    const off = await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ crashReportsEnabled: false, enabled: true });
    expect((await read()).crashReportsObjectedAt).toBeInstanceOf(Date);
    expect((await read()).analyticsObjectedAt).toBeNull();
    expect((await http.as(owner.appuser).get('/v1/user/me/service-analytics')).body.crashReportsEnabled).toBe(false);

    const both = await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: true, enabled: false });
    expect(both.body).toMatchObject({ crashReportsEnabled: true, enabled: false });
    expect((await read()).crashReportsObjectedAt).toBeNull();
    expect((await read()).analyticsObjectedAt).toBeInstanceOf(Date);
  });

  it('keeps the first time the person turned crash reports off while they stay off', async () => {
    const owner = await seedHousehold(db.em());
    await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: false });
    const first = (await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey })).crashReportsObjectedAt;

    await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: false });

    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey })).crashReportsObjectedAt).toEqual(first);
  });

  /*
   * `distinctId` is what the web and mobile apps identify the person with in PostHog: the account's
   * own id, the one its service events carry. Never someone else's, and none at all once the person
   * objected or for the demo account that every visitor shares.
   */
  it("names only the caller's own analytics id, and none after an objection or for the demo", async () => {
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    const owner = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), owner, { role: HouseholdRole.MEMBER });

    expect((await http.as(partner).get('/v1/user/me/service-analytics')).body.distinctId).toBe(partner.externalUserId);

    await http.as(partner).put('/v1/user/me/service-analytics').send({ enabled: false });
    expect((await http.as(partner).get('/v1/user/me/service-analytics')).body.distinctId).toBeNull();
    expect((await http.as(owner.appuser).get('/v1/user/me/service-analytics')).body.distinctId).toBe(owner.appuser.externalUserId);

    const em = db.em().fork();
    const stored = await em.findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey });
    stored.accountType = AppuserAccountType.DEMO;
    await em.flush();
    expect((await http.as(stored).get('/v1/user/me/service-analytics')).body.distinctId).toBeNull();
  });

  it("changes only the caller's own choice, and a viewer may make it", async () => {
    const owner = await seedHousehold(db.em());
    const viewer = await addPartner(db.em(), owner, { role: HouseholdRole.VIEWER });

    const response = await http.as(viewer).put('/v1/user/me/service-analytics').send({ enabled: false });

    expect(response.status).toBe(200);
    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: viewer.appuserKey })).analyticsObjectedAt).toBeInstanceOf(Date);
    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey })).analyticsObjectedAt).toBeNull();

    await http.as(viewer).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: false });
    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: viewer.appuserKey })).crashReportsObjectedAt).toBeInstanceOf(Date);
    expect((await db.em().fork().findOneOrFail(Appuser, { appuserKey: owner.appuser.appuserKey })).crashReportsObjectedAt).toBeNull();
  });

  it('refuses anything but a boolean', async () => {
    const owner = await seedHousehold(db.em());

    expect((await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: 'no' })).status).toBe(400);
    expect((await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({})).status).toBe(400);
    expect((await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ crashReportsEnabled: 'no' })).status).toBe(400);
    expect((await http.as(owner.appuser).put('/v1/user/me/service-analytics').send({ enabled: true, other: true })).status).toBe(400);
  });
});
