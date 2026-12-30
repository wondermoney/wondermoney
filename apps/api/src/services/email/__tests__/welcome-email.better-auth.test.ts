import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real better-auth and auth callback, against a real database built from the migrations (its
// `better_auth` schema has no entities). Its pool reads `DB_*` when the module is first imported,
// so it and everything that imports it are imported only once the test database exists.
const provider = vi.hoisted(() => ({ sendWelcomeEmail: vi.fn() }));
vi.unmock('@service/auth/better-auth');
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<object>(),
  sendSignupEmail: vi.fn(() => Promise.resolve()),
  sendWelcomeEmail: provider.sendWelcomeEmail,
}));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Appuser, SupportedLanguages } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { SentEmail } from '@entity/SentEmail';
import { TenantStatus } from '@entity/TenantStatus';

const APP = 'https://app.example.test';
const PASSWORD = crypto.randomUUID();
const testAddress = () => `test-${crypto.randomUUID()}@wonder.money`;

/*
 * The welcome email, from the sign-up form to the provider: a new account gets one, whatever
 * replays its callback or signs in again, and a member who signs up through an invite gets the
 * one that names the household they joined. Needs a real server (`TEST_POSTGRES_URL`).
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('the welcome email on sign-up', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  let closePool: () => Promise<void>;
  let app: express.Express;

  beforeAll(async () => {
    const server = new URL(process.env['TEST_POSTGRES_URL'] ?? '');
    Object.assign(process.env, {
      BETTER_AUTH_SECRET: 'welcome-email-test-secret-0123456789abcdef',
      DB_DATABASE: String(db.orm.config.get('dbName')),
      DB_HOST: server.hostname,
      DB_PASSWORD: decodeURIComponent(server.password),
      DB_PORT: server.port || '5432',
      DB_USERNAME: decodeURIComponent(server.username),
    });
    const auth = await import('@service/auth/better-auth');
    const authRoutes = (await import('@route/auth')).default;
    closePool = auth.closeBetterAuthPool;
    app = express();
    app.all('/api/auth/*splat', auth.authHandler);
    app.use(express.json());
    app.use('/v1/auth', authRoutes);
  }, 60_000);

  afterAll(async () => {
    await closePool();
  });

  // The reference data a fresh install seeds; the tables are emptied before every test.
  beforeEach(async () => {
    const em = db.em();
    em.create(Currency, { code: 'EUR', num: '978' }, { partial: true });
    em.create(TenantStatus, { description: 'Active' }, { partial: true });
    await em.flush();
  });

  const cookieOf = (response: request.Response) => (response.headers['set-cookie'] as unknown as string[]).map((cookie) => cookie.split(';')[0]).join('; ');
  const signUp = async (email: string) => cookieOf(
    await request(app).post('/api/auth/sign-up/email').set('Origin', APP).send({ email, name: email.split('@')[0], password: PASSWORD }).expect(200),
  );
  const signIn = async (email: string) => cookieOf(
    await request(app).post('/api/auth/sign-in/email').set('Origin', APP).send({ email, password: PASSWORD }).expect(200),
  );
  const callback = (cookie: string, body: Record<string, string>) =>
    request(app).post('/v1/auth/callback').set('Origin', APP).set('Cookie', cookie).send(body).expect(200);
  const welcomesTo = (email: string) => provider.sendWelcomeEmail.mock.calls.filter(([input]) => (input as { emailAddress: string }).emailAddress === email);

  it('goes once to a new account, and once, by its owner, to a member who joined through an invite', async () => {
    provider.sendWelcomeEmail.mockResolvedValue({ providerMessageIds: ['message'], type: 'accepted' });

    // A new account, its callback replayed (a retry, a second tab) and a later sign-in.
    const ownerAddress = testAddress();
    const memberAddress = testAddress();
    const ownerCookie = await signUp(ownerAddress);
    expect((await callback(ownerCookie, { locale: 'en' })).body.outcome).toBe('signup');
    await vi.waitFor(() => { expect(welcomesTo(ownerAddress)).toHaveLength(1); });
    expect((await callback(ownerCookie, { locale: 'en' })).body.outcome).toBe('login');
    expect((await callback(await signIn(ownerAddress), { locale: 'en' })).body.outcome).toBe('login');

    // The owner invites a member, who signs up through the invite in Portuguese.
    const owner = await db.em().findOneOrFail(Appuser, { emailAddress: ownerAddress });
    const household = await db.em().findOneOrFail(AppuserTenant, { appuserKey: owner, role: HouseholdRole.OWNER });
    const inviteEm = db.em();
    inviteEm.create(HouseholdInvite, {
      emailAddress: memberAddress, expiresAt: new Date(Date.now() + 86_400_000), inviterAppuserKey: owner,
      role: HouseholdRole.MEMBER, status: HouseholdInviteStatus.PENDING, tenantKey: household.tenantKey, token: 'welcome-invite-token',
    }, { partial: true });
    await inviteEm.flush();
    const memberCookie = await signUp(memberAddress);
    expect((await callback(memberCookie, { inviteToken: 'welcome-invite-token', locale: 'pt' })).body.outcome).toBe('signup');
    await vi.waitFor(() => { expect(welcomesTo(memberAddress)).toHaveLength(1); });

    expect(welcomesTo(ownerAddress)).toHaveLength(1);
    expect(welcomesTo(ownerAddress)[0]?.[0]).not.toHaveProperty('householdOwnerName');
    expect(welcomesTo(memberAddress)[0]?.[0]).toMatchObject({ householdOwnerName: ownerAddress.split('@')[0], language: SupportedLanguages.PT, markAction: false });
    await vi.waitFor(async () => {
      expect(await db.em().count(SentEmail, { emailType: 'welcome:v1', status: 'sent' })).toBe(2);
    });
  });

  it('lets the sign-up through when the email provider fails', async () => {
    provider.sendWelcomeEmail.mockRejectedValue(new Error('SMTP connection refused'));

    const email = testAddress();
    const cookie = await signUp(email);
    expect((await callback(cookie, { locale: 'es' })).body.outcome).toBe('signup');

    await vi.waitFor(async () => {
      const user = await db.em().findOneOrFail(Appuser, { emailAddress: email });
      expect(await db.em().findOne(SentEmail, { appuser: user, emailType: 'welcome:v1' })).toMatchObject({ status: 'failed' });
    });
  });
});
