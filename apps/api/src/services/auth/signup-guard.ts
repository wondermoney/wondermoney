import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { captcha } from 'better-auth/plugins/captcha';
import { z } from 'zod';

import type { ConfigurationSource } from '@config/configuration';
import { loadSignupGuardConfiguration, type SignupGuardConfiguration, signupGuardWarnings } from '@config/signup-guard';
import { clientIpFromHeaders } from '@middleware/client-ip';
import { type AuthFailureLimiter, createAuthFailureLimiter } from '@middleware/rate-limit';
import { verifyAppAttestation } from '@service/auth/app-attest';
import { createPlayIntegrityVerifier, googleIntegrityTokenDecoder, type IntegrityTokenDecoder } from '@service/auth/play-integrity';
import {
  ATTESTATION_PLATFORMS,
  consumeAttestationToken,
  issueAttestationChallenge,
  type PlatformVerifiers,
  SIGNUP_ATTESTATION_LIFETIME_MS,
  type VerificationStore,
  verifyAttestationSubmission,
} from '@service/auth/signup-attestation';
import { reportUnattestedAppSignupLimitReached } from '@service/auth/signup-guard-alerts';
import { ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';

/**
 * What `POST /api/auth/sign-up/email` asks of a new account before better-auth creates it, when
 * the operator turned sign-up protection on (`config/signup-guard.ts`; off, nothing changes):
 *
 * - a reCAPTCHA v3 token in `x-captcha-response`, checked by better-auth's `captcha` plugin
 *   (`google-recaptcha`, score 0.5, action `signup`): the web form sends one;
 * - or, from the mobile app, an attestation token in `x-app-attestation`, earned at
 *   `POST /api/auth/app-attestation/verify` with Apple App Attest or Google Play Integrity
 *   (`services/auth/signup-attestation.ts`), for the address being signed up.
 *
 * Until `SIGNUP_APP_ATTESTATION_REQUIRED` is on, a request from the app (`expo-origin`, the header
 * the Expo client adds) may sign up with neither, so app builds from before attestation keep
 * working. Any client can send that header, so those sign-ups get a tight budget of their own
 * (`appSignupUnattested`, per IP and per API process), under a ceiling across the server
 * (`SIGNUP_APP_UNATTESTED_HOURLY_LIMIT` an hour, counted in the database), which is what really
 * bounds them: addresses are cheap to spread over, and each process counts its own. Once the
 * switch is on, nothing exempts a request: claiming to be the app only changes the refusal's
 * code. An attestation token that does not check out counts as no token.
 *
 * An Android attestation check may cost a Play Integrity decode, from a daily quota every Android
 * sign-up shares, so each address gets a few an hour (`appAttestationAndroid`).
 *
 * Only the password sign-up is guarded. Google, Apple and single sign-on accounts come from an
 * identity provider that vouched for the person; passkeys and two-factor need an account first;
 * this server installs no magic-link, email-OTP or anonymous sign-in. The checks run in
 * `onRequest`, on HTTP requests only: the server's own `auth.api.signUpEmail` (seeds, tests) is
 * not a client. better-auth's rate limit has counted the request before they run.
 */

const SIGN_UP_PATH = '/sign-up/email';
const ATTESTATION_HEADER = 'x-app-attestation';
const CAPTCHA_HEADER = 'x-captcha-response';
/** The header the Expo client sends on every request; a browser's sign-up has an `Origin` instead. */
const APP_HEADER = 'expo-origin';
/** reCAPTCHA v3's score threshold, as the web app's own pre-check uses. */
const RECAPTCHA_MIN_SCORE = 0.5;
/** The action the web form runs reCAPTCHA with, so a token minted elsewhere on the site does not pass. */
const RECAPTCHA_ACTION = 'signup';

/** The parts of better-auth's context `onRequest` reads. */
export interface SignupGuardContext {
  internalAdapter: VerificationStore;
  options: { basePath?: string };
}

export interface SignupGuardOptions {
  /** The budget for Android attestation checks; one per plugin unless a test shares one. */
  androidAttestationChecks?: AuthFailureLimiter;
  /** better-auth's reCAPTCHA check; replaced in tests. Default: its `captcha` plugin, for `config.recaptcha`. */
  captchaCheck?: (request: Request, context: PluginRequestContext) => Promise<OnRequestResult | void>;
  config: SignupGuardConfiguration;
  /**
   * Counts one app sign-up without an attestation against the hour's ceiling, across every API
   * process, and answers the hour's count including it (`countUnattestedAppSignup`).
   */
  countUnattestedAppSignup: () => Promise<number>;
  /**
   * The settings could not be read (`config/signup-guard.ts`): every password sign-up answers 503
   * rather than going unchecked. The API's start-up check stops it before it serves anything then;
   * this covers a process that imports better-auth without that check.
   */
  misconfigured?: boolean;
  /** The hostnames a reCAPTCHA token may have been issued on: the web app's. */
  recaptchaHostnames: readonly string[];
  /** The budget for app sign-ups without an attestation; one per plugin unless a test shares one. */
  unattestedAppSignups?: AuthFailureLimiter;
  verifiers: PlatformVerifiers;
}

type OnRequestResult = undefined | { response: Response };

/** The context better-auth hands a plugin's `onRequest`. */
type PluginRequestContext = Parameters<NonNullable<BetterAuthPlugin['onRequest']>>[1];

/**
 * The App Attest and Play Integrity checks the configuration turns on. `countDecode` counts one
 * Play Integrity decode against the day's limit (`countPlayIntegrityDecode`);
 * `decodeIntegrityToken` is replaced in tests.
 */
export function signupAttestationVerifiers(
  config: SignupGuardConfiguration,
  { countDecode, decodeIntegrityToken }: { countDecode: () => Promise<number>; decodeIntegrityToken?: IntegrityTokenDecoder },
): PlatformVerifiers {
  const { appAttest, playIntegrity } = config;
  return {
    ...(appAttest ? { ios: (input) => Promise.resolve(verifyAppAttestation(appAttest, input)) } : {}),
    ...(playIntegrity
      ? {
        android: createPlayIntegrityVerifier(
          playIntegrity,
          decodeIntegrityToken ?? googleIntegrityTokenDecoder(playIntegrity.serviceAccountFile),
          { countDecode, maxAgeMs: SIGNUP_ATTESTATION_LIFETIME_MS },
        ),
      }
      : {}),
  };
}

/**
 * Say at the API's start-up what password sign-up asks for, and warn about settings that take no
 * effect as they stand (`signupGuardWarnings`). Settings that don't add up are `assertEnv`'s to
 * report; this says nothing more about them.
 */
export function logSignupGuardSettings(
  source: ConfigurationSource,
  log: { info: (context: object, message: string) => void; warn: (context: object, message: string) => void } = logger,
): void {
  for (const warning of signupGuardWarnings(source)) log.warn({}, warning);
  let config: SignupGuardConfiguration;
  try {
    config = loadSignupGuardConfiguration(source);
  } catch { // no-excuse-ok: catch -- assertEnv('api') has already reported the problems and stopped the API
    return;
  }
  if (!config.recaptcha) return;
  log.info({
    appAttest: Boolean(config.appAttest),
    appAttestAllowDevelopment: config.appAttest?.allowDevelopment ?? false,
    appAttestationRequired: config.appAttestationRequired,
    playIntegrity: Boolean(config.playIntegrity),
    playIntegrityDailyDecodeLimit: config.playIntegrity?.dailyDecodeLimit,
    recaptchaAllowedHostnames: config.recaptcha.allowedHostnames.length > 0 ? config.recaptcha.allowedHostnames : 'the APP_URL hostname',
    unattestedAppSignupHourlyLimit: config.appAttestationRequired ? undefined : config.unattestedAppSignupHourlyLimit,
  }, 'Password sign-up needs a reCAPTCHA token, or an app attestation');
  if (config.appAttestationRequired && !config.appAttest && !config.playIntegrity) {
    log.warn({}, 'SIGNUP_APP_ATTESTATION_REQUIRED is on with neither App Attest nor Play Integrity configured: the mobile app cannot create password accounts');
  }
}

/**
 * The better-auth path a request is for, the way the captcha plugin reads it (base path off,
 * repeated and trailing slashes dropped), lower-cased so no spelling of the sign-up path slips by.
 */
function authPath(request: Request, basePath: string): string {
  const { pathname } = new URL(request.url);
  let path = (pathname.startsWith(basePath) ? pathname.slice(basePath.length) : pathname).replace(/\/{2,}/gu, '/');
  if (!path.startsWith('/')) path = `/${path}`;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path.toLowerCase();
}

async function signUpEmail(request: Request): Promise<null | string> {
  try {
    const body = await request.clone().json();
    const email = (body as null | { email?: unknown })?.email;
    return typeof email === 'string' ? email : null;
  } catch {
    return null;
  }
}

const refusal = (status: number, code: string, message: string): { response: Response } => ({
  response: new Response(JSON.stringify({ code, message }), { headers: { 'content-type': 'application/json' }, status }),
});

const tooMany = (body: object, retryAfter: number): { response: Response } => ({
  response: new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', 'retry-after': String(retryAfter) },
    status: 429,
  }),
});

const HOUR_MS = 60 * 60 * 1000;

/** Seconds until the next UTC hour, when the server-wide count starts again. */
const secondsToNextHour = (now: number): number => Math.max(1, Math.ceil((HOUR_MS - (now % HOUR_MS)) / 1000));

const platformSchema = z.enum(ATTESTATION_PLATFORMS as [string, ...string[]]);
const tokenField = z.string().min(1).max(128);
const emailField = z.string().trim().min(3).max(320);
const verifyBodySchema = z.discriminatedUnion('platform', [
  z.object({ attestation: z.string().min(1).max(16_384), challenge: tokenField, email: emailField, keyId: z.string().min(1).max(128), platform: z.literal('ios') }),
  z.object({ challenge: tokenField, email: emailField, integrityToken: z.string().min(1).max(16_384), platform: z.literal('android') }),
]);

export function signupGuard({
  androidAttestationChecks = createAuthFailureLimiter('appAttestationAndroid'),
  captchaCheck,
  config,
  countUnattestedAppSignup,
  misconfigured = false,
  recaptchaHostnames,
  unattestedAppSignups = createAuthFailureLimiter('appSignupUnattested'),
  verifiers,
}: SignupGuardOptions): BetterAuthPlugin {
  const recaptcha = config.recaptcha
    ? captcha({
      allowedHostnames: [...recaptchaHostnames],
      endpoints: [SIGN_UP_PATH],
      expectedAction: RECAPTCHA_ACTION,
      minScore: RECAPTCHA_MIN_SCORE,
      provider: 'google-recaptcha',
      secretKey: config.recaptcha.secretKey,
    })
    : null;
  // The captcha plugin matches the path itself (exactly `/sign-up/email`); handing it the
  // canonical path keeps a differently spelled request from slipping past its match. It reads
  // only the headers, so it gets a copy without the body, which the endpoint still has to read.
  const checkCaptcha = captchaCheck ?? (async (request: Request, context: PluginRequestContext) => {
    const canonical = new URL(request.url);
    canonical.pathname = `${context.options.basePath ?? '/api/auth'}${SIGN_UP_PATH}`;
    return recaptcha?.onRequest(new Request(canonical, { headers: request.headers }), context);
  });
  const unattestedAppSignupBudget = async (request: Request): Promise<OnRequestResult> => {
    const where = { method: request.method, mount: '/api/auth', path: SIGN_UP_PATH };
    const budget = await unattestedAppSignups.checkSubject({ ip: clientIpFromHeaders(request.headers), userId: undefined }, where);
    const refused = budget.overBudget ? budget.refusal() : await budget.failed();
    if (refused) return tooMany(refused.body, refused.retryAfter);
    // The address is within its budget; the server-wide ceiling decides. Only a sign-up the
    // address budget let through is counted, so one address cannot spend the hour's ceiling.
    const limit = config.unattestedAppSignupHourlyLimit;
    const thisHour = await countUnattestedAppSignup();
    if (thisHour <= limit) return undefined;
    // The count is shared, so exactly one request across the API sees the first refusal.
    if (thisHour === limit + 1) reportUnattestedAppSignupLimitReached(limit);
    const retryAfter = secondsToNextHour(Date.now());
    return tooMany({ code: ERROR_CODE.TOO_MANY_REQUESTS, message: 'Too many requests. Please retry shortly.', retryAfter }, retryAfter);
  };
  /** Spends one of the address's Android checks; a refusal to answer with when it has none left. */
  const androidCheckBudget = async (headers: Headers | undefined): Promise<null | { body: object; retryAfter: number }> => {
    const where = { method: 'POST', mount: '/api/auth', path: '/app-attestation/verify' };
    const budget = await androidAttestationChecks.checkSubject({ ip: headers ? clientIpFromHeaders(headers) : undefined, userId: undefined }, where);
    return budget.overBudget ? budget.refusal() : await budget.failed();
  };
  const platformOffered = (platform: string): boolean =>
    config.recaptcha !== null && (platform === 'ios' ? Boolean(verifiers.ios) : platform === 'android' && Boolean(verifiers.android));

  return {
    endpoints: {
      /** A challenge for the app to attest, or `null` when this server asks for no attestation on that platform. */
      appAttestationChallenge: createAuthEndpoint('/app-attestation/challenge', {
        body: z.object({ platform: platformSchema }),
        method: 'POST',
      }, async (ctx) => {
        if (!platformOffered(ctx.body.platform)) return ctx.json({ challenge: null });
        const platform = ctx.body.platform as 'android' | 'ios';
        const issued = await issueAttestationChallenge(ctx.context.internalAdapter, platform);
        return ctx.json({
          challenge: issued.challenge,
          // The Play Integrity token provider is prepared for the Cloud project linked to the app.
          ...(platform === 'android' && config.playIntegrity ? { cloudProjectNumber: config.playIntegrity.cloudProjectNumber } : {}),
          expiresAt: issued.expiresAt.toISOString(),
        });
      }),
      /** Checks an attestation of a challenge and answers the one-time token the sign-up carries. */
      appAttestationVerify: createAuthEndpoint('/app-attestation/verify', {
        body: verifyBodySchema,
        method: 'POST',
      }, async (ctx) => {
        if (ctx.body.platform === 'android' && platformOffered('android')) {
          const refused = await androidCheckBudget(ctx.headers);
          if (refused) throw new APIError('TOO_MANY_REQUESTS', refused.body, { 'retry-after': String(refused.retryAfter) });
        }
        const outcome = await verifyAttestationSubmission(ctx.context.internalAdapter, config.recaptcha ? verifiers : {}, ctx.body);
        if (outcome.ok) {
          logger.info({ platform: ctx.body.platform }, 'Sign-up attestation passed');
          return ctx.json({ expiresAt: outcome.expiresAt.toISOString(), token: outcome.token });
        }
        logger.warn({ platform: ctx.body.platform, reason: outcome.reason }, 'Sign-up attestation refused');
        if (outcome.reason === 'unavailable') {
          throw new APIError('SERVICE_UNAVAILABLE', { code: 'APP_ATTESTATION_UNAVAILABLE', message: 'The app check is unavailable. Try again in a moment.' });
        }
        throw new APIError('FORBIDDEN', { code: 'APP_ATTESTATION_FAILED', message: 'This app or device could not be verified.' });
      }),
    },
    id: 'signup-guard',
    onRequest: async (request, context) => {
      if (!misconfigured && !config.recaptcha) return;
      if (authPath(request, context.options.basePath ?? '/api/auth') !== SIGN_UP_PATH) return;
      if (misconfigured) return refusal(503, 'SIGNUP_UNAVAILABLE', 'Sign-up is unavailable on this server right now.');
      const fromApp = request.headers.has(APP_HEADER);

      const attestationToken = request.headers.get(ATTESTATION_HEADER);
      if (attestationToken) {
        const email = await signUpEmail(request);
        if (email && await consumeAttestationToken(context.internalAdapter, attestationToken, email)) return;
        logger.warn({ fromApp }, 'Sign-up carried an attestation token that did not check out');
      }
      if (request.headers.get(CAPTCHA_HEADER)) return (await checkCaptcha(request, context)) ?? undefined;
      if (fromApp) {
        // App builds from before attestation, until the operator says they are gone, on a budget:
        // anyone can send the header.
        if (!config.appAttestationRequired) return unattestedAppSignupBudget(request);
        return refusal(403, 'APP_ATTESTATION_REQUIRED', 'Update the app to sign up, or continue with Apple or Google.');
      }
      return (await checkCaptcha(request, context)) ?? undefined;
    },
  };
}
