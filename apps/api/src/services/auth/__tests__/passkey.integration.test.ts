import { createHmac } from 'node:crypto';

import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { symmetricEncrypt } from 'better-auth/crypto';
import { bearer, twoFactor } from 'better-auth/plugins';
import { beforeEach, describe, expect, it } from 'vitest';

import { androidApkKeyHashOrigin, androidCertFingerprints, passkeyOrigins, passkeyPlugins, passkeyRelyingParty, type PasskeyStepUpSession } from '../passkey';
import { resetTotpStepUpFailures } from '../totp-step-up';
import { TWO_FACTOR_COOKIE_MAX_AGE_SECONDS, twoFactorOAuthGuard } from '../two-factor-oauth-guard';

import { type AuthenticationOptions, type RegistrationOptions, softAuthenticator } from './__helpers__/soft-authenticator';

/*
 * The real better-auth HTTP pipeline with this instance's passkey plugins, on the memory
 * adapter. WebAuthn is simulated by a software authenticator (`__helpers__/soft-authenticator`)
 * that signs real ES256 assertions; `@simplewebauthn/server` verifies them unmodified. The API
 * lives on its own hostname and the web app on another, as on a two-hostname deploy, so the
 * relying party has to be the web app.
 */

const secret = 'passkey-integration-secret-at-least-thirty-two-chars';
const apiURL = 'https://api.money.example.test';
const appOrigin = 'https://money.example.test';
const password = 'correct horse battery staple';
// A made-up signing certificate for the Android app, as `keytool` prints one.
const androidFingerprint = Array.from({ length: 32 }, (_, index) => (index * 7 + 16).toString(16).toUpperCase().padStart(2, '0')).join(':');
const totpSecret = 'passkey-test-totp-secret';

type Row = Record<string, unknown>;

// Documentation addresses (RFC 5737), as the API stamps the client's into `x-wondermoney-client-ip`.
const clientIp = '192.0.2.10';

/** The authenticator's code `steps` periods of 30 s from now. */
const totp = (steps = 0): string => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
  const digest = createHmac('sha1', totpSecret).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

/** A browser's cookie jar, enough for one origin. */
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

function fixture({ androidCertFingerprints: fingerprints = [] }: { androidCertFingerprints?: string[] } = {}) {
  const db: Record<string, Row[]> = { account: [], passkey: [], session: [], twoFactor: [], user: [], verification: [] };
  const auth = betterAuth({
    // Better Auth turns these off under NODE_ENV=test; keep the production checks on.
    advanced: { disableCSRFCheck: false, disableOriginCheck: false },
    baseURL: apiURL,
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    plugins: [
      twoFactor({ twoFactorCookieMaxAge: TWO_FACTOR_COOKIE_MAX_AGE_SECONDS }),
      twoFactorOAuthGuard(),
      ...passkeyPlugins({
        androidCertFingerprints: fingerprints,
        appName: 'WonderMoney',
        appUrl: `${appOrigin}/`,
        stepUp: {
          getSession: (headers): Promise<null | PasskeyStepUpSession> => auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } }),
          verifyTotp: async (headers, code): Promise<void> => {
            await auth.api.verifyTOTP({ body: { code }, headers });
          },
        },
      }),
      bearer(),
    ],
    rateLimit: { enabled: false },
    secret,
    trustedOrigins: [appOrigin],
  });

  /** A request from the web app's page, carrying `jar`'s cookies and keeping what comes back. */
  const call = async (jar: Jar, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await auth.handler(new Request(`${apiURL}/api/auth${path}`, {
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: jar.header(),
        origin: appOrigin,
        'x-wondermoney-client-ip': clientIp,
        ...headers,
      },
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    jar.take(response);
    return response;
  };

  const signUp = async (email: string): Promise<Jar> => {
    const jar = new Jar();
    const response = await call(jar, '/sign-up/email', { email, name: email, password });
    expect(response.status).toBe(200);
    return jar;
  };

  const signInWithPassword = async (email: string) => {
    const jar = new Jar();
    const response = await call(jar, '/sign-in/email', { email, password });
    return { body: await response.json() as Row, jar, response };
  };

  const sessionUser = async (jar: Jar): Promise<null | string> => {
    const body = await (await call(jar, '/get-session')).json() as null | { user: { email: string } };
    return body?.user.email ?? null;
  };

  /**
   * Both registration requests, as the web and mobile apps send them: `headers` (the
   * authenticator code) on the options request only. `origin` is where the ceremony runs: the
   * web app's page by default.
   */
  const registerPasskey = async (jar: Jar, { headers = {}, name, origin = appOrigin }: { headers?: Record<string, string>; name?: string; origin?: string } = {}) => {
    const authenticator = softAuthenticator({ origin });
    const optionsResponse = await call(jar, '/passkey/generate-register-options', undefined, headers);
    if (!optionsResponse.ok) return { authenticator, options: optionsResponse, verification: null };
    const options = await optionsResponse.json() as RegistrationOptions;
    const verification = await call(jar, '/passkey/verify-registration', { name, response: authenticator.register(options) });
    return { authenticator, options: optionsResponse, verification };
  };

  /** `origin` is where the ceremony runs: the web app's page by default, or the Android app's. */
  const addPasskey = async (jar: Jar, name?: string, origin = appOrigin) => {
    const { authenticator, verification } = await registerPasskey(jar, { name, origin });
    expect(verification?.status).toBe(200);
    return { authenticator, passkey: await verification?.json() as Row & { id: string } };
  };

  /** A passkey sign-in from a browser with no session, as the login page does it. */
  const signInWithPasskey = async (
    authenticator: ReturnType<typeof softAuthenticator>,
    overrides?: { origin?: string; userVerified?: boolean },
  ) => {
    const jar = new Jar();
    const options = await (await call(jar, '/passkey/generate-authenticate-options')).json() as AuthenticationOptions;
    const response = await call(jar, '/passkey/verify-authentication', { response: authenticator.assert(options, overrides) });
    return { jar, options, response };
  };

  const enableTotp = async (email: string): Promise<void> => {
    const user = db['user']?.find((row) => row['email'] === email);
    if (!user) throw new Error(`No user ${email}`);
    user['twoFactorEnabled'] = true;
    db['twoFactor']?.push({
      backupCodes: await symmetricEncrypt({ data: JSON.stringify(['abcde-fghij']), key: secret }),
      id: `factor-${String(user['id'])}`,
      secret: await symmetricEncrypt({ data: totpSecret, key: secret }),
      userId: user['id'],
      verified: true,
    });
  };

  return { addPasskey, call, db, enableTotp, registerPasskey, sessionUser, signInWithPasskey, signInWithPassword, signUp };
}

/** A 403's or 429's machine-readable code. */
const errorCode = async (response: null | Response): Promise<unknown> => ((await response?.clone().json()) as null | { code?: unknown })?.code;

describe('passkey relying party', () => {
  it('is the web app: its hostname as the RP ID and its origin as the only origin', () => {
    expect(passkeyRelyingParty('https://money.example.com')).toEqual({ origin: 'https://money.example.com', rpID: 'money.example.com' });
    // One hostname for both (the proxy routes /v1 and /api/auth to the API): the same answer.
    expect(passkeyRelyingParty('https://money.example.com/')).toEqual({ origin: 'https://money.example.com', rpID: 'money.example.com' });
    expect(passkeyRelyingParty('http://localhost:3000')).toEqual({ origin: 'http://localhost:3000', rpID: 'localhost' });
    expect(passkeyRelyingParty('https://example.com:8443/money')).toEqual({ origin: 'https://example.com:8443', rpID: 'example.com' });
  });
});

describe('passkey origins for the mobile app', () => {
  it('reads the Android signing certificates as keytool prints them, or as bare hex, and drops anything else', () => {
    const bare = androidFingerprint.replaceAll(':', '');
    expect(androidCertFingerprints(undefined)).toEqual([]);
    expect(androidCertFingerprints('')).toEqual([]);
    expect(androidCertFingerprints(` ${androidFingerprint.toLowerCase()} , ${bare}, not-a-fingerprint, AB:CD`)).toEqual([bare]);
    expect(androidCertFingerprints(`${bare},${'0'.repeat(64)}`)).toEqual([bare, '0'.repeat(64)]);
  });

  it('turns a certificate fingerprint into the origin Android reports: its unpadded base64url', () => {
    expect(androidApkKeyHashOrigin('AA'.repeat(32))).toBe(`android:apk-key-hash:${'q'.repeat(42)}o`);
  });

  it('accepts the web app\'s origin, plus one per Android certificate', () => {
    expect(passkeyOrigins('https://money.example.com/')).toEqual(['https://money.example.com']);
    expect(passkeyOrigins('https://money.example.com', ['AA'.repeat(32)])).toEqual([
      'https://money.example.com',
      `android:apk-key-hash:${'q'.repeat(42)}o`,
    ]);
  });
});

describe('passkeys: real Better Auth pipeline with a software authenticator', () => {
  it('registers a passkey for the web app, lists it with its dates, and signs in with it', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');

    const options = await (await f.call(jar, '/passkey/generate-register-options')).json() as RegistrationOptions;
    expect(options.rp.id).toBe('money.example.test');

    const { authenticator, passkey } = await f.addPasskey(jar, 'Laptop');
    expect(passkey).toMatchObject({ name: 'Laptop' });

    const listed = await (await f.call(jar, '/passkey/list-user-passkeys')).json() as Row[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ credentialID: authenticator.credentialId, name: 'Laptop' });
    expect(listed[0]?.['createdAt']).toBeTruthy();
    expect(listed[0]?.['lastUsedAt'] ?? null).toBeNull();

    const signIn = await f.signInWithPasskey(authenticator);
    expect(signIn.response.status).toBe(200);
    expect(await f.sessionUser(signIn.jar)).toBe('ana@example.test');

    const [afterSignIn] = await (await f.call(jar, '/passkey/list-user-passkeys')).json() as Row[];
    expect(new Date(String(afterSignIn?.['lastUsedAt'])).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('needs a signed-in session to add a passkey', async () => {
    const f = fixture();
    const response = await f.call(new Jar(), '/passkey/generate-register-options');
    expect(response.status).toBe(401);
  });

  it('refuses an assertion made on another origin, such as a phishing page', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');
    const { authenticator } = await f.addPasskey(jar);

    const { jar: attacker, response } = await f.signInWithPasskey(authenticator, { origin: 'https://money-example.test' });
    expect(response.status).toBe(400);
    expect(await f.sessionUser(attacker)).toBeNull();
  });

  it('refuses an assertion without user verification', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');
    const { authenticator } = await f.addPasskey(jar);

    const { jar: browser, response } = await f.signInWithPasskey(authenticator, { userVerified: false });
    expect(response.status).toBe(400);
    expect(await f.sessionUser(browser)).toBeNull();
  });

  it('keeps password sign-in working for a user with a passkey', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');
    await f.addPasskey(jar);

    const { jar: browser, response } = await f.signInWithPassword('ana@example.test');
    expect(response.status).toBe(200);
    expect(await f.sessionUser(browser)).toBe('ana@example.test');
  });

  it('gives a two-factor user a full session from a passkey, while a password still needs the code', async () => {
    const f = fixture();
    const jar = await f.signUp('bea@example.test');
    const { authenticator } = await f.addPasskey(jar);
    await f.enableTotp('bea@example.test');

    const passkeySignIn = await f.signInWithPasskey(authenticator);
    expect(passkeySignIn.response.status).toBe(200);
    expect(await passkeySignIn.response.json()).not.toHaveProperty('twoFactorRedirect');
    expect(await f.sessionUser(passkeySignIn.jar)).toBe('bea@example.test');

    const passwordSignIn = await f.signInWithPassword('bea@example.test');
    expect(passwordSignIn.body).toMatchObject({ twoFactorRedirect: true });
    expect(await f.sessionUser(passwordSignIn.jar)).toBeNull();
    const verified = await f.call(passwordSignIn.jar, '/two-factor/verify-totp', { code: totp() });
    expect(verified.status).toBe(200);
    expect(await f.sessionUser(passwordSignIn.jar)).toBe('bea@example.test');
  });

  it('renames and deletes the user\'s own passkey, and a deleted passkey no longer signs in', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');
    const { authenticator, passkey } = await f.addPasskey(jar, 'Laptop');

    const renamed = await f.call(jar, '/passkey/update-passkey', { id: passkey.id, name: 'Work laptop' });
    expect(renamed.status).toBe(200);
    expect(f.db['passkey']?.[0]).toMatchObject({ name: 'Work laptop' });

    const deleted = await f.call(jar, '/passkey/delete-passkey', { id: passkey.id });
    expect(deleted.status).toBe(200);
    expect(f.db['passkey']).toHaveLength(0);

    const { jar: browser, response } = await f.signInWithPasskey(authenticator);
    expect(response.status).toBe(401);
    expect(await f.sessionUser(browser)).toBeNull();
  });

  it('answers 404 to another user renaming or deleting a passkey, and leaves it alone', async () => {
    const f = fixture();
    const owner = await f.signUp('ana@example.test');
    const { passkey } = await f.addPasskey(owner, 'Laptop');
    const other = await f.signUp('bea@example.test');

    const rename = await f.call(other, '/passkey/update-passkey', { id: passkey.id, name: 'Mine now' });
    const remove = await f.call(other, '/passkey/delete-passkey', { id: passkey.id });
    const missing = await f.call(other, '/passkey/delete-passkey', { id: 'no-such-passkey' });

    expect([rename.status, remove.status, missing.status]).toEqual([404, 404, 404]);
    expect(f.db['passkey']).toEqual([expect.objectContaining({ id: passkey.id, name: 'Laptop' })]);
    expect(await (await f.call(other, '/passkey/list-user-passkeys')).json()).toEqual([]);
  });

  it('accepts the Android app\'s assertions only when its signing certificate is configured', async () => {
    const androidOrigin = androidApkKeyHashOrigin(androidCertFingerprints(androidFingerprint)[0] ?? '');

    const without = fixture();
    const ana = await without.signUp('ana@example.test');
    const { authenticator: webOnly } = await without.addPasskey(ana);
    const refused = await without.signInWithPasskey(webOnly, { origin: androidOrigin });
    expect(refused.response.status).toBe(400);
    expect(await without.sessionUser(refused.jar)).toBeNull();

    const f = fixture({ androidCertFingerprints: androidCertFingerprints(androidFingerprint) });
    const bea = await f.signUp('bea@example.test');
    // A passkey added on the web (and synced to the phone) signs in from the app…
    const { authenticator: synced } = await f.addPasskey(bea);
    const fromApp = await f.signInWithPasskey(synced, { origin: androidOrigin });
    expect(fromApp.response.status).toBe(200);
    expect(await f.sessionUser(fromApp.jar)).toBe('bea@example.test');

    // …and one added in the app signs in on the web: one relying party for both.
    const { authenticator: madeInApp } = await f.addPasskey(bea, 'Phone', androidOrigin);
    const onWeb = await f.signInWithPasskey(madeInApp, { origin: appOrigin });
    expect(onWeb.response.status).toBe(200);
    expect(await f.sessionUser(onWeb.jar)).toBe('bea@example.test');

    // Another app's certificate is still refused.
    const otherApp = await f.signInWithPasskey(synced, { origin: androidApkKeyHashOrigin('0'.repeat(64)) });
    expect(otherApp.response.status).toBe(400);
  });

  it('does not let a personal API token list or delete passkeys', async () => {
    const f = fixture();
    const owner = await f.signUp('ana@example.test');
    const { passkey } = await f.addPasskey(owner);
    const token = { authorization: 'Bearer wm_pat_0123456789abcdef0123456789abcdef', cookie: '' };

    const list = await f.call(new Jar(), '/passkey/list-user-passkeys', undefined, token);
    const remove = await f.call(new Jar(), '/passkey/delete-passkey', { id: passkey.id }, token);

    expect([list.status, remove.status]).toEqual([401, 401]);
    expect(f.db['passkey']).toHaveLength(1);
  });
});

describe('adding a passkey to a two-factor account', () => {
  beforeEach(async () => {
    await resetTotpStepUpFailures();
  });

  /** A two-factor account's full, fresh session (as after password + code), in a cookie jar. */
  const twoFactorSession = async (f: ReturnType<typeof fixture>, email = 'bea@example.test') => {
    const jar = await f.signUp(email);
    await f.enableTotp(email);
    return jar;
  };

  /** Registration options, fetched while the account had no two-factor yet: no step-up recorded. */
  const optionsBeforeTwoFactor = async (f: ReturnType<typeof fixture>, email = 'bea@example.test') => {
    const jar = await f.signUp(email);
    const options = await f.call(jar, '/passkey/generate-register-options');
    expect(options.status).toBe(200);
    await f.enableTotp(email);
    return { jar, options: await options.json() as RegistrationOptions };
  };

  it('refuses the options request without the authenticator code', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);

    const withoutCode = await f.call(jar, '/passkey/generate-register-options');
    expect(withoutCode.status).toBe(403);
    expect(await errorCode(withoutCode)).toBe('totp_required');
  });

  it('refuses the verification without a step-up passed on the options request, and stores nothing', async () => {
    const f = fixture();
    const { jar, options } = await optionsBeforeTwoFactor(f);
    const registration = softAuthenticator({ origin: appOrigin }).register(options);

    const verification = await f.call(jar, '/passkey/verify-registration', { response: registration });
    expect(verification.status).toBe(403);
    expect(await errorCode(verification)).toBe('totp_required');
    // A code on the verification itself does not stand in for the step-up.
    const withCode = await f.call(jar, '/passkey/verify-registration', { response: registration }, { 'x-totp-code': totp() });
    expect(withCode.status).toBe(403);
    expect(f.db['passkey']).toEqual([]);
  });

  it('refuses a session in a bearer token without the code too', async () => {
    const f = fixture();
    await twoFactorSession(f);
    const signIn = await f.signInWithPassword('bea@example.test');
    const verified = await f.call(signIn.jar, '/two-factor/verify-totp', { code: totp() });
    const token = verified.headers.get('set-auth-token');
    expect(token).toBeTruthy();

    const bearer = { authorization: `Bearer ${String(token)}` };
    const response = await f.call(new Jar(), '/passkey/generate-register-options', undefined, bearer);
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('totp_required');

    const withCode = await f.call(new Jar(), '/passkey/generate-register-options', undefined, { ...bearer, 'x-totp-code': totp() });
    expect(withCode.status).toBe(200);
  });

  it('refuses a wrong code with invalid_totp', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);

    const { options } = await f.registerPasskey(jar, { headers: { 'x-totp-code': totp(10) } });
    expect(options.status).toBe(403);
    expect(await errorCode(options)).toBe('invalid_totp');
    expect(f.db['passkey']).toEqual([]);
  });

  it('adds the passkey with the code on the options request only, and it then signs in', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);

    const { authenticator, verification } = await f.registerPasskey(jar, { headers: { 'x-totp-code': totp() }, name: 'Laptop' });
    expect(verification?.status).toBe(200);
    expect(f.db['passkey']).toEqual([expect.objectContaining({ name: 'Laptop' })]);

    const signIn = await f.signInWithPasskey(authenticator);
    expect(signIn.response.status).toBe(200);
    expect(await f.sessionUser(signIn.jar)).toBe('bea@example.test');
  });

  it('lets one passed step-up finish one registration only', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);
    const options = await f.call(jar, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp() });
    const challenge = await options.json() as RegistrationOptions;

    const first = await f.call(jar, '/passkey/verify-registration', { response: softAuthenticator({ origin: appOrigin }).register(challenge) });
    expect(first.status).toBe(200);
    const second = await f.call(jar, '/passkey/verify-registration', { response: softAuthenticator({ origin: appOrigin }).register(challenge) });
    expect(second.status).toBe(403);
    expect(await errorCode(second)).toBe('totp_required');
    expect(f.db['passkey']).toHaveLength(1);
  });

  it('refuses the verification once the passed step-up has expired', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);
    const options = await f.call(jar, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp() });
    const challenge = await options.json() as RegistrationOptions;
    for (const row of f.db['verification'] ?? []) {
      if (String(row['identifier']).startsWith('passkey-registration-step-up:')) row['expiresAt'] = new Date(Date.now() - 1000);
    }

    const verification = await f.call(jar, '/passkey/verify-registration', { response: softAuthenticator({ origin: appOrigin }).register(challenge) });
    expect(verification.status).toBe(403);
    expect(await errorCode(verification)).toBe('totp_required');
    expect(f.db['passkey']).toEqual([]);
  });

  it('does not let one session finish a registration with another session\'s step-up', async () => {
    const f = fixture();
    const first = await f.signUp('bea@example.test');
    const second = await f.signInWithPassword('bea@example.test');
    // The second session's challenge, from before two-factor: no step-up recorded for it.
    const options = await f.call(second.jar, '/passkey/generate-register-options');
    expect(options.status).toBe(200);
    const challenge = await options.json() as RegistrationOptions;
    await f.enableTotp('bea@example.test');
    expect((await f.call(first, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp() })).status).toBe(200);

    const verification = await f.call(second.jar, '/passkey/verify-registration', { response: softAuthenticator({ origin: appOrigin }).register(challenge) });
    expect(verification.status).toBe(403);
    expect(await errorCode(verification)).toBe('totp_required');
    expect(f.db['passkey']).toEqual([]);
  });

  it('records no step-up when the options request itself fails', async () => {
    const f = fixture();
    // A challenge from before two-factor, so only a recorded step-up could let it through.
    const { jar, options } = await optionsBeforeTwoFactor(f);

    const refused = await f.call(jar, '/passkey/generate-register-options?authenticatorAttachment=nonsense', undefined, { 'x-totp-code': totp() });
    expect(refused.status).toBe(400);
    expect((f.db['verification'] ?? []).filter((row) => String(row['identifier']).startsWith('passkey-registration-step-up:'))).toEqual([]);

    const verification = await f.call(jar, '/passkey/verify-registration', { response: softAuthenticator({ origin: appOrigin }).register(options) });
    expect(verification.status).toBe(403);
    expect(await errorCode(verification)).toBe('totp_required');
    expect(f.db['passkey']).toEqual([]);
  });

  it('lets only one of two concurrent verifications use a passed step-up', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);
    const options = await f.call(jar, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp() });
    const challenge = await options.json() as RegistrationOptions;

    const responses = await Promise.all([0, 1].map(() => f.call(jar, '/passkey/verify-registration', {
      response: softAuthenticator({ origin: appOrigin }).register(challenge),
    })));

    expect(responses.map((response) => response.status).toSorted()).toEqual([200, 403]);
    expect(f.db['passkey']).toHaveLength(1);
  });

  it('counts wrong codes against the step-up budget, then answers 429 even to the right code', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await f.call(jar, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp(10) });
      expect(wrong.status).toBe(403);
    }

    const refused = await f.call(jar, '/passkey/generate-register-options', undefined, { 'x-totp-code': totp() });
    expect(refused.status).toBe(429);
    expect(await refused.clone().json()).toMatchObject({ code: 'RATE_LIMITED', family: 'sensitiveTotpFailure' });
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);

    // Someone else's budget is their own.
    const other = await twoFactorSession(f, 'cara@example.test');
    const { verification } = await f.registerPasskey(other, { headers: { 'x-totp-code': totp() } });
    expect(verification?.status).toBe(200);
  });

  it('keeps a per-address budget for each client address header, not one shared bucket', async () => {
    const f = fixture();
    const fromAddress = (address: string) => ({ 'x-wondermoney-client-ip': address });
    // Six people, five wrong codes each, from one address: its budget of 30 is spent.
    for (let person = 0; person < 6; person += 1) {
      const jar = await twoFactorSession(f, `person${person}@example.test`);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const wrong = await f.call(jar, '/passkey/generate-register-options', undefined, { ...fromAddress('192.0.2.10'), 'x-totp-code': totp(10) });
        expect(wrong.status).toBe(403);
      }
    }

    const next = await twoFactorSession(f, 'next@example.test');
    const sameAddress = await f.call(next, '/passkey/generate-register-options', undefined, { ...fromAddress('192.0.2.10'), 'x-totp-code': totp() });
    expect(sameAddress.status).toBe(429);
    expect(await sameAddress.clone().json()).toMatchObject({ family: 'sensitiveTotpFailureIp' });
    const otherAddress = await f.call(next, '/passkey/generate-register-options', undefined, { ...fromAddress('198.51.100.7'), 'x-totp-code': totp() });
    expect(otherAddress.status).toBe(200);
  });

  it('leaves a session too old to add a passkey to the plugin, before asking for a code', async () => {
    const f = fixture();
    const jar = await twoFactorSession(f);
    for (const session of f.db['session'] ?? []) session['createdAt'] = new Date(Date.now() - 25 * 60 * 60 * 1000);

    const response = await f.call(jar, '/passkey/generate-register-options');
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('SESSION_NOT_FRESH');
  });

  it('still adds a passkey without a code for an account without two-factor', async () => {
    const f = fixture();
    const jar = await f.signUp('ana@example.test');

    const { verification } = await f.registerPasskey(jar);
    expect(verification?.status).toBe(200);
    expect(f.db['passkey']).toHaveLength(1);
  });
});
