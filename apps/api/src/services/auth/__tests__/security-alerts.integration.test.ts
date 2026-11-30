import { createHmac } from 'node:crypto';

import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { symmetricDecrypt } from 'better-auth/crypto';
import { bearer, twoFactor } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';

import { passkeyPlugins } from '../passkey';
import { securityAlerts, type SecurityAlertsHandlers, type SecurityChange, type SignIn } from '../security-alerts';
import { TWO_FACTOR_COOKIE_MAX_AGE_SECONDS, twoFactorOAuthGuard } from '../two-factor-oauth-guard';

import { type RegistrationOptions, softAuthenticator } from './__helpers__/soft-authenticator';

/*
 * Which security changes reach the security emails, through the real better-auth HTTP pipeline on
 * the memory adapter, with this instance's two-factor, OAuth guard and passkey plugins in their
 * order. The handlers are spies: what they do with a change is tested beside them.
 */

const secret = 'security-alerts-integration-secret-thirty-two-chars';
const apiURL = 'https://api.money.example.test';
const appOrigin = 'https://money.example.test';
const password = 'correct horse battery staple';
const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

type Row = Record<string, unknown>;

class Jar {
  private readonly cookies = new Map<string, string>();
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  take(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0] ?? '';
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      if (/max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(index + 1));
    }
  }
}

const totpFor = (key: string): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

/** `swallowErrors`: collect what the plugin reports instead of failing the test on it. */
function fixture({ swallowErrors = false }: { swallowErrors?: boolean } = {}) {
  const db: Record<string, Row[]> = { account: [], passkey: [], session: [], twoFactor: [], user: [], verification: [] };
  const changes: SecurityChange[] = [];
  const signIns: SignIn[] = [];
  const seen: string[] = [];
  const errors: unknown[] = [];
  const handlers: SecurityAlertsHandlers = {
    changed: (change) => Promise.resolve(void changes.push(change)),
    reportError: (error) => {
      if (!swallowErrors) throw error;
      errors.push(error);
    },
    seen: (input) => Promise.resolve(void seen.push(input.authUserId)),
    signedIn: (signIn) => Promise.resolve(void signIns.push(signIn)),
  };
  let resetToken = '';

  const auth = betterAuth({
    advanced: { disableCSRFCheck: false, disableOriginCheck: false },
    baseURL: apiURL,
    database: memoryAdapter(db),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: ({ token }) => {
        resetToken = token;
        return Promise.resolve();
      },
    },
    plugins: [
      twoFactor({ twoFactorCookieMaxAge: TWO_FACTOR_COOKIE_MAX_AGE_SECONDS }),
      twoFactorOAuthGuard(),
      ...passkeyPlugins({ appName: 'WonderMoney', appUrl: `${appOrigin}/` }),
      securityAlerts(handlers),
      bearer(),
    ],
    rateLimit: { enabled: false },
    secret,
    trustedOrigins: [appOrigin],
  });

  const call = async (jar: Jar, path: string, body?: unknown, userAgent = firefox) => {
    const response = await auth.handler(new Request(`${apiURL}/api/auth${path}`, {
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: jar.header(),
        origin: appOrigin,
        'user-agent': userAgent,
      },
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    jar.take(response);
    return response;
  };

  const signUp = async (email: string): Promise<Jar> => {
    const jar = new Jar();
    expect((await call(jar, '/sign-up/email', { email, name: email, password })).status).toBe(200);
    return jar;
  };
  const signIn = async (email: string, userAgent = firefox) => {
    const jar = new Jar();
    const response = await call(jar, '/sign-in/email', { email, password }, userAgent);
    return { body: await response.json() as Row, jar };
  };
  const userId = (email: string) => String(db['user']?.find((row) => row['email'] === email)?.['id']);
  const totp = async (email: string) => {
    const factor = db['twoFactor']?.find((row) => row['userId'] === userId(email));
    return totpFor(await symmetricDecrypt({ data: String(factor?.['secret']), key: secret }));
  };
  /** Turns two-factor on the way Settings does: enable with the password, then confirm a code. */
  const turnOnTwoFactor = async (jar: Jar, email: string) => {
    expect((await call(jar, '/two-factor/enable', { password })).status).toBe(200);
    expect((await call(jar, '/two-factor/verify-totp', { code: await totp(email) })).status).toBe(200);
  };
  const settled = () => new Promise((resolve) => { setTimeout(resolve, 20); });

  /** Makes the `nth` call (1-based) of an internal adapter method fail, the others go through. */
  const failCall = async (method: 'findCredentialAccount' | 'findVerificationValue', nth: number) => {
    const adapter = (await auth.$context).internalAdapter as unknown as Record<typeof method, (...args: unknown[]) => Promise<unknown>>;
    const original = adapter[method].bind(adapter);
    let calls = 0;
    adapter[method] = (...args: unknown[]) => (++calls === nth ? Promise.reject(new Error('database unavailable')) : original(...args));
  };

  return { auth, call, changes, db, errors, failCall, handlers, resetToken: () => resetToken, seen, settled, signIn, signIns, signUp, totp, turnOnTwoFactor, userId };
}

describe('security alerts from better-auth', () => {
  it('reports a completed sign-in with its session and user agent, never the sign-up\'s own session', async () => {
    const f = fixture();
    await f.signUp('ana@example.test');
    await f.settled();
    expect(f.signIns).toEqual([]);

    const { jar } = await f.signIn('ana@example.test', safari);
    await f.settled();
    expect(f.signIns).toHaveLength(1);
    expect(f.signIns[0]).toMatchObject({ authUserId: f.userId('ana@example.test'), userAgent: safari });
    const session = f.db['session']?.find((row) => row['id'] === f.signIns[0]?.sessionId);
    expect(session?.['userId']).toBe(f.userId('ana@example.test'));
    // The account's other sessions of the last 30 days, expired ones too, count as its devices when
    // they are first recorded; never the new one itself, nor an older one.
    const day = 86_400_000;
    const authUserId = f.userId('ana@example.test');
    f.db['session']?.push(
      { createdAt: new Date(Date.now() - 20 * day), expiresAt: new Date(Date.now() - 13 * day), id: 'expired', token: 'expired', updatedAt: new Date(Date.now() - 20 * day), userAgent: 'okhttp/4.12.0', userId: authUserId },
      { createdAt: new Date(Date.now() - 45 * day), expiresAt: new Date(Date.now() - 38 * day), id: 'old', token: 'old', updatedAt: new Date(Date.now() - 45 * day), userAgent: 'curl/8.7.1', userId: authUserId },
    );
    expect((await f.signIns[0]?.recentSessionUserAgents())?.toSorted()).toEqual([firefox, 'okhttp/4.12.0']);
    expect(jar.header()).toContain('session_token');
  });

  it('reports nothing for a wrong password', async () => {
    const f = fixture();
    await f.signUp('ana@example.test');
    const response = await f.call(new Jar(), '/sign-in/email', { email: 'ana@example.test', password: 'not the password' });
    await f.settled();
    expect(response.status).toBe(401);
    expect(f.signIns).toEqual([]);
  });

  it('turns two-factor on and off once each, and counts a two-factor sign-in only once its code is in', async () => {
    const f = fixture();
    const jar = await f.signUp('bea@example.test');
    await f.turnOnTwoFactor(jar, 'bea@example.test');
    await f.settled();
    // Confirming the code re-issues this browser's session: that is not a sign-in.
    expect(f.signIns).toEqual([]);
    expect(f.changes.map((change) => change.event)).toEqual(['two_factor_enabled']);
    expect(f.changes[0]).toMatchObject({ authUserId: f.userId('bea@example.test'), userAgent: firefox });

    const pending = await f.signIn('bea@example.test', safari);
    expect(pending.body).toMatchObject({ twoFactorRedirect: true });
    await f.settled();
    expect(f.signIns).toEqual([]);
    expect((await f.call(pending.jar, '/two-factor/verify-totp', { code: await f.totp('bea@example.test') }, safari)).status).toBe(200);
    await f.settled();
    expect(f.signIns).toHaveLength(1);
    expect(f.signIns[0]).toMatchObject({ authUserId: f.userId('bea@example.test'), userAgent: safari });

    expect((await f.call(pending.jar, '/two-factor/disable', { password }, safari)).status).toBe(200);
    await f.settled();
    expect(f.changes.map((change) => change.event)).toEqual(['two_factor_enabled', 'two_factor_disabled']);
    expect(f.changes[1]).toMatchObject({ authUserId: f.userId('bea@example.test'), userAgent: safari });
    expect(f.signIns).toHaveLength(1);
  });

  it('reports turning two-factor off only when it was on', async () => {
    const f = fixture();
    const jar = await f.signUp('bia@example.test');
    expect((await f.call(jar, '/two-factor/disable', { password })).status).toBe(200);
    await f.settled();
    expect(f.changes).toEqual([]);
  });

  it('reports a password change, keyed by the time the password was written', async () => {
    const f = fixture();
    const jar = await f.signUp('caio@example.test');
    const refused = await f.call(jar, '/change-password', { currentPassword: 'wrong', newPassword: 'a whole new passphrase' });
    expect(refused.status).toBe(400);
    expect((await f.call(jar, '/change-password', { currentPassword: password, newPassword: 'a whole new passphrase' })).status).toBe(200);
    await f.settled();

    const credential = f.db['account']?.find((row) => row['userId'] === f.userId('caio@example.test') && row['providerId'] === 'credential');
    expect(f.changes).toEqual([expect.objectContaining({
      authUserId: f.userId('caio@example.test'),
      event: 'password_changed',
      eventKey: String(new Date(credential?.['updatedAt'] as Date).getTime()),
    })]);
  });

  it('reports a password reset as a change, or as a password added when the account had none', async () => {
    const f = fixture();
    await f.signUp('dora@example.test');
    // An account that only ever signed in with Google: a user without a credential account.
    f.db['user']?.push({ createdAt: new Date(), email: 'eli@example.test', emailVerified: true, id: 'google-only-user', name: 'Eli', twoFactorEnabled: false, updatedAt: new Date() });

    for (const email of ['dora@example.test', 'eli@example.test']) {
      expect((await f.call(new Jar(), '/request-password-reset', { email, redirectTo: `${appOrigin}/reset` })).status).toBe(200);
      expect((await f.call(new Jar(), '/reset-password', { newPassword: 'a brand new passphrase', token: f.resetToken() })).status).toBe(200);
    }
    await f.settled();

    expect(f.changes.map(({ authUserId, event }) => ({ authUserId, event }))).toEqual([
      { authUserId: f.userId('dora@example.test'), event: 'password_changed' },
      { authUserId: 'google-only-user', event: 'password_set' },
    ]);
  });

  it('reports a passkey added and removed, keyed by the passkey', async () => {
    const f = fixture();
    const jar = await f.signUp('fia@example.test');
    const authenticator = softAuthenticator({ origin: appOrigin });
    const options = await (await f.call(jar, '/passkey/generate-register-options')).json() as RegistrationOptions;
    const registered = await f.call(jar, '/passkey/verify-registration', { response: authenticator.register(options) });
    expect(registered.status).toBe(200);
    const { id } = await registered.json() as { id: string };
    expect((await f.call(jar, '/passkey/delete-passkey', { id })).status).toBe(200);
    await f.settled();

    expect(f.changes.map(({ authUserId, event, eventKey }) => ({ authUserId, event, eventKey }))).toEqual([
      { authUserId: f.userId('fia@example.test'), event: 'passkey_added', eventKey: id },
      { authUserId: f.userId('fia@example.test'), event: 'passkey_removed', eventKey: id },
    ]);
  });

  it('lets a sign-in, a password change and a reset through unchanged when a lookup or a handler fails, and reports it', async () => {
    const f = fixture({ swallowErrors: true });
    f.handlers.signedIn = () => Promise.reject(new Error('mail server down'));
    const jar = await f.signUp('hal@example.test');
    expect((await f.signIn('hal@example.test')).jar.header()).toContain('session_token');

    // The endpoint reads the password first; the second read is the hook's, in the background.
    await f.failCall('findCredentialAccount', 2);
    expect((await f.call(jar, '/change-password', { currentPassword: password, newPassword: 'a whole new passphrase' })).status).toBe(200);
    await f.settled();
    expect(f.changes).toEqual([]);

    // A reset whose "had a password?" lookup fails still goes ahead, and reads as a change.
    f.db['user']?.push({ createdAt: new Date(), email: 'ivo@example.test', emailVerified: true, id: 'google-only-ivo', name: 'Ivo', twoFactorEnabled: false, updatedAt: new Date() });
    expect((await f.call(new Jar(), '/request-password-reset', { email: 'ivo@example.test', redirectTo: `${appOrigin}/reset` })).status).toBe(200);
    await f.failCall('findCredentialAccount', 1);
    expect((await f.call(new Jar(), '/reset-password', { newPassword: 'a brand new passphrase', token: f.resetToken() })).status).toBe(200);

    // A reset whose own lookup of the person fails still goes ahead, with no email.
    expect((await f.call(new Jar(), '/request-password-reset', { email: 'hal@example.test', redirectTo: `${appOrigin}/reset` })).status).toBe(200);
    await f.failCall('findVerificationValue', 1);
    expect((await f.call(new Jar(), '/reset-password', { newPassword: 'yet another passphrase', token: f.resetToken() })).status).toBe(200);
    expect((await f.call(new Jar(), '/sign-in/email', { email: 'hal@example.test', password: 'yet another passphrase' })).status).toBe(200);
    await f.settled();

    expect(f.changes.map(({ authUserId, event }) => ({ authUserId, event }))).toEqual([{ authUserId: 'google-only-ivo', event: 'password_changed' }]);
    expect(f.errors.map((error) => (error as Error).message)).toEqual([
      'mail server down',
      'database unavailable',
      'database unavailable',
      'database unavailable',
      'mail server down',
    ]);
  });

  it('marks nothing when a refresh races the session\'s deletion', async () => {
    const f = fixture();
    await f.signUp('ida@example.test');
    const context = await f.auth.$context;
    const session = await context.internalAdapter.createSession(f.userId('ida@example.test'), false);
    await context.internalAdapter.deleteSession(session.token);
    await expect(context.internalAdapter.updateSession(session.token, { expiresAt: new Date(Date.now() + 86_400_000) })).resolves.toBeNull();
    await f.settled();
    expect(f.seen).toEqual([]);
  });

  it('counts a session made outside any endpoint (the mobile app\'s QR pairing) as a sign-in, and a refresh as the device seen', async () => {
    const f = fixture();
    await f.signUp('gil@example.test');
    const context = await f.auth.$context;
    const paired = await context.internalAdapter.createSession(f.userId('gil@example.test'), false, { userAgent: 'WonderMoney/1.19.0 (ios)' });
    await context.internalAdapter.updateSession(paired.token, { expiresAt: new Date(Date.now() + 86_400_000) });
    await f.settled();

    expect(f.signIns).toEqual([expect.objectContaining({ authUserId: f.userId('gil@example.test'), sessionId: paired.id, userAgent: 'WonderMoney/1.19.0 (ios)' })]);
    expect(f.seen).toEqual([f.userId('gil@example.test')]);
  });
});
