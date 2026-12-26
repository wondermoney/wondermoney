import { AsyncLocalStorage } from 'async_hooks';
import { createHmac, randomUUID } from 'crypto';
import type { IncomingHttpHeaders } from 'http';

import { expo } from '@better-auth/expo';
import bcrypt from 'bcryptjs';
import { betterAuth } from 'better-auth';
import { hashPassword, makeSignature, verifyPassword } from 'better-auth/crypto';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { bearer, jwt, twoFactor } from 'better-auth/plugins';
import type { JSONWebKeySet } from 'jose';
import { Kysely, PostgresDialect, sql, type Transaction, type TransactionBuilder } from 'kysely';
import type { PoolClient } from 'pg';

import { DI } from '@app/database/di';
import { ConfigurationError, loadAuthConfiguration } from '@config/configuration';
import { IS_PROD, IS_PRODUCTION_LIKE } from '@config/env';
import { instanceName } from '@config/instance-name';
import { isMcpOAuthSwitchOn } from '@config/mcp';
import {
  loadSignupGuardConfiguration,
  SIGNUP_GUARD_OFF,
  type SignupGuardConfiguration,
  SignupGuardConfigurationError,
  signupRecaptchaHostnames,
} from '@config/signup-guard';
import { SupportedLanguages } from '@entity/Appuser';
import { BETTER_AUTH_IP_ADDRESS_OPTIONS } from '@middleware/client-ip';
import { recordOAuthClientConnected } from '@service/analytics/service-events.service';
import { configuredAppleOptions } from '@service/auth/apple-options';
import { type AccountLanguageLookup, authEmailLanguage, linkInAccountLocale } from '@service/auth/auth-email-language';
import { BETTER_AUTH_SCHEMA, buildBetterAuthPool } from '@service/auth/better-auth-pool';
import { confirmEmail } from '@service/auth/confirm-email';
import { resolveAuthCookieDomain } from '@service/auth/cookie-domain';
import { resolveAuthCookiePrefix } from '@service/auth/cookie-prefix';
import { capDemoSessionRefresh, isExpiredDemoSession } from '@service/auth/demo-session';
import { aiRequiresVerifiedEmail, verificationLinkLandingOnApp } from '@service/auth/email-verification-policy';
import { syncInstanceAdmin } from '@service/auth/instance-admin.service';
import { mcpOAuthPlugins, mcpOAuthRevocationPlugin } from '@service/auth/mcp-oauth';
import { OIDC_PROVIDER_ID, oidcPlugins } from '@service/auth/oidc';
import { androidCertFingerprints, passkeyPlugins, type PasskeyStepUpSession } from '@service/auth/passkey';
import { providerTokenFreeAccountHooks } from '@service/auth/provider-tokens';
import { securityAlertHandlers } from '@service/auth/security-alert-handlers';
import { securityAlerts } from '@service/auth/security-alerts';
import { signUpLocale } from '@service/auth/sign-up-locale';
import { countPlayIntegrityDecode, countUnattestedAppSignup, type VerificationQuery } from '@service/auth/signup-attestation-store';
import { signupAttestationVerifiers, signupGuard } from '@service/auth/signup-guard';
import { signupPolicy, type SignupPolicyDeps } from '@service/auth/signup-policy';
import { TWO_FACTOR_COOKIE_MAX_AGE_SECONDS, twoFactorOAuthGuard } from '@service/auth/two-factor-oauth-guard';
import { sendEmailVerificationEmail, sendPasswordResetEmail } from '@service/email/email';
import { mcpOAuthResourceIfEnabled } from '@service/mcp/mcp-oauth-config';
import { removePushDevicesForSession } from '@service/push/push-session-cleanup';
import { type AuthSqlQuery, createReviewAuthUserPort, type ReviewAuthUserPort } from '@service/review-account/review-auth-user';
import { accountLocale } from '@utils/account-language';
import { BACKEND_URL, BETTER_AUTH_TRUSTED_ORIGINS, FRONTEND_URL } from '@utils/constants';
import logger from '@utils/logger';

// Validated better-auth / social sign-in env, resolved through the configuration module so
// every key is shape-checked once and read from a single place. `assertEnv('api')` in the
// entrypoint runs after static imports, so this loader validates exactly the auth block.
const authConfig = loadAuthConfiguration(process.env);

// Defense-in-depth: better-auth silently falls back to its own built-in default secret when
// `secret` is undefined, which would let a misconfigured staging/prod deploy start up "fine" and
// issue sessions no one can trust. Fail fast instead. Local dev/test may omit it.
if (IS_PRODUCTION_LIKE && !authConfig.betterAuthSecret) {
  throw new ConfigurationError('api', [{
    code: 'missing',
    message: 'BETTER_AUTH_SECRET is required in production/staging environments.',
    path: 'BETTER_AUTH_SECRET',
  }]);
}

// better-auth runs embedded inside `api`, on its own pool over its own `better_auth` schema
// (`better-auth-pool.ts`).
const betterAuthPool = buildBetterAuthPool();
/** Sign-up protection's own counts in better-auth's verification table (services/auth/signup-attestation-store.ts). */
const verificationQuery: VerificationQuery = async <R extends object>(query: string, params: unknown[]) => (await betterAuthPool.query<R>(query, params)).rows;

// What a password sign-up must show (reCAPTCHA, or the app's platform attestation); all off unless
// configured (config/signup-guard.ts, services/auth/signup-guard.ts). Reading them reads no file,
// so the worker, which imports this module too, starts whatever they say. Settings that don't add
// up stop the API at start-up (`assertEnv('api')`); here they only turn password sign-up away.
let signupGuardConfig: SignupGuardConfiguration = SIGNUP_GUARD_OFF;
let signupGuardMisconfigured = false;
try {
  signupGuardConfig = loadSignupGuardConfiguration(process.env);
} catch (error) {
  if (!(error instanceof SignupGuardConfigurationError)) throw error;
  signupGuardMisconfigured = true;
}

const currentAuthTransaction = new AsyncLocalStorage<Transaction<Record<string, never>>>();

/**
 * Kysely wrapper that publishes the active transaction to `currentAuthTransaction` for the
 * duration of every `db.transaction().execute(...)` callback. That lets better-auth database hooks
 * (such as the first-user signup gate) run queries and transaction-scoped advisory locks on the
 * same Postgres connection and transaction as the user `INSERT` itself.
 *
 * Every transaction starts at READ COMMITTED, whatever `default_transaction_isolation` the database
 * or role sets. The first-user gate looks for a user, takes an advisory lock and looks again
 * (`isSignupAllowed` in signup-policy.ts); only under READ COMMITTED does that second look take a
 * new snapshot and see the user a racing sign-up committed while this one waited on the lock. Under
 * REPEATABLE READ or SERIALIZABLE it would reuse the first look's snapshot, and every racer would
 * find the instance empty. The pool's connections default to READ COMMITTED already
 * (`database/read-committed.ts`); the gate states it here as well, since it depends on it.
 */
class TrackedTransactionKysely<DB> extends Kysely<DB> {
  override transaction(): TransactionBuilder<DB> {
    const wrap = (builder: TransactionBuilder<DB>): TransactionBuilder<DB> =>
      new Proxy(builder, {
        get(target, prop, receiver) {
          if (prop === 'execute') {
            return <T>(callback: (trx: Transaction<DB>) => Promise<T>) =>
              target.execute((trx) => currentAuthTransaction.run(trx as Transaction<Record<string, never>>, () => callback(trx)));
          }
          if (prop === 'setAccessMode') {
            return (accessMode: Parameters<TransactionBuilder<DB>['setAccessMode']>[0]) => wrap(target.setAccessMode(accessMode));
          }
          if (prop === 'setIsolationLevel') {
            return (isolationLevel: Parameters<TransactionBuilder<DB>['setIsolationLevel']>[0]) => wrap(target.setIsolationLevel(isolationLevel));
          }
          const value: unknown = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    return wrap(super.transaction().setIsolationLevel('read committed'));
  }
}

const betterAuthKysely = new TrackedTransactionKysely<Record<string, never>>({
  dialect: new PostgresDialect({ pool: betterAuthPool }),
});

/** Drain better-auth's dedicated pg pool on graceful shutdown (see server.ts). */
export const closeBetterAuthPool = async (): Promise<void> => {
  await betterAuthPool.end();
};

const googleClientId = authConfig.googleClientId;
const googleClientSecret = authConfig.googleClientSecret;

// Apple Sign-in (mobile cutover). better-auth 1.7.12 (the version this lockfile
// resolves) ships a built-in `apple` social provider in
// `@better-auth/core/dist/social-providers/apple.mjs`, re-exported from
// `better-auth/social-providers`; the provider id is literally "apple". It accepts
// `clientId` + `clientSecret` as strings. For Apple, `clientSecret` is the
// pre-generated "Sign in with Apple" client-secret JWT — better-auth does NOT mint
// it, so the operator must supply it (same shape as the docs' Apple example).
const appleOptions = configuredAppleOptions(authConfig);

// Set in staging/prod (e.g. `.wonder.money`) so the session cookie set by
// api.wonder.money is readable by app.wonder.money. Left unset locally, where a
// host-only cookie on localhost is correct — a `.wonder.money` domain would break it.
// Ignored when the API and the web app share a hostname (one-hostname self-hosting): the
// cookie is host-only there, so no domain needs configuring.
const cookieDomain = resolveAuthCookieDomain(authConfig.cookieDomain, { apiUrl: BACKEND_URL, appUrl: FRONTEND_URL });
if (authConfig.cookieDomain && !cookieDomain) {
  logger.warn(
    { cookieDomain: authConfig.cookieDomain },
    'AUTH_COOKIE_DOMAIN is ignored: the web app and the API share a hostname, so the session cookie is host-only',
  );
}

/**
 * Legacy-bcrypt password shim. Existing bcrypt hashes (`$2a$`/`$2b$`/`$2y$` prefixes)
 * are retained in `better_auth.account.password` instead of forcing those users through
 * a password reset. This detects that prefix.
 */
export const isLegacyBcryptHash = (hash: string): boolean => hash.startsWith('$2');

/**
 * `emailAndPassword.password.hash` override — delegates to better-auth's own default
 * (scrypt-based) hasher, so new users hash exactly like they would with no override at all.
 * Exported (and kept a thin wrapper) so the round-trip with `verifyPasswordShim` is unit-tested.
 */
export const hashPasswordShim = async (password: string): Promise<string> => hashPassword(password);

/**
 * `emailAndPassword.password.verify` override: legacy bcrypt hashes verify via
 * `bcrypt.compare`; everything else (new better-auth users) verifies via better-auth's own
 * default (scrypt-based) verifier, so this never re-implements password hashing. Note:
 * better-auth 1.6.23 does NOT re-hash on successful login, so this bcrypt branch stays live
 * for every migrated user until they reset their password — do not remove it on a schedule.
 */
export const verifyPasswordShim = async ({ hash, password }: { hash: string; password: string }): Promise<boolean> => {
  if (isLegacyBcryptHash(hash)) return bcrypt.compare(password, hash);
  return verifyPassword({ hash, password });
};

// OAuth for the MCP server (`MCP_OAUTH_ENABLED`), read once at start like the OIDC settings: the
// plugin and its routes exist only when it is on (services/auth/mcp-oauth.ts).
const mcpOAuthResource = mcpOAuthResourceIfEnabled();
if (!mcpOAuthResource && isMcpOAuthSwitchOn()) {
  logger.warn(
    { apiUrl: BACKEND_URL },
    'MCP_OAUTH_ENABLED is ignored: OAuth for the MCP server needs the MCP server on and an https API_URL (plain http only on localhost)',
  );
}

const cookiePrefix = resolveAuthCookiePrefix(process.env, { apiUrl: BACKEND_URL, isProduction: IS_PROD });

/** What first sign-ups take turns on (`pg_advisory_xact_lock(hashtext(...))`). */
const SIGNUP_FIRST_USER_LOCK = 'wondermoney.signup-first-user';

const authQueryExecutor = () => currentAuthTransaction.getStore() ?? betterAuthKysely;

/**
 * Signup-policy lookups, on better-auth's active transaction when inside one (so hooks never
 * borrow a second pool connection and the first-user advisory lock spans the `INSERT` commit).
 */
const signupPolicyDeps: SignupPolicyDeps = {
  hasAnyUser: async () => {
    const { rows } = await sql<{ exists: boolean }>`select exists(select 1 from "user") as "exists"`.execute(authQueryExecutor());
    return rows[0]?.exists ?? false;
  },
  hasPendingInvite: async (email) => {
    const { rows } = await sql<{ exists: boolean }>`
      select exists(
        select 1 from public.household_invite
        where lower(email_address) = ${email} and status = 'pending' and expires_at > now() and deleted_at is null
      ) as "exists"
    `.execute(authQueryExecutor());
    return rows[0]?.exists ?? false;
  },
  // Looked up by the token, as validateInviteForEmail does, and only then held to the address.
  isPendingInviteFor: async (token, email) => {
    const { rows } = await sql<{ exists: boolean }>`
      select exists(
        select 1 from public.household_invite
        where token = ${token} and lower(email_address) = ${email}
          and status = 'pending' and expires_at > now() and deleted_at is null
      ) as "exists"
    `.execute(authQueryExecutor());
    return rows[0]?.exists ?? false;
  },
  lockFirstUserSignup: async () => {
    const trx = currentAuthTransaction.getStore();
    if (!trx) {
      // Fails closed: the gate cannot hold the lock until the user row commits, so it refuses.
      throw new Error(
        'A better-auth user was created outside a better-auth database transaction, so the first-user signup lock '
        + '(SIGNUP_MODE closed or invite) cannot be held until it commits. Every user-creation path, including one a '
        + 'new better-auth plugin adds, must create the user inside better-auth\'s transaction (`runWithTransaction`).',
      );
    }
    await sql`select pg_advisory_xact_lock(hashtext(${SIGNUP_FIRST_USER_LOCK}))`.execute(trx);
  },
};

/**
 * The account language of a better-auth user: its own account first, then one with its address
 * (an account from before better-auth, which the auth callback reconnects). On the better-auth
 * pool, which better-auth's own hooks already run beside, outside any MikroORM request context.
 */
const accountLanguageOf: AccountLanguageLookup = async (user) => {
  const { rows } = await betterAuthPool.query<{ language: string }>(
    `select language from public.appuser
     where record_active and deleted_at is null and (external_user_id = $1 or lower(email_address) = lower($2))
     order by (external_user_id = $1) desc limit 1`,
    [user.id, user.email],
  );
  return rows[0]?.language ?? null;
};

/**
 * The session a request's headers carry, read from inside a plugin's before-hook the way an
 * endpoint reads it: a bearer token first, then the session cookie. `getSessionFromCtx` cannot
 * stand in for it there, since `bearer()`'s header change reaches only the endpoint, not the
 * other hooks. Uncached and unrefreshed: the cookie a refresh sets would be lost. Called once a
 * request is under way, by which time `auth` exists.
 */
const sessionInHook = (headers: Headers): Promise<null | PasskeyStepUpSession> =>
  auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });

// `auth` is kept module-internal on purpose: its fully-inferred type transitively
// names zod's `zod/v4` subpath, which isn't portable in the emitted .d.ts (TS2742).
// Consumers get portable-typed exports instead (`authHandler` here; a session-lookup
// helper is added in the middleware ticket). `web` builds its own typed client.
const auth = betterAuth({
  advanced: {
    ...(cookieDomain ? { crossSubDomainCookies: { domain: cookieDomain, enabled: true } } : {}),
    ...(cookiePrefix ? { cookiePrefix } : {}),
    // User ids are UUIDs for compatibility with existing user references.
    database: { generateId: () => randomUUID() },
    // SameSite=Lax is sufficient because app/api are same-site subdomains; `secure`
    // is derived from the https baseURL in staging/prod.
    defaultCookieAttributes: { sameSite: 'lax' },
    // The client address Express resolved from TRUST_PROXY, stamped by `configureClientIp`
    //. Without it the sign-in limiter falls back to one bucket shared by everyone.
    ipAddress: BETTER_AUTH_IP_ADDRESS_OPTIONS,
  },
  appName: instanceName(),
  basePath: '/api/auth',
  // Defaults to the API's own address (API_URL): better-auth lives inside the API.
  baseURL: authConfig.betterAuthUrl ?? BACKEND_URL,
  database: { db: betterAuthKysely, transaction: true, type: 'postgres' },
  databaseHooks: {
    // Sign-in providers' tokens are never stored (services/auth/provider-tokens.ts).
    account: providerTokenFreeAccountHooks,
    session: {
      // A session that ends (sign-out, revoke, password change, account deletion) takes its push
      // devices with it, so that phone gets no more notifications (services/push/push-device.service.ts).
      delete: {
        after: (session) => removePushDevicesForSession(session.id, (query, params) => betterAuthPool.query(query, params)),
      },
      update: {
        // A refresh never moves a demo session past its two hours (services/auth/demo-session.ts).
        before: (session, context) => Promise.resolve(capDemoSessionRefresh(session, context) as undefined | { data: typeof session & { expiresAt: Date } }),
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    // Legacy bcrypt hashes verify through the shim; new and reset passwords use
    // better-auth's own default hasher.
    password: { hash: hashPasswordShim, verify: verifyPasswordShim },
    // A reset proves the inbox, so it ends every session issued before it, QR-paired phones
    // included, in the same transaction as the new password (and their push devices with them,
    // through the session delete hook above).
    revokeSessionsOnPasswordReset: true,
    // In-process, in the account's language, landing on the reset page in its locale. better-auth
    // calls this only for an address with an account and answers the same either way, so the
    // language lookup never throws (services/auth/auth-email-language.ts).
    // A new password takes back every OAuth grant (services/auth/mcp-oauth.ts does the same for
    // a password change and for signing out other devices).
    onPasswordReset: async ({ user }) => {
      await revokeAllMcpOAuthGrants(user.id);
    },
    sendResetPassword: async ({ url, user }) => {
      const language = await authEmailLanguage({ appUrl: FRONTEND_URL, link: url, user }, accountLanguageOf);
      const link = language ? linkInAccountLocale(url, FRONTEND_URL, language) : url;
      await sendPasswordResetEmail({ email: user.email, name: user.name }, link, language ?? SupportedLanguages.EN);
    },
  },
  emailVerification: {
    // A server that keeps AI to verified accounts mails the link at sign-up; otherwise nothing
    // asks for verification, so nothing is sent.
    sendOnSignUp: aiRequiresVerifiedEmail(),
    // In the account's language, or the sign-up page's before the account exists, as above.
    sendVerificationEmail: async ({ url, user }) => {
      const language = await authEmailLanguage({ appUrl: FRONTEND_URL, link: url, user }, accountLanguageOf);
      const landing = verificationLinkLandingOnApp(url, FRONTEND_URL, language && accountLocale(language));
      const link = language ? linkInAccountLocale(landing, FRONTEND_URL, language) : landing;
      await sendEmailVerificationEmail({ email: user.email, name: user.name }, link, language ?? SupportedLanguages.EN);
    },
  },
  // twoFactor (TOTP + backup codes), jwt (JWKS at /api/auth/jwks for web's local
  // session verification), and bearer (Authorization: Bearer) support.
  // twoFactorOAuthGuard extends 2FA enforcement to Google/OAuth sign-in (better-auth
  // only gates credential sign-ins by default — see that module + the 2FA docs).
  // Passkeys belong to the web app's hostname, and a passkey sign-in is a full session
  // even for a 2FA account (see services/auth/passkey.ts).
  // A failed OAuth or OIDC sign-in (refused group, unverified email, sign-up closed) lands on the
  // web app's sign-in error page, which explains the `error` code. Web passes the same page,
  // localized, as its `errorCallbackURL`; this default covers the mobile app's browser flow,
  // which shows the page in its sign-in sheet.
  onAPIError: { errorURL: new URL('auth/auth-code-error', FRONTEND_URL.endsWith('/') ? FRONTEND_URL : `${FRONTEND_URL}/`).toString() },
  // Plugin order matters for the after-hooks on the OAuth callback: the OIDC policy records the
  // admin claim before twoFactorOAuthGuard takes the new session away from a 2FA account.
  //
  // A plugin that creates users must create them inside a better-auth transaction
  // (`runWithTransaction`, as sign-up, social and OIDC sign-in do). The signup policy's first-user
  // gate takes its advisory lock on that transaction (`lockFirstUserSignup` above) and holds it
  // until the user row commits; outside one it throws, so on an empty server with SIGNUP_MODE
  // closed or invite the first sign-up through that plugin fails. In better-auth 1.7, magic-link,
  // email-otp, anonymous and phone-number create users outside one: check before adding a plugin.
  plugins: [
    confirmEmail(FRONTEND_URL),
    // Every way of creating an account (email/password, Google, Apple, OIDC) goes through here,
    // so this is where SIGNUP_MODE is enforced (services/auth/signup-policy.ts).
    signupPolicy({ deps: signupPolicyDeps, oidc: authConfig.oidc }),
    // A sign-up without a page of its own (the mobile app) takes its language from
    // Accept-Language, for its verification email and landing page (services/auth/sign-up-locale.ts).
    signUpLocale({ appUrl: FRONTEND_URL }),
    // reCAPTCHA on password sign-up, or the mobile app's App Attest / Play Integrity attestation
    // in its place, when the operator turns it on (services/auth/signup-guard.ts).
    signupGuard({
      config: signupGuardConfig,
      countUnattestedAppSignup: () => countUnattestedAppSignup(verificationQuery),
      misconfigured: signupGuardMisconfigured,
      // A reCAPTCHA token counts only from the web app's own pages (APP_URL's hostname), or the
      // hostnames the operator lists (SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES).
      recaptchaHostnames: signupRecaptchaHostnames(signupGuardConfig.recaptcha, FRONTEND_URL),
      verifiers: signupAttestationVerifiers(signupGuardConfig, {
        countDecode: () => countPlayIntegrityDecode(verificationQuery),
      }),
    }),
    ...(authConfig.oidc
      ? oidcPlugins(authConfig.oidc, {
        // Outside a request's MikroORM context: a fork of its own.
        onAdminClaim: async (userId, admin) => {
          if (!DI.orm) throw new Error('The database is not connected');
          await syncInstanceAdmin(DI.orm.em.fork(), userId, admin);
        },
      })
      : []),
    // The label authenticator apps show next to the code.
    twoFactor({ issuer: instanceName(), twoFactorCookieMaxAge: TWO_FACTOR_COOKIE_MAX_AGE_SECONDS }),
    // OIDC_TRUST_IDP_MFA: the provider's own MFA stands in for the local TOTP code.
    twoFactorOAuthGuard({ trustProviderMfa: authConfig.oidc?.trustIdpMfa ? [OIDC_PROVIDER_ID] : [] }),
    // ANDROID_APP_CERT_SHA256 lets the Android app's assertions through (their origin is the
    // signing certificate's hash, not the web app's).
    ...passkeyPlugins({
      androidCertFingerprints: androidCertFingerprints(process.env['ANDROID_APP_CERT_SHA256']),
      appName: instanceName(),
      appUrl: FRONTEND_URL,
      // Called from a hook once a request is under way, by which time `auth` exists.
      stepUp: {
        getSession: sessionInHook,
        verifyTotp: async (headers, code): Promise<void> => {
          await auth.api.verifyTOTP({ body: { code }, headers });
        },
      },
    }),
    // Security emails (new sign-in, password, two-factor, passkeys; services/auth/security-alerts.ts).
    // After twoFactor and twoFactorOAuthGuard, so a sign-in still waiting for its code is not one.
    securityAlerts(securityAlertHandlers),
    jwt(),
    bearer(),
    expo(),
    ...(mcpOAuthResource
      ? mcpOAuthPlugins({
        appUrl: FRONTEND_URL,
        clearGrantEnd: (clientId) => clearMcpOAuthClientGrantEnd(clientId),
        getSession: sessionInHook,
        householdReferenceOf: async (userId) => {
          const household = await householdOfUser(userId);
          return household === null ? null : mcpOAuthHouseholdReference(household);
        },
        isClientRegistered: (clientId) => isMcpOAuthClientRegistered(clientId),
        recordConnected: (input) => recordOAuthClientConnected(input),
        resource: mcpOAuthResource,
        // Called from a hook once a request is under way, by which time `auth` exists.
        verifyTotp: async (headers, code) => {
          await auth.api.verifyTOTP({ body: { code }, headers });
        },
      })
      : []),
    mcpOAuthRevocationPlugin({ revokeAll: (userId) => revokeAllMcpOAuthGrants(userId) }),
  ],
  secret: authConfig.betterAuthSecret ?? undefined,
  // The Google client is reused from the existing OAuth app. Referencing the
  // narrowed vars directly in the guard keeps them typed as `string` in-branch.
  // Apple is registered the same way: only when both its client id and (JWT)
  // client secret are present, so an unconfigured environment stays Google-only.
  socialProviders: {
    ...(googleClientId && googleClientSecret
      ? { google: { clientId: googleClientId, clientSecret: googleClientSecret } }
      : {}),
    ...(appleOptions ? { apple: appleOptions } : {}),
  },
  // CORS/CSRF allowlist for credentialed cross-subdomain requests from web, plus the
  // native `wondermoney://` scheme as a server-side OAuth callback target for mobile.
  // The app scheme is deliberately NOT merged into CORS/`ALLOWED_ORIGINS` (see constants).
  trustedOrigins: BETTER_AUTH_TRUSTED_ORIGINS,
});

/** Express handler for all `/api/auth/*` routes (mounted in app.ts). */
export const authHandler = toNodeHandler(auth);

/** The account-row hooks the live config runs, so a test can show sign-in tokens are never stored. */
export const authAccountHooks = auth.options.databaseHooks.account;

/**
 * Re-verify the signed-in user's TOTP code.
 *
 * better-auth's `/two-factor/verify-totp` endpoint accepts a full session as well as the
 * intermediate sign-in cookie: with a session it checks the submitted code against the
 * stored secret and rejects it with an `UNAUTHORIZED` APIError when wrong. That is exactly
 * the revalidation a sensitive action needs, so we reuse it instead of re-implementing TOTP.
 */
export const verifyTotpForSession = async (headers: IncomingHttpHeaders, code: string): Promise<void> => {
  await auth.api.verifyTOTP({ body: { code }, headers: fromNodeHeaders(headers) });
};

/**
 * Portable-typed shape for the authenticated user, decoupled from better-auth's
 * internal (non-portable) inferred session type — see the module comment above.
 */
export interface AuthContext {
  session: AuthedSession;
  user: AuthedUser;
}

export interface AuthedSession {
  /** better-auth session creation time; `requireSensitiveSession` uses it as the freshness clock. */
  createdAt: Date;
  id: string;
}

export interface AuthedUser {
  email: string;
  emailVerified: boolean;
  id: string;
  image?: null | string;
  name?: null | string;
  /** The instance-admin claim from the last OIDC sign-in; null when no admin groups set it. */
  oidcAdmin?: boolean | null;
  twoFactorEnabled?: boolean | null;
}

/**
 * Look up the current better-auth session from incoming request headers. This reads
 * both the session cookie and an `Authorization: Bearer` token (via the bearer
 * plugin), so callers don't need separate cookie/bearer branches. A non-null result
 * implies MFA is satisfied: for a 2FA-enabled user, a full session is only issued after
 * TOTP verification — credential sign-in returns an intermediate `twoFactorRedirect`
 * state, and OAuth sign-in is gated equivalently by `twoFactorOAuthGuard`. So there is
 * no separate `aal2` check to perform here.
 */
export const getAuthSession = async (headers: IncomingHttpHeaders): Promise<AuthContext | null> => {
  const result = await auth.api.getSession({ headers: fromNodeHeaders(headers) });
  if (!result) return null;
  // The demo account's sessions end two hours after they start, whatever better-auth's own expiry
  // says (services/auth/demo-session.ts). One past it is deleted, so its cookie stops everywhere.
  if (isExpiredDemoSession({ createdAt: result.session.createdAt, email: result.user.email })) {
    await deleteAuthSession(result.session.id);
    return null;
  }
  return {
    session: { createdAt: result.session.createdAt, id: result.session.id },
    user: {
      email: result.user.email,
      emailVerified: result.user.emailVerified,
      id: result.user.id,
      image: result.user.image,
      name: result.user.name,
      oidcAdmin: (result.user as { oidcAdmin?: boolean | null }).oidcAdmin ?? null,
      twoFactorEnabled: (result.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled ?? null,
    },
  };
};

/**
 * The address a session was created from, as better-auth stored it: the client address the API
 * resolved for that request (`middleware/client-ip.ts`, the rate limiters' address), so the
 * person's own device even when a later request, such as the web server's sign-in completion,
 * comes from elsewhere. Read only for a new account's country (`signup-country.ts`).
 */
export const authSessionIpAddress = async (sessionId: string): Promise<null | string> => {
  const { rows } = await betterAuthPool.query<{ ipAddress: null | string }>(
    `select "ipAddress" from "${BETTER_AUTH_SCHEMA}"."session" where id = $1`,
    [sessionId],
  );
  return rows[0]?.ipAddress ?? null;
};

/**
 * Map a user's earliest-created better-auth `account` row to the analytics "method"
 * label (`email` for password credentials, otherwise the OAuth provider id verbatim).
 */
export const getPrimaryAuthProvider = async (userId: string): Promise<string> => {
  const { rows } = await betterAuthPool.query<{ providerId: string }>(
    // Secondary sort on "providerId" keeps provider selection deterministic when
    // multiple accounts share the same creation timestamp.
    `select "providerId" from "${BETTER_AUTH_SCHEMA}"."account" where "userId" = $1 order by "createdAt" asc, "providerId" asc limit 1`,
    [userId],
  );
  const providerId = rows[0]?.providerId;
  return !providerId || providerId === 'credential' ? 'email' : providerId;
};

/** Admin delete: removes a better-auth user (account/session/twoFactor/passkey rows cascade via FKs). */
export const deleteBetterAuthUser = async (userId: string): Promise<void> => {
  await betterAuthPool.query(`delete from "${BETTER_AUTH_SCHEMA}"."user" where id = $1`, [userId]);
};

/** Remove any better-auth user with this email (idempotent seed/test helper). Cascades to account/session/twoFactor/passkey. */
export const deleteBetterAuthUserByEmail = async (email: string): Promise<void> => {
  await betterAuthPool.query(`delete from "${BETTER_AUTH_SCHEMA}"."user" where email = $1`, [email]);
};

/** Whether a better-auth user with this id exists (an account's login is still live). */
export const betterAuthUserExists = async (userId: string): Promise<boolean> => {
  const { rows } = await betterAuthPool.query<{ exists: boolean }>(
    `select exists(select 1 from "${BETTER_AUTH_SCHEMA}"."user" where id = $1) as "exists"`,
    [userId],
  );
  return rows[0]?.exists === true;
};

/**
 * A better-auth session created for a paired mobile device, with everything the app needs to
 * adopt it: the signed session-cookie value (the same value better-auth would have set on a
 * sign-in response) and the cookie's name for this deployment.
 *
 * The app cannot mint this itself — the value is signed with `BETTER_AUTH_SECRET` — so the
 * pairing exchange hands it over once, over HTTPS, instead of the app re-implementing the
 * cookie format.
 */
export interface PairedSession {
  /** The cookie's name, including any `__Secure-`/prefix decoration this deployment uses. */
  cookieName: string;
  /** URL-encoded signed cookie value (`token.signature`), ready to store as-is. */
  cookieValue: string;
  expiresAt: Date;
  sessionId: string;
  /** The raw session token. Never logged. */
  token: string;
}

/** The session fields the device list shows. */
export interface AuthSessionSummary {
  createdAt: Date;
  expiresAt: Date;
  id: string;
  ipAddress?: null | string;
  updatedAt: Date;
  userAgent?: null | string;
}

/** How the session cookie is set on this deployment, for a route that hands out a session itself. */
export interface SessionCookieAttributes {
  domain?: string;
  httpOnly: boolean;
  path: string;
  sameSite?: 'lax' | 'none' | 'strict';
  secure: boolean;
}

/** A session created outside a sign-in endpoint, with its cookie attributes so a route can set it. */
export interface IssuedSession extends PairedSession {
  cookieAttributes: SessionCookieAttributes;
}

type BetterAuthContext = Awaited<typeof auth.$context>;

async function issueSession(
  context: BetterAuthContext,
  session: { expiresAt: Date; id: string; token: string },
): Promise<IssuedSession> {
  const cookie = context.authCookies.sessionToken;
  const signature = await makeSignature(session.token, context.secret);
  const sameSite = cookie.attributes.sameSite?.toLowerCase();
  return {
    cookieAttributes: {
      ...(cookie.attributes.domain ? { domain: cookie.attributes.domain } : {}),
      httpOnly: cookie.attributes.httpOnly ?? true,
      path: cookie.attributes.path ?? '/',
      ...(sameSite === 'lax' || sameSite === 'none' || sameSite === 'strict' ? { sameSite } : {}),
      secure: cookie.attributes.secure ?? false,
    },
    cookieName: cookie.name,
    cookieValue: encodeURIComponent(`${session.token}.${signature}`),
    expiresAt: session.expiresAt,
    sessionId: session.id,
    token: session.token,
  };
}

/**
 * Create a full better-auth session for `userId` without a password or a second factor.
 *
 * Only the QR pairing exchange calls this, and only after it has claimed a single-use pairing
 * code that a signed-in web session created — that session already satisfied MFA, which is why
 * a 2FA account needs no TOTP here. The session is stamped with the phone's user agent so the
 * device list has something to show.
 */
export const createPairedSession = async (input: {
  ipAddress?: null | string;
  userAgent?: null | string;
  userId: string;
}): Promise<PairedSession> => {
  const context = await auth.$context;
  const session = await context.internalAdapter.createSession(input.userId, false, {
    ipAddress: input.ipAddress ?? '',
    userAgent: input.userAgent ?? '',
  });
  const { cookieAttributes: _cookieAttributes, ...paired } = await issueSession(context, session);
  return paired;
};

/**
 * Create a session for the shared demo account, ending at `expiresAt`.
 *
 * Only `POST /v1/auth/demo` calls this, after `signInToDemo` has checked that `userId` is the demo
 * account and that it has no TOTP. No IP address or user agent is stored: the demo's visitors are
 * strangers to each other. better-auth's create hooks run as for any session; the expiry is set
 * outright (`overrideAll`), since its default is the seven days an ordinary sign-in gets.
 */
export const createDemoSession = async (input: { expiresAt: Date; userId: string }): Promise<IssuedSession> => {
  const context = await auth.$context;
  const session = await context.internalAdapter.createSession(
    input.userId,
    false,
    { expiresAt: input.expiresAt, ipAddress: '', userAgent: '' },
    true,
  );
  return issueSession(context, session);
};

/** One better-auth user's identity and TOTP state, or null when there is none with this id. */
export const findBetterAuthUser = async (
  userId: string,
): Promise<null | { email: string; id: string; twoFactorEnabled: boolean | null }> => {
  const { rows } = await betterAuthPool.query<{ email: string; id: string; twoFactorEnabled: boolean | null }>(
    `select id, email, "twoFactorEnabled" from "${BETTER_AUTH_SCHEMA}"."user" where id = $1`,
    [userId],
  );
  return rows[0] ?? null;
};

/** Delete a user's sessions that are already past their expiry. Live sessions are untouched. */
export const deleteExpiredAuthSessions = async (userId: string): Promise<void> => {
  await betterAuthPool.query(`delete from "${BETTER_AUTH_SCHEMA}"."session" where "userId" = $1 and "expiresAt" <= now()`, [userId]);
};

/**
 * Create the demo account's better-auth user if there is none, then put it back in its demo state:
 * its name, a verified address, no TOTP, no passkeys and no linked social logins. Touches that one
 * user's rows only. A user created here has no password: the one-click sign-in needs none.
 *
 * Written against the pool rather than `signUpEmail` on purpose: a demo server usually runs with
 * sign-up closed, and the sign-up policy hook would refuse the seeder too.
 */
export const ensureDemoAuthUser = async (input: { email: string; name: string }): Promise<{ created: boolean; id: string }> => {
  const client = await betterAuthPool.connect();
  try {
    await client.query('begin');
    const existing = await client.query<{ id: string }>(`select id from "${BETTER_AUTH_SCHEMA}"."user" where lower(email) = lower($1) for update`, [input.email]);
    const found = existing.rows[0]?.id;
    const id = found ?? randomUUID();
    if (found) {
      await client.query(
        `update "${BETTER_AUTH_SCHEMA}"."user" set name = $2, "emailVerified" = true, "twoFactorEnabled" = false, "updatedAt" = now() where id = $1`,
        [id, input.name],
      );
    } else {
      await client.query(
        `insert into "${BETTER_AUTH_SCHEMA}"."user" (id, name, email, "emailVerified", "twoFactorEnabled", "createdAt", "updatedAt") values ($1, $2, $3, true, false, now(), now())`,
        [id, input.name, input.email],
      );
    }
    await client.query(`delete from "${BETTER_AUTH_SCHEMA}"."twoFactor" where "userId" = $1`, [id]);
    await client.query(`delete from "${BETTER_AUTH_SCHEMA}"."passkey" where "userId" = $1`, [id]);
    await client.query(`delete from "${BETTER_AUTH_SCHEMA}"."account" where "userId" = $1 and "providerId" <> 'credential'`, [id]);
    await client.query('commit');
    return { created: !found, id };
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
};

/** Session rows for the device list, newest first. Unknown ids are simply absent. */
export const listAuthSessions = async (sessionIds: string[]): Promise<AuthSessionSummary[]> => {
  if (sessionIds.length === 0) return [];
  const { rows } = await betterAuthPool.query<{
    createdAt: Date;
    expiresAt: Date;
    id: string;
    ipAddress: null | string;
    updatedAt: Date;
    userAgent: null | string;
  }>(
    `select id, "createdAt", "updatedAt", "expiresAt", "ipAddress", "userAgent"
       from "${BETTER_AUTH_SCHEMA}"."session"
      where id = any($1::text[])
      order by "createdAt" desc`,
    [sessionIds],
  );
  return rows;
};

/** Delete one better-auth session by id. The next request with its cookie gets 401. */
export const deleteAuthSession = async (sessionId: string): Promise<void> => {
  await betterAuthPool.query(`delete from "${BETTER_AUTH_SCHEMA}"."session" where id = $1`, [sessionId]);
};

/**
 * End every better-auth session of one user: each device's next request gets 401. Used when a
 * person is removed from a household, so they are signed out everywhere and sign in again to
 * their own household.
 */
export const endAllAuthSessions = async (userId: string): Promise<void> => {
  await betterAuthPool.query(`delete from "${BETTER_AUTH_SCHEMA}"."session" where "userId" = $1`, [userId]);
};

/**
 * Email better-auth's verification link to `email`. Following it marks the address verified and
 * lands on the web login page, where signing in again reconnects the account from before
 * better-auth (see legacy-account-reconnect.service.ts).
 */
export const sendReconnectVerificationEmail = async (email: string, locale: string, next?: string): Promise<void> => {
  const callbackURL = new URL(`${FRONTEND_URL.replace(/\/$/u, '')}/${locale}/auth/login`);
  if (next) callbackURL.searchParams.set('next', next);
  await auth.api.sendVerificationEmail({ body: { callbackURL: callbackURL.toString(), email } });
};

/** Create a better-auth email/password user in-process (correct password hashing, credential account).
 *  Returns the generated user id. Used by test/seed helpers. */
export const createBetterAuthUser = async (
  input: { email: string; name?: string; password: string; },
): Promise<{ id: string }> => {
  const result = await auth.api.signUpEmail({
    body: { email: input.email, name: input.name ?? input.email, password: input.password },
  });
  return { id: result.user.id };
};

/*
 * OAuth for the MCP server (`MCP_OAUTH_ENABLED`, services/auth/mcp-oauth.ts). The plugin is only
 * installed when it is on; every helper below is called only then.
 */

/** The authorization server's issuer: better-auth's base URL (`<API_URL>/api/auth`), as tokens carry it. */
export const getMcpOAuthIssuer = async (): Promise<string> => {
  const { baseURL } = await auth.$context;
  return baseURL.replace(/\/+$/, '');
};

/** The public keys OAuth access tokens are signed with (the JWT plugin's key set), read in-process. */
export const getMcpOAuthJwks = async (): Promise<JSONWebKeySet> =>
  await auth.api.getJwks();

/** The RFC 8414 authorization server metadata, as better-auth builds it. Null when the plugin is off. */
export const getMcpOAuthServerMetadata = async (): Promise<null | Record<string, unknown>> => {
  const api = auth.api as unknown as { getOAuthServerConfig?: () => Promise<Record<string, unknown>> };
  return api.getOAuthServerConfig ? api.getOAuthServerConfig() : null;
};

/** What a person has granted one OAuth client, as an access token presented on `/v1/mcp` finds it. */
export interface McpOAuthGrant {
  consentedAt: Date;
  /**
   * Whether the refresh token issued beside the access token still stands: issued in the same
   * second, and not revoked other than by its own rotation. False once the authorization code
   * was replayed (better-auth then deletes every token issued from it), the refresh token family
   * was torn down, or the grant revoked. Null for an access token issued without a refresh token.
   */
  refreshTokenLive: boolean | null;
  scopes: string[];
}

/**
 * The live grant behind an OAuth access token: the consent `userId` gave `clientId` for
 * `household` (the consent's reference), or null when there is none (revoked in Settings, never
 * given, or given for another household) or the client is disabled. Checked on every MCP call,
 * so a revocation outlives no access token.
 */
export const findMcpOAuthGrant = async (
  userId: string,
  clientId: string,
  token: { household: string; issuedAt: number; withRefreshToken: boolean },
): Promise<McpOAuthGrant | null> => {
  const { rows } = await betterAuthPool.query<{ consentedAt: Date; refreshTokenLive: boolean | null; scopes: unknown }>(
    `select consent."createdAt" as "consentedAt", consent.scopes,
            case when $5::boolean then exists(
              select 1 from "${BETTER_AUTH_SCHEMA}"."oauthRefreshToken" refresh
               where refresh."userId" = consent."userId" and refresh."clientId" = consent."clientId"
                 and refresh."createdAt" = to_timestamp($4)
                 and (refresh.revoked is null or refresh."rotatedAt" is not null)
            ) end as "refreshTokenLive"
       from "${BETTER_AUTH_SCHEMA}"."oauthConsent" consent
       join "${BETTER_AUTH_SCHEMA}"."oauthClient" client on client."clientId" = consent."clientId"
      where consent."userId" = $1 and consent."clientId" = $2 and consent."referenceId" = $3
        and coalesce(client.disabled, false) = false
      order by consent."createdAt" desc
      limit 1`,
    [userId, clientId, token.household, token.issuedAt, token.withRefreshToken],
  );
  const row = rows[0];
  if (!row) return null;
  return { consentedAt: row.consentedAt, refreshTokenLive: row.refreshTokenLive, scopes: stringList(row.scopes) };
};

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * The household an OAuth consent and its tokens are bound to, as they carry it: an HMAC of the
 * tenant key with the auth secret, so a token neither reveals the sequential key nor can name
 * another household. `/v1/mcp` recomputes it for the person's current household and compares.
 */
export const mcpOAuthHouseholdReference = (tenantKey: number): string =>
  createHmac('sha256', authConfig.betterAuthSecret ?? 'wondermoney-development-secret')
    .update(`mcp-oauth-household:${tenantKey}`)
    .digest('base64url');

/**
 * The household `userId` (a better-auth user id) belongs to now: their one active membership's
 * tenant key, or null when they have no app account or no household yet.
 */
export const householdOfUser = async (userId: string): Promise<null | number> => {
  const { rows } = await betterAuthPool.query<{ tenantKey: number }>(
    `select membership.tenant_key as "tenantKey"
       from public.appuser_tenant membership
       join public.appuser appuser on appuser.appuser_key = membership.appuser_key
      where appuser.external_user_id = $1 and appuser.record_active and appuser.deleted_at is null
        and membership.record_active and membership.deleted_at is null
      order by membership.appuser_tenant_key asc
      limit 1`,
    [userId],
  );
  return rows[0]?.tenantKey ?? null;
};

/** One OAuth client a person has let into the MCP server, for Settings. */
export interface McpOAuthClientGrant {
  clientId: string;
  /** When the person first consented. */
  connectedAt: Date;
  /** The client's self-declared name (dynamic registration is unauthenticated): shown with its redirects. */
  name: null | string;
  /**
   * Where the client receives its authorization codes, every one it registered: an `https`
   * origin (`https://chatgpt.com`) or a loopback one (`http://127.0.0.1:8976`).
   */
  redirectOrigins: string[];
  scopes: string[];
}

/** The OAuth clients `userId` has consented to, newest first. Another person's grants never appear. */
export const listMcpOAuthGrants = async (userId: string): Promise<McpOAuthClientGrant[]> => {
  const { rows } = await betterAuthPool.query<{ clientId: string; connectedAt: Date; name: null | string; redirectUris: unknown; scopes: unknown }>(
    `select client."clientId", client.name, client."redirectUris", consent.scopes, consent."createdAt" as "connectedAt"
       from "${BETTER_AUTH_SCHEMA}"."oauthConsent" consent
       join "${BETTER_AUTH_SCHEMA}"."oauthClient" client on client."clientId" = consent."clientId"
      where consent."userId" = $1
      order by consent."createdAt" desc`,
    [userId],
  );
  return rows.map((row) => ({
    clientId: row.clientId,
    connectedAt: row.connectedAt,
    name: row.name?.trim() || null,
    redirectOrigins: redirectOrigins(row.redirectUris),
    scopes: stringList(row.scopes),
  }));
};

/** Each registered redirect's scheme and authority, deduplicated; a URI that does not parse is shown as is. */
function redirectOrigins(redirectUris: unknown): string[] {
  const origins = stringList(redirectUris).map((uri) => {
    try {
      const url = new URL(uri);
      return url.host ? `${url.protocol}//${url.host}` : url.protocol;
    } catch {
      return uri;
    }
  });
  return [...new Set(origins)];
}

/**
 * Revoke `userId`'s grants on one client, or on every client when `clientId` is null. A client
 * this leaves with no consent from anyone records when it lost its last grant
 * (`mcpOAuthClientActivity`), so the daily prune counts its seven days from then.
 *
 * It first locks the rows of every client it will touch, in `clientId` order, as the prune does
 * (client first, then its tokens and consents). So it never deadlocks with the prune, which
 * would abort it and leave the grant standing, and two revocations on one client run one after
 * the other: the second sees the first's consent gone and records the disconnection.
 */
async function revokeGrants(userId: string, clientId: null | string): Promise<boolean> {
  const client = await betterAuthPool.connect();
  try {
    await client.query('begin');
    const revoked = await revokeGrantsWith(rowsOf(client), userId, clientId);
    await client.query('commit');
    return revoked;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** `revokeGrants`'s statements, on a transaction the caller holds open (`query`). */
async function revokeGrantsWith(query: AuthSqlQuery, userId: string, clientId: null | string): Promise<boolean> {
  const scope = clientId === null ? '' : ' and "clientId" = $2';
  const params = clientId === null ? [userId] : [userId, clientId];
  await query(
    `select 1 from "${BETTER_AUTH_SCHEMA}"."oauthClient" where "clientId" in (
       select "clientId" from "${BETTER_AUTH_SCHEMA}"."oauthConsent" where "userId" = $1${scope}
       union select "clientId" from "${BETTER_AUTH_SCHEMA}"."oauthRefreshToken" where "userId" = $1${scope}
       union select "clientId" from "${BETTER_AUTH_SCHEMA}"."oauthAccessToken" where "userId" = $1${scope}
     ) order by "clientId" for no key update`,
    params,
  );
  const consents = await query<{ clientId: string }>(`delete from "${BETTER_AUTH_SCHEMA}"."oauthConsent" where "userId" = $1${scope} returning "clientId"`, params);
  const refreshTokens = await query<{ clientId: string }>(
    `update "${BETTER_AUTH_SCHEMA}"."oauthRefreshToken" set revoked = now() where "userId" = $1${scope} and revoked is null returning "clientId"`,
    params,
  );
  await query(`delete from "${BETTER_AUTH_SCHEMA}"."oauthAccessToken" where "userId" = $1${scope}`, params);
  const revokedClients = [...new Set([...consents, ...refreshTokens].map((row) => row.clientId))];
  if (revokedClients.length > 0) {
    await query(
      `insert into "${BETTER_AUTH_SCHEMA}"."mcpOAuthClientActivity" ("clientId", "lastGrantEndedAt")
       select registered."clientId", now() from "${BETTER_AUTH_SCHEMA}"."oauthClient" registered
        where registered."clientId" = any($1::text[])
          and not exists (select 1 from "${BETTER_AUTH_SCHEMA}"."oauthConsent" consent where consent."clientId" = registered."clientId")
       on conflict ("clientId") do update set "lastGrantEndedAt" = excluded."lastGrantEndedAt"`,
      [revokedClients],
    );
  }
  return consents.length + refreshTokens.length > 0;
}

/** A pg client's `query`, answering the rows only. */
function rowsOf(client: PoolClient): AuthSqlQuery {
  return async <R extends object>(sql: string, params?: unknown[]) => (await client.query<R>(sql, params)).rows;
}

/**
 * Take back everything `userId` gave `clientId`: the consent, every refresh token (revoked, so a
 * rotation cannot revive it) and any stored access token. The client's own JWT access tokens die
 * with the consent, because `middleware/mcp-auth.ts` looks it up on every call. Touches only
 * this person's rows; the client stays registered for anyone else who uses it. False when there
 * was nothing to revoke.
 */
export const revokeMcpOAuthGrant = async (userId: string, clientId: string): Promise<boolean> => revokeGrants(userId, clientId);

/** Take back every OAuth grant `userId` gave, on every client: after a password change or reset, or signing out everywhere. */
export const revokeAllMcpOAuthGrants = async (userId: string): Promise<void> => {
  await revokeGrants(userId, null);
};

/**
 * The store-review account's better-auth user (`pnpm review:seed`), on better-auth's own pool. A
 * new password there takes back every OAuth grant, as a password reset does, in the transaction
 * that saves the password: both happen, or neither.
 */
export const betterAuthReviewUserPort: ReviewAuthUserPort = createReviewAuthUserPort(
  {
    transaction: async (run) => {
      const client = await betterAuthPool.connect();
      try {
        await client.query('begin');
        const result = await run(rowsOf(client));
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },
  },
  { revokeGrants: async (query, userId) => { await revokeGrantsWith(query, userId, null); } },
);

/**
 * Whether `clientId` is a registered OAuth client, checked before a consent is stored for it. The
 * lookup waits on the lock the daily prune holds while it removes a client
 * (`pruneUnusedMcpOAuthClients`), so a client being removed reads as gone rather than failing the
 * consent's foreign key afterwards.
 */
export const isMcpOAuthClientRegistered = async (clientId: string): Promise<boolean> => {
  const { rows } = await betterAuthPool.query(
    `select 1 from "${BETTER_AUTH_SCHEMA}"."oauthClient" where "clientId" = $1 for key share`,
    [clientId],
  );
  return rows.length > 0;
};

/** Someone consented to `clientId`: it holds a grant again, so it no longer counts as disconnected. */
export const clearMcpOAuthClientGrantEnd = async (clientId: string): Promise<void> => {
  await betterAuthPool.query(
    `update "${BETTER_AUTH_SCHEMA}"."mcpOAuthClientActivity" set "lastGrantEndedAt" = null where "clientId" = $1 and "lastGrantEndedAt" is not null`,
    [clientId],
  );
};
