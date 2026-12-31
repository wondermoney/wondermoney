import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real better-auth, its hooks and the auth callback, against a real database built from the
// migrations (its `better_auth` schema has no entities). Its pool reads `DB_*` when the module is
// first imported, so it and everything that imports it are imported only once the database exists.
const transport = vi.hoisted(() => ({ sendRenderedEmail: vi.fn() }));
vi.unmock('@service/auth/better-auth');
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<object>(),
  sendRenderedEmail: transport.sendRenderedEmail,
  sendSignupEmail: vi.fn(() => Promise.resolve()),
  sendWelcomeEmail: vi.fn(() => Promise.resolve({ type: 'intercepted' })),
}));

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Appuser } from '@entity/Appuser';
import { Currency } from '@entity/Currency';
import { SentEmail } from '@entity/SentEmail';
import { TenantStatus } from '@entity/TenantStatus';

const APP = 'https://app.example.test';
const PASSWORD = 'correct horse battery staple';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

/*
 * The security emails from the sign-in form to the email provider: the account's usual browser
 * signs in quietly, a new one is emailed about once, and a password change once. Each email names
 * when and the kind of device, and nothing secret. Needs a real server (`TEST_POSTGRES_URL`).
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('security emails through better-auth', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  let closePool: () => Promise<void>;
  let app: express.Express;

  beforeAll(async () => {
    const server = new URL(process.env['TEST_POSTGRES_URL'] ?? '');
    Object.assign(process.env, {
      BETTER_AUTH_SECRET: 'security-email-test-secret-0123456789abcdef',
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

  beforeEach(async () => {
    transport.sendRenderedEmail.mockReset();
    transport.sendRenderedEmail.mockResolvedValue({ providerMessageIds: ['message'], type: 'accepted' });
    const em = db.em();
    em.create(Currency, { code: 'EUR', num: '978' }, { partial: true });
    em.create(TenantStatus, { description: 'Active' }, { partial: true });
    await em.flush();
  });

  const cookieOf = (response: request.Response) => (response.headers['set-cookie'] as unknown as string[]).map((cookie) => cookie.split(';')[0]).join('; ');
  const signIn = async (email: string, userAgent: string, password = PASSWORD) => cookieOf(
    await request(app).post('/api/auth/sign-in/email').set('Origin', APP).set('User-Agent', userAgent).send({ email, password }).expect(200),
  );
  const securityEmails = () => transport.sendRenderedEmail.mock.calls
    .map(([input]) => input as { subject: string; text: string; to: { email: string } })
    .filter((input) => !/welcome/iu.test(input.subject));
  const securityRows = async () => (await db.em().find(SentEmail, { emailType: { $like: 'security:%' } })).map((row) => row.emailType.split(':')[1]).toSorted();

  it('emails a sign-in from a new browser once, never the usual one, and a password change once', async () => {
    const cookie = cookieOf(await request(app).post('/api/auth/sign-up/email').set('Origin', APP).set('User-Agent', FIREFOX)
      .send({ email: 'marta@example.test', name: 'Marta', password: PASSWORD }).expect(200));
    await request(app).post('/v1/auth/callback').set('Origin', APP).set('Cookie', cookie).send({ locale: 'en' }).expect(200);

    await signIn('marta@example.test', FIREFOX);
    const safari = await signIn('marta@example.test', SAFARI);
    await signIn('marta@example.test', SAFARI);
    await vi.waitFor(async () => { expect(await securityRows()).toEqual(['new_sign_in']); });

    await request(app).post('/api/auth/change-password').set('Origin', APP).set('User-Agent', SAFARI).set('Cookie', safari)
      .send({ currentPassword: PASSWORD, newPassword: 'another long passphrase' }).expect(200);
    await vi.waitFor(async () => { expect(await securityRows()).toEqual(['new_sign_in', 'password_changed']); });

    // The row is claimed before the email is sent, so the row alone doesn't mean it went out.
    await vi.waitFor(() => { expect(securityEmails()).toHaveLength(2); });
    const [newSignIn, passwordChanged] = securityEmails();
    expect(newSignIn?.to.email).toBe('marta@example.test');
    expect(newSignIn?.text).toContain('Safari on macOS');
    expect(passwordChanged?.to.email).toBe('marta@example.test');
    expect(passwordChanged?.subject).not.toBe(newSignIn?.subject);
    for (const email of securityEmails()) {
      expect(email.text).toContain('/en/settings?tab=security');
      expect(email.text).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b/u);
      expect(email.text).not.toContain(PASSWORD);
    }
    expect(await db.em().count(Appuser, { emailAddress: 'marta@example.test' })).toBe(1);
  });
});
