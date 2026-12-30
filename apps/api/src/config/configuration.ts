/**
 * The single validated entry point for environment configuration.
 *
 * ## Why this exists
 *
 * Without one validated entry point, secrets end up non-null-asserted, defaulted to `''`, or
 * thrown lazily from deep inside a request handler. Three consequences this module prevents:
 *
 *   1. **Missing secrets stay hidden.** `EODHD_API_KEY` is only consulted on the first
 *      market-data call. On `prod-worker`, whose only consumers are two scheduled price
 *      jobs, that call may not happen for weeks — so a key missing on one of four
 *      independent Coolify scopes is invisible until a job silently dies.
 *   2. **Silent degradation.** A missing required integration setting could collapse an
 *      issuer or endpoint to `''` rather than failing.
 *   3. **Import-order fragility.** ESM evaluates static imports before the importing module
 *      body, so an `assertEnv` call placed *after* a top-level `import './app'` cannot
 *      validate the dependencies it pulled in.
 *
 * ## The design
 *
 * - `loadConfiguration(role, source)` is **pure** — it takes a frozen source object as a
 *   parameter. Tests pass an explicit object; production callers pass the result of
 *   `bootConfiguration`.
 * - **Per-role and per-operation schemas.** The API must never demand `POSTHOG_API_KEY`;
 *   migrations and operational scripts validate exactly what they need and nothing else.
 * - **One aggregated error.** Every problem is reported at once, not one redeploy at a
 *   time. The error never includes secret values.
 * - `bootConfiguration(role)` is the **only** place in the codebase that reads
 *   `process.env` (after `loadDotenv` fills it from `.env`). The returned value is deeply immutable.
 * - Migration status: this module is the destination. `utils/constants.ts` and
 *   direct `loadDotenv()` calls at import time are old readers still kept for compatibility;
 *   the ESLint restriction plus source-scan test reject new direct readers.
 */
import { z } from 'zod';

import { CRYPTO_EXPLORER_ENV, isCryptoExplorerUrl } from './crypto-explorers';
import { databaseUrlProblem, parseDatabaseUrl } from './database-target';
import { defaultBrowserOrigins, resolveAppUrl } from './instance-urls';
import { isInternalEmailList } from './internal-account';
import { loadDotenv } from './load-dotenv';
import { parseMarketDataProviders } from './market-data-providers';
import { isMerchantLogoTemplate } from './merchant-logo-template';
import { parseTrustProxy, TrustProxyError } from './trust-proxy';

export interface ConfigurationIssue {
  readonly code: 'conflict' | 'invalid-format' | 'invalid-value' | 'missing' | 'role-invariant';
  readonly message: string;
  readonly path: string;
}

export type ConfigurationSource = Readonly<Record<string, string | undefined>>;

export class ConfigurationError extends Error {
  readonly issues: readonly ConfigurationIssue[];
  readonly role: ConfigurationRole;

  constructor(role: ConfigurationRole, issues: readonly ConfigurationIssue[]) {
    super(
      `Invalid configuration for the ${role} target. Fix all of the following:\n`
      + issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join('\n'),
    );
    this.name = 'ConfigurationError';
    this.role = role;
    this.issues = issues;
  }
}

// -- Reusable primitives ---------------------------------------------------

const nonEmpty = (description: string) => z.string({ error: description }).trim().min(1, description);

const base64Key = (bytes: number, description: string) => z.string({ error: description }).trim()
  .refine((value) => {
    if (!/^[a-z0-9+/]+={0,2}$/i.test(value)) return false;
    return Buffer.from(value, 'base64').length === bytes;
  }, `${description} (must be base64 decoding to exactly ${bytes} bytes; generate with \`openssl rand -base64 ${bytes}\`)`);

/** An explorer base URL: https only, no credentials, query or fragment. */
const cryptoExplorerUrl = (name: string, example: string) => z.string().trim()
  .refine(isCryptoExplorerUrl, `${name} must be an https URL without credentials, query or fragment (${example})`)
  .optional();
const httpUrl = (description: string) => z.string().trim().pipe(z.url(description))
  .refine((v) => v.startsWith('http://') || v.startsWith('https://'), `${description} (must be http or https)`);

const positiveInt = (description: string) => z.string().trim()
  .refine((v) => /^\d+$/.test(v) && Number(v) > 0, `${description} (must be a positive integer)`);

const wholeNumber = (description: string) => z.string().trim()
  .refine((v) => /^\d+$/.test(v), `${description} (must be a whole number, 0 or more)`);

const fraction = (description: string, max: number) => z.string().trim()
  .refine((v) => /^\d+(?:\.\d+)?$/.test(v) && Number(v) <= max, `${description} (must be a fraction from 0 to ${max}, such as 0.02 for 2 percent)`);

const positiveNumber = (description: string) => z.string().trim()
  .refine((v) => /^\d+(?:\.\d+)?$/.test(v) && Number.isFinite(Number(v)) && Number(v) > 0, `${description} (must be a finite positive number, such as 6)`);

const boolFlag = (description: string) => z.enum(['1', '0', 'true', 'false', 'on', 'off', 'yes', 'no'], {
  error: `${description} (must be one of 1/0/true/false/on/off/yes/no)`,
});

// -- Runtime and shared schema --------------------------------------------

// What decides the app environment (`buildRuntime`): all the migration and ORM CLI targets read
// of the runtime block.
const appEnvironmentSchema = z.object({
  APP_ENV: z.string().trim().optional(),
  DEPLOY_ENV: z.string().trim().optional(),
  NODE_ENV: z.enum(['development', 'production', 'staging', 'test']).default('development'),
});

// The database, given as DATABASE_URL or as DB_*, never both (`config/database-target.ts`).
const databaseSchema = z.object({
  DATABASE_URL: z.string().trim().optional(),
  DB_DATABASE: z.string().trim().optional(),
  DB_HOST: z.string().trim().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_PORT: z.string().trim().optional(),
  DB_USERNAME: z.string().trim().optional(),
  // libpq's server options, which `pg` would read itself if the pools did not pass their own
  // (`database/read-committed.ts` puts them first).
  PGOPTIONS: z.string().trim().optional(),
});

const runtimeSchema = z.object({
  ...appEnvironmentSchema.shape,
  ACCOUNT_AUTO_SYNC_MAX_ENQUEUED: positiveInt('Account auto-sync enqueue cap').optional(),
  API_URL: httpUrl('API base URL').optional(),
  APP_URL: httpUrl('Web app base URL').optional(),
  CORS_ALLOWED_ORIGINS: z.string().trim().optional(),
  // Minutes a due job may wait before `GET /v1/health/ready` reports the queue as backed up.
  HEALTH_MAX_JOB_AGE_MINUTES: positiveInt('Readiness maximum job age').optional(),
  // The most people in one household, owner and pending invites included (`config/household.ts`).
  HOUSEHOLD_MAX_MEMBERS: positiveInt('Household member cap').optional(),
  INSTANCE_NAME: z.string().trim().optional(),
  MIN_APP_VERSION: z.string().trim().regex(/^\d+\.\d+\.\d+$/u, 'MIN_APP_VERSION must be a semver version such as 2.1.0').optional(),
  PGBOSS_SCHEDULER_MODE: z.enum(['off', 'internal-allowlist', 'live']).optional(),
  PGBOSS_SUPERVISE_TIMEOUT_MS: positiveInt('Worker supervise timeout').optional(),
  PORT: positiveInt('HTTP port').optional(),
  PRIVACY_POLICY_URL: z.string().trim().optional(),
  PUBLIC_DIAGNOSTICS_ENABLED: boolFlag('Public diagnostics flag').optional(),
  SIGNUP_MODE: z.enum(['open', 'invite', 'closed']).optional(),
  // The largest PDF statement, in bytes and pages, an import reads (`config/statement-import.ts`).
  // Read by the API (the upload link) and the worker (the read).
  STATEMENT_IMPORT_MAX_BYTES: positiveInt('PDF statement size limit in bytes').optional(),
  STATEMENT_IMPORT_MAX_PAGES: positiveInt('PDF statement page limit').optional(),
  // The local, token-free categorizer (`services/transaction/bayes-categorizer.ts`). On unless
  // explicitly disabled; it sends nothing to a model, so it also runs for a person who hid AI.
  TRANSACTION_BAYES_CATEGORIZATION_ENABLED: boolFlag('Local Bayes categorization flag').optional(),
  TRANSACTION_BAYES_MIN_MARGIN: fraction('Local Bayes minimum posterior margin', 1).optional(),
  TRANSACTION_BAYES_MIN_POSTERIOR: fraction('Local Bayes minimum posterior', 1).optional(),
  // How far the converted outgoing half of a cross-currency transfer may be from the incoming half
  // (`services/transaction/transfer-matching.service.ts`). Read by the API and the worker.
  TRANSFER_MATCH_FX_TOLERANCE: fraction('Cross-currency transfer matching tolerance', 0.25).optional(),
  TRUST_PROXY: z.string().trim().superRefine((value, ctx) => {
    try {
      parseTrustProxy(value);
    } catch (error) {
      if (!(error instanceof TrustProxyError)) throw error;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: error.message });
    }
  }).optional(),
  WORKER_HEALTH_PORT: positiveInt('Worker health port').optional(),
});

// better-auth / social sign-in. Every key is optional: Apple and Google sign-in are each
// independently optional, and the worker never constructs better-auth. Requiredness is
// enforced where the value is consumed (`IS_PRODUCTION_LIKE` secret check in
// `services/auth/better-auth.ts`), mirroring how the `database` block validates at its use.
const authSchema = z.object({
  APPLE_CLIENT_ID: z.string().trim().optional(),
  APPLE_CLIENT_SECRET: z.string().trim().optional(),
  APPLE_NATIVE_AUDIENCE: z.string().trim().optional(),
  AUTH_COOKIE_DOMAIN: z.string().trim().optional(),
  AUTH_COOKIE_PREFIX: z.string().trim().regex(/^[\w.-]+$/u, 'AUTH_COOKIE_PREFIX may only contain letters, digits, dots, dashes and underscores').optional(),
  BETTER_AUTH_SECRET: z.string().trim().optional(),
  BETTER_AUTH_URL: httpUrl('Better Auth base URL').optional(),
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_NATIVE_AUDIENCE: z.string().trim().optional(),
  // Single sign-on through an OpenID Connect provider (`services/auth/oidc.ts`). The issuer,
  // client id and secret turn it on together; every other OIDC_* key needs them (`oidcIssues`).
  OIDC_ADMIN_GROUPS: z.string().trim().optional(),
  OIDC_ALLOW_UNVERIFIED_EMAIL: boolFlag('OIDC unverified-email flag').optional(),
  OIDC_ALLOWED_GROUPS: z.string().trim().optional(),
  OIDC_AUTO_SIGNUP: boolFlag('OIDC automatic sign-up flag').optional(),
  OIDC_CLIENT_ID: z.string().trim().optional(),
  OIDC_CLIENT_SECRET: z.string().trim().optional(),
  OIDC_DISPLAY_NAME: z.string().trim().max(60, 'OIDC_DISPLAY_NAME must be at most 60 characters').optional(),
  OIDC_GROUPS_CLAIM: z.string().trim().optional(),
  OIDC_ISSUER: z.string().trim().refine(isSecureIssuer, 'OIDC_ISSUER must be an https URL (http only on localhost or 127.0.0.1)').optional(),
  OIDC_ONLY: boolFlag('OIDC-only sign-in flag').optional(),
  OIDC_SCOPES: z.string().trim().refine((value) => splitList(value, /\s+/u).includes('openid'), 'OIDC_SCOPES must include openid').optional(),
  OIDC_TRUST_IDP_MFA: boolFlag('OIDC trust-provider-MFA flag').optional(),
});

// Third-party integrations are all optional: a self-hosted install boots with Postgres and its own
// secrets, and each feature whose integration is unset reports itself disabled (`GET /v1/configs`).
// What *is* validated is the shape of a value that is present.
const sharedSchema = z.object({
  ...databaseSchema.shape,
  AWS_ACCESS_KEY_ID: z.string().trim().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().trim().optional(),
  CREDENTIAL_ENCRYPTION_KEY_V1: base64Key(32, 'Enable Banking credential encryption key is required'),
  EMAIL_OPT_OUT_SIGNING_SECRET: nonEmpty('Unsubscribe-link signing secret is required (minted by worker emails, verified by the API)'),
  // Accepts a Sandbox application as a person's own credential (`enable-banking-application-check.ts`). Development only.
  ENABLE_BANKING_ALLOW_SANDBOX: boolFlag('Enable Banking sandbox flag').optional(),
  // The instance-wide Enable Banking credential (`config/enable-banking-instance.ts`), read by the
  // API (linking) and the worker (syncing). The two turn it on together; `config/env.ts` reads the
  // key file at start-up and refuses one that is unreadable or not an RSA private key.
  ENABLE_BANKING_APP_ID: z.string().trim().optional(),
  ENABLE_BANKING_PRIVATE_KEY_FILE: z.string().trim().optional(),
  // Lifts the single-household limit on the instance credential (`instance-credential-policy.ts`).
  ENABLE_BANKING_PRODUCTION_CONTRACT: boolFlag('Enable Banking production contract flag').optional(),
  // The bearer token for an Expo project with enhanced push security (`config/push.ts`). Optional.
  EXPO_ACCESS_TOKEN: z.string().trim().optional(),
  S3_BUCKET: z.string().trim().optional(),
  S3_ENDPOINT: httpUrl('S3 endpoint').optional(),
  S3_FORCE_PATH_STYLE: boolFlag('S3 path-style flag').optional(),
  S3_PUBLIC_ENDPOINT: httpUrl('S3 public endpoint').optional(),

  S3_REGION: z.string().trim().optional(),

  // AI: Azure, Anthropic or any OpenAI-compatible endpoint (see services/ai/ai-provider.ts).
  AI_API_KEY: z.string().trim().optional(),
  AI_BASE_URL: httpUrl('AI base URL').optional(),
  AI_MODEL: z.string().trim().optional(),
  AI_MODEL_ASSISTANT: z.string().trim().optional(),
  AI_MODEL_CSV_MAPPING: z.string().trim().optional(),
  AI_MODEL_ENRICHMENT: z.string().trim().optional(),
  AI_MODEL_MONTHLY_STORY: z.string().trim().optional(),
  AI_MODEL_OCR: z.string().trim().optional(),
  AI_MODEL_STATEMENT_IMPORT: z.string().trim().optional(),
  AI_PROVIDER: z.string().trim().toLowerCase().pipe(z.enum(['anthropic'])).optional(),
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  AZURE_AI_FOUNDRY_API_KEY: z.string().trim().optional(),
  AZURE_AI_FOUNDRY_API_VERSION: z.string().trim().optional(),
  AZURE_AI_FOUNDRY_ENDPOINT: httpUrl('Azure AI Foundry endpoint').optional(),
  AZURE_OPENAI_API_KEY: z.string().trim().optional(),
  AZURE_OPENAI_API_VERSION: z.string().trim().optional(),
  AZURE_OPENAI_DEPLOYMENT: z.string().trim().optional(),
  AZURE_OPENAI_ENDPOINT: httpUrl('Azure OpenAI endpoint').optional(),
  AZURE_OPENAI_OCR_DEPLOYMENT: z.string().trim().optional(),
  AZURE_OPENAI_STATEMENT_IMPORT_DEPLOYMENT: z.string().trim().optional(),
  EODHD_API_KEY: z.string().trim().optional(),
  // Crypto wallets (`config/crypto-explorers.ts`): the block explorer each chain reads balances
  // from. Read by the API (the feature is on) and the worker (the sync). Unset: off, nothing sent.
  CRYPTO_BTC_EXPLORER_URL: cryptoExplorerUrl(CRYPTO_EXPLORER_ENV.bitcoin, 'mempool.space / Esplora API root, such as https://mempool.example.org/api'),
  CRYPTO_ETH_EXPLORER_URL: cryptoExplorerUrl(CRYPTO_EXPLORER_ENV.ethereum, 'Blockscout root, such as https://blockscout.example.org'),
  // The market-data providers to ask, in order (`services/market-data/registry.ts`). Read by the
  // API and the worker's price jobs; unset means EODHD for prices and Yahoo Finance for reports.
  MARKET_DATA_PROVIDERS: z.string().superRefine((value, ctx) => {
    const parsed = parseMarketDataProviders(value);
    if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.error });
  }).optional(),

  // Defaults live in jobs/pgboss.config.ts.
  PGBOSS_MIGRATE: boolFlag('pg-boss migrate flag').optional(),
  PGBOSS_PERSIST_WARNINGS: boolFlag('pg-boss persist-warnings flag').optional(),
  PGBOSS_SCHEDULE: boolFlag('pg-boss schedule flag').optional(),
  PGBOSS_SCHEMA: z.string().trim().regex(/^[a-z_][a-z0-9_]*$/u, 'pg-boss schema must be a plain identifier').optional(),
  PGBOSS_SUPERVISE: boolFlag('pg-boss supervise flag').optional(),

  // Email: Resend, SMTP or (unset) the log driver — see services/email/email-transport.ts.
  EMAIL_DRIVER: z.enum(['log', 'resend', 'smtp']).optional(),
  EMAIL_FROM: z.string().trim().pipe(z.email('Email sender must be a valid address')).optional(),
  EMAIL_FROM_NAME: z.string().trim().optional(),
  RESEND_API_KEY: z.string().trim().optional(),
  // Deprecated aliases of EMAIL_FROM / EMAIL_FROM_NAME, still read as fallbacks by
  // `emailSender` because the hosted instance sets them. Remove once it is renamed.
  RESEND_FROM_EMAIL: z.string().trim().pipe(z.email('Resend from-address must be a valid email')).optional(),
  RESEND_FROM_NAME: z.string().trim().optional(),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_PORT: positiveInt('SMTP port').optional(),
  SMTP_SECURE: boolFlag('SMTP implicit-TLS flag').optional(),
  SMTP_USER: z.string().trim().optional(),
  SUPPORT_EMAIL: z.string().trim().pipe(z.email('Support inbox must be a valid address')).optional(),
});

const apiSchema = sharedSchema.extend({
  ...authSchema.shape,
  ADMIN_API_KEY: nonEmpty('Admin API key is required (admin routes fail closed without it)'),
  AI_DAILY_LIMIT_ASSISTANT: wholeNumber('Daily assistant messages per household').optional(),
  AI_DAILY_LIMIT_CSV_MAPPING: wholeNumber('Daily AI CSV column mappings per household').optional(),
  AI_DAILY_LIMIT_OCR: wholeNumber('Daily receipt scans per household').optional(),
  AI_DAILY_LIMIT_STATEMENT_IMPORT: wholeNumber('Daily PDF statement imports per household').optional(),
  AI_REQUIRES_VERIFIED_EMAIL: boolFlag('AI verified-email requirement').optional(),
  // One-click sign-in to the read-only demo account (`config/demo.ts`). Off unless set.
  DEMO_SIGN_IN_ENABLED: boolFlag('Demo sign-in flag').optional(),
  INTERNAL_SERVICE_API_KEY: nonEmpty('Internal service key is required'),
  // Merchant logo lookup (`services/transaction/merchant-logo.ts`): an https URL with `{domain}`,
  // fetched by the API (never by clients) for a merchant's website domain. Unset: off.
  MERCHANT_LOGO_URL_TEMPLATE: z.string().trim()
    .refine(isMerchantLogoTemplate, 'Merchant logo URL template (must be an https URL whose path or query holds {domain}, such as https://logos.example.com/{domain}.png)')
    .optional(),
  RECAPTCHA_SECRET_KEY: z.string().trim().optional(),
  SIGNUP_RECAPTCHA_SECRET_KEY: z.string().trim().optional(),
  // Sign-up protection (`config/signup-guard.ts`, which also checks how they combine). All off unless set.
  ANDROID_APP_PACKAGE: z.string().trim().optional(),
  APP_ATTEST_ALLOW_DEVELOPMENT: boolFlag('App Attest development-environment flag').optional(),
  APP_ATTEST_ALLOW_DEVELOPMENT_IN_PRODUCTION: boolFlag('App Attest development-environment override for production').optional(),
  IOS_APP_BUNDLE_ID: z.string().trim().optional(),
  IOS_APP_TEAM_ID: z.string().trim().optional(),
  PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER: z.string().trim().optional(),
  PLAY_INTEGRITY_DAILY_DECODE_LIMIT: positiveInt('Play Integrity decodes a day').optional(),
  PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE: z.string().trim().optional(),
  SIGNUP_APP_ATTESTATION_REQUIRED: boolFlag('Sign-up app attestation requirement').optional(),
  SIGNUP_APP_UNATTESTED_HOURLY_LIMIT: positiveInt('App sign-ups without an attestation an hour').optional(),
  SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES: z.string().trim().optional(),
  SIGNUP_RECAPTCHA_ENABLED: boolFlag('Sign-up reCAPTCHA flag').optional(),
  SPONSOR_URL: httpUrl('Sponsor page URL').optional(),
});

const workerSchema = sharedSchema.extend({
  // The team's own accounts, marked in product analytics (`internal-account.ts`).
  ANALYTICS_INTERNAL_EMAILS: z.string().trim()
    .refine(isInternalEmailList, 'ANALYTICS_INTERNAL_EMAILS must be addresses or @domains separated by commas, such as ana@example.com,@example.org')
    .optional(),
  // Minimum hours between unattended bank syncs per connection
  // (`services/account/account-auto-sync-scheduler.service.ts`). PSD2 lets a bank cap
  // unattended access at four calls a day per account, so 6 or more keeps one app inside it.
  BANK_SYNC_MIN_INTERVAL_HOURS: positiveNumber('Minimum unattended bank sync interval').optional(),
  // Days before a credit-card statement's due date its payment reminder goes out
  // (`services/account/credit-card-due-reminder.service.ts`).
  CREDIT_CARD_DUE_REMINDER_DAYS: wholeNumber('Credit card due reminder lead days').optional(),
  ENABLE_PGBOSS_DEMO_DATA_REFRESH: boolFlag('Demo-data refresh flag (worker only)').optional(),
  HETRIX_WORKER_HEARTBEAT_URL: z.string().trim().optional(),
  PGBOSS_QUEUE_DEPTH_MONITOR_ENABLED: boolFlag('Queue depth monitor flag').optional(),
  POSTHOG_API_KEY: z.string().trim().optional(),
  POSTHOG_HOST: httpUrl('PostHog host').optional(),
  TRANSACTION_ENRICHMENT_GPT_MODEL_VERSION: z.string().trim().optional(),
});

// -- Operation schemas -----------------------------------------------------

// Migrations and the MikroORM CLI (`mikro-orm.config.ts`, `migrate.ts`) read the database and the
// app environment, and nothing else validated here: no migration or seeder reads a secret or an
// integration setting. The seeders that create users go through better-auth, which checks its own
// settings when it loads. Requiring the app's secrets here made running a migration need them.
const migrationSchema = databaseSchema.extend(appEnvironmentSchema.shape);

const ormCliSchema = migrationSchema;

const localDbGuardSchema = z.object({
  ALLOW_REMOTE_WRITE: boolFlag('Allow remote write flag').optional(),
  DB_DATABASE: z.string().trim().optional(),
  DB_HOST: z.string().trim().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_PORT: z.string().trim().optional(),
  DB_USERNAME: z.string().trim().optional(),
  // libpq's server options, which `pg` would read itself if the pools did not pass their own
  // (`database/read-committed.ts` puts them first).
  PGOPTIONS: z.string().trim().optional(),
});

const recoverySchema = sharedSchema.extend({
  PGBOSS_RECOVERY_DRY_RUN: boolFlag('Recovery dry-run flag'),
});

const portfolioImportSmokeSchema = sharedSchema;

// -- Helpers ---------------------------------------------------------------

function bool(value: string | undefined): boolean {
  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}

function splitList(value: string, separator: RegExp): string[] {
  return value.split(separator).map((item) => item.trim()).filter((item) => item !== '');
}

/** https, or plain http on the machine itself (a provider run beside the API for testing). */
function isSecureIssuer(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
}

const OIDC_REQUIRED = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const;

/**
 * A half-configured OIDC provider fails the boot instead of quietly turning sign-in off: an
 * operator who set `OIDC_ONLY` or `OIDC_ADMIN_GROUPS` expects single sign-on to be on.
 */
export type OidcConfiguration = NonNullable<ReturnType<typeof buildOidc>>;

function buildAuth(parsed: z.infer<typeof authSchema>) {
  return {
    appleClientId: parsed.APPLE_CLIENT_ID ?? null,
    appleClientSecret: parsed.APPLE_CLIENT_SECRET ?? null,
    appleNativeAudience: parsed.APPLE_NATIVE_AUDIENCE ?? null,
    betterAuthSecret: parsed.BETTER_AUTH_SECRET ?? null,
    betterAuthUrl: parsed.BETTER_AUTH_URL ?? null,
    cookieDomain: parsed.AUTH_COOKIE_DOMAIN ?? null,
    googleClientId: parsed.GOOGLE_CLIENT_ID ?? null,
    googleClientSecret: parsed.GOOGLE_CLIENT_SECRET ?? null,
    googleNativeAudience: parsed.GOOGLE_NATIVE_AUDIENCE ?? null,
    oidc: buildOidc(parsed),
  };
}

function buildDatabase(parsed: z.infer<typeof databaseSchema>) {
  if (parsed.DATABASE_URL) {
    // The target as `pg` reads the URL (`parseDatabaseUrl`); the password stays in the URL.
    const target = parseDatabaseUrl(parsed.DATABASE_URL);
    return {
      connectionString: parsed.DATABASE_URL,
      database: (target?.database ?? null),
      host: (target?.host ?? null),
      password: null as null | string,
      pgOptions: parsed.PGOPTIONS ?? null,
      port: (target?.port ?? null),
      username: (target?.username ?? null),
    };
  }
  if (parsed.DB_HOST && parsed.DB_PORT && parsed.DB_DATABASE && parsed.DB_USERNAME) {
    return {
      connectionString: null as null | string,
      database: parsed.DB_DATABASE,
      host: parsed.DB_HOST,
      password: parsed.DB_PASSWORD ?? null,
      pgOptions: parsed.PGOPTIONS ?? null,
      port: Number(parsed.DB_PORT),
      username: parsed.DB_USERNAME,
    };
  }
  return {
    connectionString: null,
    database: null,
    host: null,
    password: null,
    pgOptions: parsed.PGOPTIONS ?? null,
    port: null,
    username: null,
  } as const;
}

function buildIntegrations(parsed: z.infer<typeof sharedSchema>) {
  return {
    azureAiFoundry: {
      apiKey: parsed.AZURE_AI_FOUNDRY_API_KEY,
      apiVersion: parsed.AZURE_AI_FOUNDRY_API_VERSION,
      endpoint: parsed.AZURE_AI_FOUNDRY_ENDPOINT,
    },
    azureOpenAi: {
      apiKey: parsed.AZURE_OPENAI_API_KEY,
      apiVersion: parsed.AZURE_OPENAI_API_VERSION,
      deployment: parsed.AZURE_OPENAI_DEPLOYMENT,
      endpoint: parsed.AZURE_OPENAI_ENDPOINT,
      ocrDeployment: parsed.AZURE_OPENAI_OCR_DEPLOYMENT,
    },
    credentialEncryptionKey: parsed.CREDENTIAL_ENCRYPTION_KEY_V1,
    emailOptOutSigningSecret: parsed.EMAIL_OPT_OUT_SIGNING_SECRET,
    eodhdApiKey: parsed.EODHD_API_KEY,
    marketDataProviders: marketDataProviders(parsed.MARKET_DATA_PROVIDERS),
    resend: {
      apiKey: parsed.RESEND_API_KEY,
    },
    s3: {
      accessKeyId: parsed.AWS_ACCESS_KEY_ID,
      secretAccessKey: parsed.AWS_SECRET_ACCESS_KEY,
    },
  };
}

function buildOidc(parsed: z.infer<typeof authSchema>) {
  const { OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret, OIDC_ISSUER: issuer } = parsed;
  if (!issuer || !clientId || !clientSecret) return null;
  return {
    /** Members of any of these groups are instance admins; empty leaves the admin flag alone. */
    adminGroups: splitList(parsed.OIDC_ADMIN_GROUPS ?? '', /,/u),
    allowUnverifiedEmail: bool(parsed.OIDC_ALLOW_UNVERIFIED_EMAIL),
    /** Only members of these groups (or of `adminGroups`) may sign in; empty allows everyone. */
    allowedGroups: splitList(parsed.OIDC_ALLOWED_GROUPS ?? '', /,/u),
    autoSignup: bool(parsed.OIDC_AUTO_SIGNUP),
    clientId,
    clientSecret,
    discoveryUrl: `${issuer.replace(/\/+$/u, '')}/.well-known/openid-configuration`,
    displayName: parsed.OIDC_DISPLAY_NAME ?? 'SSO',
    groupsClaim: parsed.OIDC_GROUPS_CLAIM ?? 'groups',
    issuer,
    only: bool(parsed.OIDC_ONLY),
    scopes: splitList(parsed.OIDC_SCOPES ?? 'openid email profile', /\s+/u),
    trustIdpMfa: bool(parsed.OIDC_TRUST_IDP_MFA),
  };
}

function buildPgBoss(parsed: z.infer<typeof sharedSchema>) {
  return {
    connectionString: parsed.DATABASE_URL ?? null,
    migrate: bool(parsed.PGBOSS_MIGRATE),
    persistWarnings: bool(parsed.PGBOSS_PERSIST_WARNINGS),
    schedule: bool(parsed.PGBOSS_SCHEDULE),
    schema: parsed.PGBOSS_SCHEMA,
    supervise: bool(parsed.PGBOSS_SUPERVISE),
  };
}

function buildRuntime(parsed: Partial<Pick<z.infer<typeof runtimeSchema>, 'PORT' | 'PUBLIC_DIAGNOSTICS_ENABLED'>> & z.infer<typeof appEnvironmentSchema>) {
  const nodeEnv = parsed.NODE_ENV;
  const appEnv = parseAppEnvironment(parsed.APP_ENV ?? parsed.DEPLOY_ENV ?? nodeEnv);
  const isProductionLike = appEnv === 'production' || appEnv === 'staging';
  return {
    appEnv,
    diagnosticsEnabled: bool(parsed.PUBLIC_DIAGNOSTICS_ENABLED),
    isDev: appEnv === 'development',
    isProduction: appEnv === 'production',
    isProductionLike,
    isStaging: appEnv === 'staging',
    isTest: appEnv === 'test',
    nodeEnv,
    port: parsed.PORT ? Number(parsed.PORT) : null,
    shouldDebugSql: appEnv === 'development',
  };
}

function freeze<T>(value: T): T {
  if (Array.isArray(value)) return Object.freeze(value.map(freeze)) as unknown as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const next: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      next[key] = freeze(inner);
    }
    return Object.freeze(next) as unknown as T;
  }
  return value;
}

function marketDataProviders(raw: string | undefined) {
  const parsed = parseMarketDataProviders(raw);
  // The schema already refused an invalid list.
  return parsed.ok ? [...parsed.ids] : [];
}

function oidcIssues(parsed: z.infer<typeof authSchema>): ConfigurationIssue[] {
  // An absent optional key is not in the parsed object at all.
  if (!Object.keys(parsed).some((key) => key.startsWith('OIDC_'))) return [];
  return OIDC_REQUIRED.filter((key) => !parsed[key]).map((key) => ({
    code: 'missing' as const,
    message: `${key} is required when any OIDC_* variable is set (OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET turn single sign-on on together)`,
    path: key,
  }));
}

function parseAppEnvironment(value: string | undefined): 'development' | 'production' | 'staging' | 'test' {
  const candidate = (value ?? '').trim().toLowerCase();
  if (candidate === 'production') return 'production';
  if (candidate === 'staging') return 'staging';
  if (candidate === 'test') return 'test';
  return 'development';
}

function parseIssues(error: z.ZodError, source: ConfigurationSource): ConfigurationIssue[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    // Zod 4 does not say "Required" for an absent key (and issues carry no `input` unless
    // `reportInput` is on), so "missing" is decided from the source itself.
    const absent = issue.path.length === 1 && source[String(issue.path[0])] === undefined;
    const code: ConfigurationIssue['code'] = issue.code === 'invalid_type' && absent ? 'missing' : 'invalid-value';
    return { code, message: issue.message, path };
  });
}

// -- Result types ----------------------------------------------------------

export interface ApiConfiguration {
  readonly auth: ReturnType<typeof buildAuth>;
  readonly database: ReturnType<typeof buildDatabase>;
  readonly features: {
    readonly accountAutoSyncMaxEnqueued: null | number;
  };
  readonly http: {
    readonly corsAllowedOrigins: readonly string[];
    readonly diagnosticsEnabled: boolean;
    readonly port: null | number;
  };
  readonly integrations: ReturnType<typeof buildIntegrations>;
  readonly pgBoss: ReturnType<typeof buildPgBoss>;
  readonly role: 'api';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

export interface ConfigurationByRole {
  api: ApiConfiguration;
  migration: MigrationConfiguration;
  'operation:local-db-guard': LocalDbGuardConfiguration;
  'operation:portfolio-import-smoke': PortfolioImportSmokeConfiguration;
  'operation:recovery': RecoveryConfiguration;
  'orm-cli': OrmCliConfiguration;
  worker: WorkerConfiguration;
}

export type ConfigurationRole = keyof ConfigurationByRole;

export interface LocalDbGuardConfiguration {
  readonly allowRemoteWrite: boolean;
  readonly database: ReturnType<typeof buildDatabase>;
  readonly role: 'operation:local-db-guard';
}

export interface MigrationConfiguration {
  readonly database: ReturnType<typeof buildDatabase>;
  readonly role: 'migration';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

export interface OrmCliConfiguration {
  readonly database: ReturnType<typeof buildDatabase>;
  readonly role: 'orm-cli';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

export interface PortfolioImportSmokeConfiguration {
  readonly database: ReturnType<typeof buildDatabase>;
  readonly role: 'operation:portfolio-import-smoke';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

export interface RecoveryConfiguration {
  readonly database: ReturnType<typeof buildDatabase>;
  readonly dryRun: boolean;
  readonly pgBoss: ReturnType<typeof buildPgBoss>;
  readonly role: 'operation:recovery';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

export interface WorkerConfiguration {
  readonly database: ReturnType<typeof buildDatabase>;
  readonly health: { readonly port: null | number };
  readonly integrations: ReturnType<typeof buildIntegrations>;
  readonly jobs: {
    readonly analytics: { readonly posthogApiKey: null | string };
    readonly demoDataRefresh: boolean;
    readonly enrichment: {
      readonly gptModelVersion: null | string;
      readonly schedulerMode: 'internal-allowlist' | 'live' | 'off' | null;
    };
    readonly heartbeatEnabled: boolean;
    readonly heartbeatUrl: null | string;
    readonly queueDepthMonitorEnabled: boolean;
    readonly superviseTimeoutMs: null | number;
  };
  readonly pgBoss: ReturnType<typeof buildPgBoss>;
  readonly role: 'worker';
  readonly runtime: ReturnType<typeof buildRuntime>;
}

function defaultOrigins(runtime: ReturnType<typeof buildRuntime>, parsed: z.infer<typeof runtimeSchema>): readonly string[] {
  const explicit = parsed.CORS_ALLOWED_ORIGINS;
  if (explicit && explicit.trim().length > 0) return parseOrigins(explicit);
  return localOrigins(runtime, parsed);
}

function localOrigins(runtime: ReturnType<typeof buildRuntime>, parsed: z.infer<typeof runtimeSchema>): readonly string[] {
  const appEnv = runtime.isProduction ? 'production' : runtime.isStaging ? 'staging' : 'development';
  return defaultBrowserOrigins(appEnv, resolveAppUrl({ APP_URL: parsed.APP_URL }, appEnv));
}

function parseOrigins(value: string): readonly string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        return '';
      }
    })
    .filter((origin): origin is string => origin !== '');
}

function parseRole<R extends ConfigurationRole>(role: R, source: ConfigurationSource): ConfigurationByRole[R] {
  if (role === 'migration' || role === 'orm-cli') {
    const parsed = (role === 'migration' ? migrationSchema : ormCliSchema).safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const issues = databaseIssues(parsed.data);
    if (issues.length > 0) throw new ConfigurationError(role, issues);
    const config: MigrationConfiguration | OrmCliConfiguration = {
      database: buildDatabase(parsed.data),
      role: role === 'migration' ? 'migration' : 'orm-cli',
      runtime: buildRuntime(parsed.data),
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  const runtimeParsed = runtimeSchema.safeParse(source);
  if (!runtimeParsed.success) {
    throw new ConfigurationError(role, parseIssues(runtimeParsed.error, source));
  }
  const runtime = buildRuntime(runtimeParsed.data);

  if (role === 'api') {
    const parsed = apiSchema.safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const db = buildDatabase(parsed.data);
    const issues = [...databaseIssues(parsed.data), ...oidcIssues(parsed.data)];
    if (issues.length > 0) throw new ConfigurationError(role, issues);
    const config: ApiConfiguration = {
      auth: buildAuth(parsed.data),
      database: db,
      features: {
        accountAutoSyncMaxEnqueued: runtimeParsed.data.ACCOUNT_AUTO_SYNC_MAX_ENQUEUED
          ? Number(runtimeParsed.data.ACCOUNT_AUTO_SYNC_MAX_ENQUEUED)
          : null,
      },
      http: {
        corsAllowedOrigins: defaultOrigins(runtime, runtimeParsed.data),
        diagnosticsEnabled: runtime.diagnosticsEnabled,
        port: runtime.port,
      },
      integrations: buildIntegrations(parsed.data),
      pgBoss: buildPgBoss(parsed.data),
      role: 'api',
      runtime,
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  if (role === 'worker') {
    const parsed = workerSchema.safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const db = buildDatabase(parsed.data);
    const issues = databaseIssues(parsed.data);
    if (issues.length > 0) throw new ConfigurationError(role, issues);
    const config: WorkerConfiguration = {
      database: db,
      health: { port: runtimeParsed.data.WORKER_HEALTH_PORT ? Number(runtimeParsed.data.WORKER_HEALTH_PORT) : null },
      integrations: buildIntegrations(parsed.data),
      jobs: {
        analytics: { posthogApiKey: parsed.data.POSTHOG_API_KEY ?? null },
        demoDataRefresh: bool(parsed.data.ENABLE_PGBOSS_DEMO_DATA_REFRESH),
        enrichment: {
          gptModelVersion: parsed.data.TRANSACTION_ENRICHMENT_GPT_MODEL_VERSION ?? null,
          schedulerMode: runtimeParsed.data.PGBOSS_SCHEDULER_MODE ?? null,
        },
        heartbeatEnabled: Boolean(parsed.data.HETRIX_WORKER_HEARTBEAT_URL),
        heartbeatUrl: parsed.data.HETRIX_WORKER_HEARTBEAT_URL ?? null,
        queueDepthMonitorEnabled: bool(parsed.data.PGBOSS_QUEUE_DEPTH_MONITOR_ENABLED),
        superviseTimeoutMs: runtimeParsed.data.PGBOSS_SUPERVISE_TIMEOUT_MS ? Number(runtimeParsed.data.PGBOSS_SUPERVISE_TIMEOUT_MS) : null,
      },
      pgBoss: buildPgBoss(parsed.data),
      role: 'worker',
      runtime,
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  if (role === 'operation:local-db-guard') {
    const parsed = localDbGuardSchema.safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const db = buildDatabase(parsed.data);
    const config: LocalDbGuardConfiguration = {
      allowRemoteWrite: bool(parsed.data.ALLOW_REMOTE_WRITE),
      database: db,
      role: 'operation:local-db-guard',
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  if (role === 'operation:recovery') {
    const parsed = recoverySchema.safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const db = buildDatabase(parsed.data);
    const issues = databaseIssues(parsed.data);
    if (issues.length > 0) throw new ConfigurationError(role, issues);
    const config: RecoveryConfiguration = {
      database: db,
      dryRun: bool(parsed.data.PGBOSS_RECOVERY_DRY_RUN),
      pgBoss: buildPgBoss(parsed.data),
      role: 'operation:recovery',
      runtime,
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  if (role === 'operation:portfolio-import-smoke') {
    const parsed = portfolioImportSmokeSchema.safeParse(source);
    if (!parsed.success) throw new ConfigurationError(role, parseIssues(parsed.error, source));
    const db = buildDatabase(parsed.data);
    const issues = databaseIssues(parsed.data);
    if (issues.length > 0) throw new ConfigurationError(role, issues);
    const config: PortfolioImportSmokeConfiguration = {
      database: db,
      role: 'operation:portfolio-import-smoke',
      runtime,
    };
    return freeze(config) as ConfigurationByRole[R];
  }

  throw new ConfigurationError(role, [{ code: 'role-invariant', message: `unsupported role ${String(role)}`, path: '(role)' }]);
}

/** The database is given exactly one way, and completely (`config/database-target.ts`). */
function databaseIssues(parsed: z.infer<typeof databaseSchema>): ConfigurationIssue[] {
  const urlProblem = databaseUrlProblem(parsed);
  if (urlProblem) return [{ code: urlProblem.code, message: urlProblem.message, path: 'DATABASE_URL' }];
  const db = buildDatabase(parsed);
  if (db.connectionString) return [];
  if (db.host && db.port && db.database && db.username) return [];
  return [{ code: 'missing', message: 'set DATABASE_URL or all of DB_HOST / DB_PORT / DB_DATABASE / DB_USERNAME', path: 'database' }];
}

/**
 * Parse and validate configuration for a given role or operation.
 *
 * Pure: pass `source` to validate an arbitrary object. Throws `ConfigurationError` listing
 * *every* problem rather than only the first. The returned object is deeply immutable.
 */
export function loadConfiguration<R extends ConfigurationRole>(role: R, source: ConfigurationSource): ConfigurationByRole[R] {
  return parseRole(role, withoutEmptyValues(source));
}

/**
 * An empty or whitespace-only variable means "not set": docker compose passes `KEY=` lines in
 * .env through as "", and an optional integration left blank must not fail validation as a
 * malformed value. A required key left blank is still reported, as missing.
 */
function withoutEmptyValues(source: ConfigurationSource): ConfigurationSource {
  return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value.trim() !== ''));
}

/**
 * Parse only the better-auth / social sign-in block.
 *
 * `services/auth/better-auth.ts` runs at module-evaluation time, before the entrypoint's
 * `assertEnv('api')` (static imports evaluate first), so it cannot read the fully-booted API
 * configuration. This pure loader validates exactly the auth keys it needs and nothing else —
 * the same block exposed as `config.auth` on the API role — so a bad `BETTER_AUTH_URL` still
 * fails fast without demanding unrelated API secrets.
 */
export function loadAuthConfiguration(source: ConfigurationSource): ReturnType<typeof buildAuth> {
  const cleaned = withoutEmptyValues(source);
  const parsed = authSchema.safeParse(cleaned);
  if (!parsed.success) throw new ConfigurationError('api', parseIssues(parsed.error, cleaned));
  const issues = oidcIssues(parsed.data);
  if (issues.length > 0) throw new ConfigurationError('api', issues);
  return freeze(buildAuth(parsed.data));
}

let installed: ConfigurationByRole[keyof ConfigurationByRole] | null = null;

function readProcessSource(): ConfigurationSource {
  loadDotenv();
  return Object.freeze({ ...(process.env as Record<string, string | undefined>) });
}

/**
 * Validate the runtime configuration for the current process and return a deeply
 * immutable value.
 *
 * The sole place in the codebase permitted to read `process.env` (filled from `.env` by `loadDotenv`).
 * Subsequent calls in the same process return the cached result; calling `bootConfiguration`
 * twice with different roles throws `ConfigurationError`.
 */
export function bootConfiguration<R extends ConfigurationRole>(role: R): ConfigurationByRole[R] {
  const source = readProcessSource();
  const config = loadConfiguration(role, source);
  if (installed) {
    if (installed.role !== role) {
      throw new ConfigurationError(role, [{
        code: 'role-invariant',
        message: `bootConfiguration already ran for ${installed.role}; cannot install ${role}`,
        path: '(role)',
      }]);
    }
    return installed as ConfigurationByRole[R];
  }
  installed = config;
  return config;
}
