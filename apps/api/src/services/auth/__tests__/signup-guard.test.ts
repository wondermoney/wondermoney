import * as Sentry from '@sentry/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SIGNUP_GUARD_OFF, type SignupGuardConfiguration } from '@config/signup-guard';
import {
  issueAttestationChallenge,
  type PlatformVerifiers,
  type VerificationStore,
  verifyAttestationSubmission,
} from '@service/auth/signup-attestation';
import { logSignupGuardSettings, signupGuard, type SignupGuardContext } from '@service/auth/signup-guard';

vi.mock('@sentry/node', () => ({ addBreadcrumb: vi.fn(), captureMessage: vi.fn() }));

/*
 * The sign-up check as better-auth runs it: `onRequest` on the incoming request, before the
 * endpoint. A response means refused; nothing means the sign-up goes on. reCAPTCHA is better-auth's
 * own captcha plugin, talking to a stubbed `siteverify`.
 */

function memoryStore(): VerificationStore {
  const rows = new Map<string, { expiresAt: Date; value: string }>();
  return {
    consumeVerificationValue: (identifier) => {
      const row = rows.get(identifier);
      rows.delete(identifier);
      return Promise.resolve(row && row.expiresAt.getTime() > Date.now() ? { value: row.value } : null);
    },
    createVerificationValue: ({ expiresAt, identifier, value }) => {
      rows.set(identifier, { expiresAt, value });
      return Promise.resolve();
    },
  };
}

const RECAPTCHA_ON: SignupGuardConfiguration = { ...SIGNUP_GUARD_OFF, recaptcha: { allowedHostnames: [], secretKey: 'recaptcha-secret' } };
const EMAIL = 'ana@example.test';
const passingVerifiers: PlatformVerifiers = { android: () => Promise.resolve({ ok: true }), ios: () => Promise.resolve({ ok: true }) };

/** Google's siteverify answer for any token: a v3 verdict with this score and action. */
function signUpRequest({ email = EMAIL, headers = {}, path = '/api/auth/sign-up/email' }: { email?: string; headers?: Record<string, string>; path?: string } = {}): Request {
  return new Request(`https://api.example.test${path}`, {
    body: JSON.stringify({ email, name: 'ana', password: 'correct horse battery staple' }),
    headers: { 'content-type': 'application/json', ...headers },
    method: 'POST',
  });
}

function siteverifyAnswers(verdict: { action?: string; hostname?: string; score?: number; success?: boolean }) {
  const fetchMock = vi.fn((_url: string | URL, _init?: RequestInit) => Promise.resolve(new Response(
    JSON.stringify({ action: 'signup', challenge_ts: new Date().toISOString(), hostname: 'app.example.test', score: 0.9, success: true, ...verdict }),
    { headers: { 'content-type': 'application/json' } },
  )));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const BROWSER = { origin: 'https://app.example.test' };
const APP = { 'expo-origin': 'wondermoney://' };

describe('sign-up guard', () => {
  let store: VerificationStore;
  let context: SignupGuardContext & { baseURL: string; logger: { error: () => void } };

  beforeEach(() => {
    store = memoryStore();
    context = { baseURL: 'https://api.example.test/api/auth', internalAdapter: store, logger: { error: vi.fn() }, options: { basePath: '/api/auth' } };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(Sentry.captureMessage).mockClear();
  });

  /** The server-wide hourly count every API process shares, as the database keeps it. */
  const sharedHourlyCount = () => {
    const count = { value: 0 };
    return { count, countUnattestedAppSignup: () => Promise.resolve(++count.value) };
  };

  const run = async (plugin: ReturnType<typeof signupGuard>, request: Request) => {
    const result = await plugin.onRequest?.(request, context as unknown as Parameters<NonNullable<typeof plugin.onRequest>>[1]) as undefined | { response: Response };
    return result?.response ?? null;
  };
  const guard = (config: SignupGuardConfiguration, options: Partial<Parameters<typeof signupGuard>[0]> = {}) =>
    signupGuard({ config, recaptchaHostnames: ['app.example.test'], verifiers: passingVerifiers, ...sharedHourlyCount(), ...options });
  const check = (config: SignupGuardConfiguration, request: Request, verifiers = passingVerifiers) => run(guard(config, { verifiers }), request);

  /** A token the app earned for `email` by attesting a challenge. */
  async function attestationToken(email = EMAIL): Promise<string> {
    const { challenge } = await issueAttestationChallenge(store, 'ios');
    const outcome = await verifyAttestationSubmission(store, passingVerifiers, { attestation: 'b2s=', challenge, email, keyId: 'a2V5', platform: 'ios' });
    if (!outcome.ok) throw new Error('attestation failed');
    return outcome.token;
  }

  describe('with nothing configured', () => {
    it('lets every sign-up through as before, web or app, with or without a token', async () => {
      const fetchMock = siteverifyAnswers({ success: false });

      expect(await check(SIGNUP_GUARD_OFF, signUpRequest({ headers: BROWSER }))).toBeNull();
      expect(await check(SIGNUP_GUARD_OFF, signUpRequest({ headers: APP }))).toBeNull();
      expect(await check(SIGNUP_GUARD_OFF, signUpRequest())).toBeNull();
      expect(await check(SIGNUP_GUARD_OFF, signUpRequest({ headers: { ...BROWSER, 'x-captcha-response': 'junk' } }))).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('with reCAPTCHA on', () => {
    it('admits a web sign-up whose token Google verifies with a good score for the signup action', async () => {
      const fetchMock = siteverifyAnswers({ score: 0.9 });

      expect(await check(RECAPTCHA_ON, signUpRequest({ headers: { ...BROWSER, 'x-captcha-response': 'token-1' } }))).toBeNull();
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(String(url)).toBe('https://www.google.com/recaptcha/api/siteverify');
      expect(new URLSearchParams(String(init?.body)).get('secret')).toBe('recaptcha-secret');
      expect(new URLSearchParams(String(init?.body)).get('response')).toBe('token-1');
    });

    it('refuses a sign-up without a token, from a browser or from a client that names neither', async () => {
      siteverifyAnswers({});

      expect((await check(RECAPTCHA_ON, signUpRequest({ headers: BROWSER })))?.status).toBe(400);
      expect((await check(RECAPTCHA_ON, signUpRequest()))?.status).toBe(400);
    });

    it.each([
      ['Google rejects the token', { success: false }],
      ['the score is under 0.5', { score: 0.3 }],
      ['the token was minted for another action', { action: 'contact' }],
    ])('refuses a sign-up when %s', async (_case, verdict) => {
      siteverifyAnswers(verdict);

      const refused = await check(RECAPTCHA_ON, signUpRequest({ headers: { ...BROWSER, 'x-captcha-response': 'token-1' } }));

      expect(refused?.status).toBe(403);
    });

    it('checks every spelling of the sign-up path, and nothing else', async () => {
      siteverifyAnswers({});

      for (const path of ['/api/auth/sign-up/email/', '/api/auth//sign-up/email', '/api/auth/Sign-Up/Email']) {
        expect((await check(RECAPTCHA_ON, signUpRequest({ headers: BROWSER, path })))?.status).toBe(400);
      }
      expect(await check(RECAPTCHA_ON, signUpRequest({ headers: BROWSER, path: '/api/auth/sign-in/email' }))).toBeNull();
    });

    it('lets the app sign up without either while attestation is not required, so older builds keep working', async () => {
      const fetchMock = siteverifyAnswers({});

      expect(await check(RECAPTCHA_ON, signUpRequest({ headers: APP }))).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('holds those app sign-ups to 5 an hour per IP, a token that does not check out included', async () => {
      const plugin = guard(RECAPTCHA_ON);
      const fromIp = (ip: string, headers: Record<string, string> = {}) => signUpRequest({ headers: { ...APP, 'x-wondermoney-client-ip': ip, ...headers } });

      for (let i = 0; i < 4; i += 1) expect(await run(plugin, fromIp('192.0.2.10'))).toBeNull();
      expect(await run(plugin, fromIp('192.0.2.10', { 'x-app-attestation': 'A'.repeat(43) }))).toBeNull();
      const refused = await run(plugin, fromIp('192.0.2.10'));

      expect(refused?.status).toBe(429);
      expect(refused?.headers.get('retry-after')).toMatch(/^\d+$/u);
      expect(await run(plugin, fromIp('192.0.2.11'))).toBeNull();
    });

    it('holds them to the server-wide hourly ceiling however many addresses and API processes they come from, and tells the operator once', async () => {
      const hour = sharedHourlyCount();
      const config = { ...RECAPTCHA_ON, unattestedAppSignupHourlyLimit: 3 };
      // Two API processes, each with its own per-address budget, counting in one shared row.
      const first = guard(config, { countUnattestedAppSignup: hour.countUnattestedAppSignup });
      const second = guard(config, { countUnattestedAppSignup: hour.countUnattestedAppSignup });
      const fromIp = (i: number) => signUpRequest({ headers: { ...APP, 'x-wondermoney-client-ip': `198.51.100.${i}` } });

      const answers = [];
      for (let i = 0; i < 6; i += 1) answers.push(await run(i % 2 === 0 ? first : second, fromIp(i)));

      expect(answers.slice(0, 3)).toEqual([null, null, null]);
      for (const refused of answers.slice(3)) {
        expect(refused?.status).toBe(429);
        expect(Number(refused?.headers.get('retry-after'))).toBeGreaterThan(0);
        expect(Number(refused?.headers.get('retry-after'))).toBeLessThanOrEqual(3600);
      }
      expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
      expect(vi.mocked(Sentry.captureMessage).mock.calls[0]?.[0]).toContain('SIGNUP_APP_UNATTESTED_HOURLY_LIMIT');
    });

    it('does not let one address spend the server-wide ceiling: what its own budget refuses is not counted', async () => {
      const hour = sharedHourlyCount();
      const plugin = guard({ ...RECAPTCHA_ON, unattestedAppSignupHourlyLimit: 10 }, { countUnattestedAppSignup: hour.countUnattestedAppSignup });
      const fromIp = () => signUpRequest({ headers: { ...APP, 'x-wondermoney-client-ip': '203.0.113.5' } });

      for (let i = 0; i < 20; i += 1) await run(plugin, fromIp());

      expect(hour.count.value).toBe(5);
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('does not count attested app sign-ups or web sign-ups against that budget or the ceiling', async () => {
      siteverifyAnswers({});
      const hour = sharedHourlyCount();
      const plugin = guard({ ...RECAPTCHA_ON, unattestedAppSignupHourlyLimit: 1 }, { countUnattestedAppSignup: hour.countUnattestedAppSignup });
      const ip = { 'x-wondermoney-client-ip': '192.0.2.20' };

      for (let i = 0; i < 6; i += 1) {
        expect(await run(plugin, signUpRequest({ headers: { ...APP, ...ip, 'x-app-attestation': await attestationToken() } }))).toBeNull();
        expect(await run(plugin, signUpRequest({ headers: { ...BROWSER, ...ip, 'x-captcha-response': 'token' } }))).toBeNull();
      }
      expect(await run(plugin, signUpRequest({ headers: { ...APP, ...ip } }))).toBeNull();
      expect(hour.count.value).toBe(1);
    });

    it('refuses a token Google issued on another site', async () => {
      siteverifyAnswers({ hostname: 'elsewhere.example.test' });

      expect((await check(RECAPTCHA_ON, signUpRequest({ headers: { ...BROWSER, 'x-captcha-response': 'token-1' } })))?.status).toBe(403);
    });

    it('admits the app with an attestation token for the address being signed up, once', async () => {
      const token = await attestationToken();

      expect(await check(RECAPTCHA_ON, signUpRequest({ headers: { ...APP, 'x-app-attestation': token } }), passingVerifiers)).toBeNull();
      // Used up: the same token on a second sign-up counts as none.
      const required = { ...RECAPTCHA_ON, appAttestationRequired: true };
      expect((await check(required, signUpRequest({ headers: { ...APP, 'x-app-attestation': token } })))?.status).toBe(403);
    });
  });

  describe('with reCAPTCHA on and app attestation required', () => {
    const REQUIRED: SignupGuardConfiguration = { ...RECAPTCHA_ON, appAttestationRequired: true };

    it('refuses an app sign-up without an attestation token, with a code the app can explain', async () => {
      const refused = await check(REQUIRED, signUpRequest({ headers: APP }));

      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ code: 'APP_ATTESTATION_REQUIRED' });
    });

    it('admits an app sign-up with a valid attestation token', async () => {
      const token = await attestationToken();

      expect(await check(REQUIRED, signUpRequest({ headers: { ...APP, 'x-app-attestation': token } }))).toBeNull();
    });

    it('refuses a token earned for another address, an unknown token, and a token on a body it cannot read', async () => {
      const elsewhere = await attestationToken('someone.else@example.test');
      const unreadable = await attestationToken();

      expect((await check(REQUIRED, signUpRequest({ headers: { ...APP, 'x-app-attestation': elsewhere } })))?.status).toBe(403);
      expect((await check(REQUIRED, signUpRequest({ headers: { ...APP, 'x-app-attestation': 'A'.repeat(43) } })))?.status).toBe(403);
      const notJson = new Request('https://api.example.test/api/auth/sign-up/email', { body: 'email=ana', headers: { ...APP, 'x-app-attestation': unreadable }, method: 'POST' });
      expect((await check(REQUIRED, notJson))?.status).toBe(403);
    });

    it('does not let a request skip the captcha by claiming to be the app, or by dropping the claim', async () => {
      siteverifyAnswers({ success: false });

      expect((await check(REQUIRED, signUpRequest({ headers: APP })))?.status).toBe(403);
      expect((await check(REQUIRED, signUpRequest({ headers: { ...APP, 'x-captcha-response': 'forged' } })))?.status).toBe(403);
      expect((await check(REQUIRED, signUpRequest()))?.status).toBe(400);
    });

    it('still admits a web sign-up with a verified captcha', async () => {
      siteverifyAnswers({ score: 0.7 });

      expect(await check(REQUIRED, signUpRequest({ headers: { ...BROWSER, 'x-captcha-response': 'token-1' } }))).toBeNull();
    });
  });

  it('turns every password sign-up away while its settings can\'t be read, and nothing else', async () => {
    const plugin = guard(SIGNUP_GUARD_OFF, { misconfigured: true });

    for (const headers of [BROWSER, APP, {}]) {
      expect((await run(plugin, signUpRequest({ headers })))?.status).toBe(503);
    }
    expect(await run(plugin, signUpRequest({ headers: BROWSER, path: '/api/auth/sign-in/email' }))).toBeNull();
  });

  it('leaves the request body for the endpoint to read', async () => {
    const token = await attestationToken();
    const request = signUpRequest({ headers: { ...APP, 'x-app-attestation': token } });

    await check({ ...RECAPTCHA_ON, appAttestationRequired: true }, request);

    await expect(request.json()).resolves.toMatchObject({ email: EMAIL });
  });
});

describe('sign-up protection at the API\'s start-up', () => {
  const logged = (source: Record<string, string>) => {
    const log = { info: vi.fn(), warn: vi.fn() };
    logSignupGuardSettings(source, log);
    return {
      info: log.info.mock.calls.map(([context]) => context as object),
      warn: log.warn.mock.calls.map(([, message]) => message as string),
    };
  };

  it('says what sign-up asks for, development iOS builds included, and warns that they pass', () => {
    const { info, warn } = logged({ APP_ATTEST_ALLOW_DEVELOPMENT: 'true', IOS_APP_BUNDLE_ID: 'org.example.money', IOS_APP_TEAM_ID: 'ABCDE12345', RECAPTCHA_SECRET_KEY: 's', SIGNUP_RECAPTCHA_ENABLED: 'true' });

    expect(info).toEqual([expect.objectContaining({ appAttest: true, appAttestAllowDevelopment: true })]);
    expect(warn.join('\n')).toContain('APP_ATTEST_ALLOW_DEVELOPMENT');
  });

  it('warns about attestation settings that take no effect, and says nothing when nothing is set', () => {
    expect(logged({ IOS_APP_BUNDLE_ID: 'org.example.money', IOS_APP_TEAM_ID: 'ABCDE12345' }).warn.join('\n')).toContain('SIGNUP_RECAPTCHA_ENABLED is off');
    expect(logged({})).toEqual({ info: [], warn: [] });
  });
});
