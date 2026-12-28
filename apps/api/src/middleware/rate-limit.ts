import * as Sentry from '@sentry/node';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, MemoryStore, rateLimit, type RateLimitInfo, type Options as RateLimitOptions } from 'express-rate-limit';
import { StatusCodes } from 'http-status-codes';

import { IS_PROD } from '@config/env';
import { mcpOAuthResourceIfEnabled } from '@service/mcp/mcp-oauth-config';
import { mcpCredentialKey } from '@service/mcp/mcp-types';
import { ERROR_CODE } from '@utils/errors';
import logger from '@utils/logger';

// One bucket shared by every endpoint would make ordinary product reads (a budget page
// fans out into a double-digit number of requests on first paint) compete for the same
// allowance as credential endpoints.
//
// The model here is: one *named family* per class of traffic, each with its own store, its
// own ceiling and its own key scope. Two rules govern the numbers:
//
//   1. Ordinary authenticated reads get a ceiling high enough that a human cannot reach it
//      by browsing, and they are keyed per authenticated identity so one office NAT cannot
//      throttle a whole company.
//   2. Anything brute-forceable — credential exchange, admin API keys, invite tokens,
//      unauthenticated public surfaces — stays strict, stays keyed on IP, and is *never*
//      relaxed by the non-production escape hatch below.

const MINUTE_MS = 60 * 1000;
const QUARTER_HOUR_MS = 15 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Outside production, relaxable families are multiplied so that a manual QA sweep over
 * every authenticated route cannot trip them.
 *
 * This is a **code constant, not configuration**. Production ignores it outright, so there
 * is no knob worth turning per environment, and an env var would only be a second place for
 * the value to disagree with itself.
 *
 * The decision is made **once, at module load, from the server-side environment only**
 * (`APP_ENV`/`DEPLOY_ENV`/`NODE_ENV` via `@config/env`). No request header, query parameter
 * or body field participates, so a caller cannot talk the API into relaxing its own
 * limits. Strict families opt out entirely — see `relaxable: false` below — so staging
 * keeps production-grade brute-force protection.
 */
const RELAXED_MULTIPLIER_OUTSIDE_PRODUCTION = 10;

export const RELAXED_MULTIPLIER = IS_PROD ? 1 : RELAXED_MULTIPLIER_OUTSIDE_PRODUCTION;

interface CreateRateLimiterOptions {
  family: RateLimitFamilyName;
  /** Server-side predicate for traffic that must never be counted (the container healthcheck). */
  skip?: (req: Request) => boolean;
}

interface RateLimitFamily {
  /** Requests allowed per window in production. */
  limit: number;
  /** When true, the ceiling is multiplied outside production. Strict families must stay false. */
  relaxable: boolean;
  /**
   * `identity` keys on the authenticated better-auth user id (or the app user key) and only
   * falls back to IP.
   * `ip` always keys on the source address — correct for unauthenticated/credential surfaces.
   * `token` keys on the personal API token's row id, so one token cannot exhaust another's
   * budget and a token's traffic never competes with the owner's browser session. The calendar
   * feed's token is resolved before its limiter and keys the same way.
   */
  scope: 'identity' | 'ip' | 'token';
  windowMs: number;
}

export const RATE_LIMIT_FAMILIES = {
  /**
   * `/v1/admin` and the gated Swagger UI. Unauthenticated scanners hammer these constantly
   * and every rejection would otherwise become a Sentry event.
   * Five attempts per quarter hour per IP against an `x-api-key` compare — never relaxed.
   */
  adminApi: { limit: 5, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * Personal API token traffic. A token gets its own budget, keyed by the token row, so a
   * script cannot drain the owner's browser allowance and two tokens cannot starve each
   * other. Sized like the ordinary read family: a dashboard polling every minute stays far
   * below it, while a runaway loop is still bounded.
   */
  apiToken: { limit: 1200, relaxable: true, scope: 'token', windowMs: QUARTER_HOUR_MS },

  /**
   * `/v1/assistant` mutations — the LLM calls that cost money per request. Well above any
   * human chat cadence, well below a scripted drain of the AI budget. The router's cheap
   * GETs (consent, audit log) ride the ordinary `read` family instead.
   */
  assistant: { limit: 60, relaxable: true, scope: 'identity', windowMs: QUARTER_HOUR_MS },

  /**
   * `/api/auth/app-attestation/*` — the mobile app's sign-up attestation: a challenge (a row in
   * better-auth's verification table) and its check (an App Attest verification, or a call to
   * Google's Play Integrity API). A sign-up takes two requests, a few more on a retry. Public and
   * pre-account, so IP-keyed and never relaxed.
   */
  appAttestation: { limit: 30, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * `POST /api/auth/app-attestation/verify` from Android, on top of `appAttestation`: each one may
   * send a token to Google's Play Integrity API, whose daily quota every Android sign-up on the
   * server shares (`PLAY_INTEGRITY_DAILY_DECODE_LIMIT`). A sign-up checks once, a retry or two
   * more; this keeps one address from spending more than a sliver of the day's decodes. Counted
   * inside better-auth. Never relaxed.
   */
  appAttestationAndroid: { limit: 5, relaxable: false, scope: 'ip', windowMs: HOUR_MS },

  /**
   * Password sign-ups that say they come from the mobile app (`expo-origin`) and carry no valid
   * attestation, while the server still lets app builds from before attestation through
   * (`SIGNUP_APP_ATTESTATION_REQUIRED` off; `services/auth/signup-guard.ts`). Anyone can send that
   * header, so it stands in for the captcha only on this budget: a person signs up once, a family
   * on one network a few times. Counted inside better-auth, beside its own sign-up limit. Never
   * relaxed. Each API process keeps its own count, so the server-wide hourly ceiling
   * (`SIGNUP_APP_UNATTESTED_HOURLY_LIMIT`, counted in the database) is what bounds them.
   */
  appSignupUnattested: { limit: 5, relaxable: false, scope: 'ip', windowMs: HOUR_MS },

  /**
   * `/v1/auth/callback` — the Supabase token exchange that provisions the app user.
   * Forging a token needs the HS256 secret, but this is the credential-shaped edge of the
   * API and the one place a token-replay probe would aim, so it stays IP-keyed, strict,
   * and unaffected by the non-production multiplier.
   */
  authExchange: { limit: 30, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * `GET /v1/calendar/bills.ics`. The feed token is resolved before the limiter, so the bucket is
   * keyed on its row: Google and Apple fetch every subscriber's feed from their own infrastructure,
   * and an IP-keyed bucket would put every subscriber behind one address into the same allowance.
   */
  calendarFeed: { limit: 120, relaxable: true, scope: 'token', windowMs: QUARTER_HOUR_MS },

  /**
   * Starting and downloading a full data export (`/v1/user/me/exports`): each one reads the whole
   * household. The service also allows only one export in progress and three a day per person;
   * this bounds the requests around them (status polls ride the ordinary `read` family).
   */
  dataExport: { limit: 20, relaxable: true, scope: 'identity', windowMs: HOUR_MS },

  /**
   * Starting, validating and committing a restore (`/v1/user/me/restores`): each validate or commit
   * reads a whole uploaded export in the worker. The service also allows one restore at a time and
   * ten a day per person; this bounds the requests around them (status polls ride `read`).
   */
  dataRestore: { limit: 20, relaxable: true, scope: 'identity', windowMs: HOUR_MS },

  /**
   * Connecting a bank with a pasted credential (a SimpleFIN setup token), and pasting or removing
   * an Enable Banking key: each request makes the server call out to the aggregator or changes
   * which application reads the person's banks, and a token is a secret worth guessing. Each route
   * counts on its own. Never relaxed.
   */
  bankConnect: { limit: 10, relaxable: false, scope: 'identity', windowMs: HOUR_MS },

  /**
   * `POST /v1/user/enable-banking-credential/activate` — each request makes two signed calls to
   * Enable Banking with the person's pending key. Enable Banking can refuse a just-registered
   * application for a few minutes, so the apps retry a refusal every 30 seconds for up to 5
   * minutes (#1591): one run is 11 requests, and this leaves room for a second run and the
   * person's own tries. The application ID is not a secret to guess. Never relaxed.
   */
  enableBankingActivate: { limit: 30, relaxable: false, scope: 'identity', windowMs: HOUR_MS },

  /**
   * `POST /v1/user/enable-banking-credential/certificate` — each request generates an RSA key pair
   * (CPU) and replaces the person's pending key. Setting up takes one or two; never relaxed.
   */
  enableBankingCertificate: { limit: 10, relaxable: false, scope: 'identity', windowMs: HOUR_MS },

  /**
   * `POST /v1/user/enable-banking-credential/setup-link` — each request emails the person a link to
   * the bank key setup. One is enough, a second for a lost email; keyed on the account, so nobody
   * fills an inbox from many addresses. The hourly limit; the three families below go with it
   * (`enableBankingSetupLinkRateLimit`). None is ever relaxed.
   */
  enableBankingSetupLink: { limit: 5, relaxable: false, scope: 'identity', windowMs: HOUR_MS },

  /**
   * The same requests over a day, sent or refused: what a send the provider refused still uses, as
   * it is given back to the other three, so refused sends cannot go round without end.
   */
  enableBankingSetupLinkAttempt: { limit: 20, relaxable: false, scope: 'identity', windowMs: DAY_MS },

  /** The same emails over a day. */
  enableBankingSetupLinkDaily: { limit: 10, relaxable: false, scope: 'identity', windowMs: DAY_MS },

  /**
   * The same emails over a day while the account's address is not confirmed: it may be a stranger's,
   * typed at sign-up on a server that does not ask people to confirm theirs.
   */
  enableBankingSetupLinkUnconfirmed: { limit: 3, relaxable: false, scope: 'identity', windowMs: DAY_MS },

  /** `/v1/feedback` — each request sends an email to the operator's inbox. */
  feedback: { limit: 10, relaxable: false, scope: 'identity', windowMs: HOUR_MS },

  /**
   * Crude per-IP backstop in front of everything, including the auth middleware itself, so
   * an unauthenticated flood cannot force the API to verify thousands of JWTs. It is not the
   * per-endpoint budget — the families below are — it is the ceiling on any single address.
   */
  globalBackstop: { limit: 3000, relaxable: true, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * `POST /v1/mcp` with a bearer credential while OAuth is on, per address, in place of the
   * backstop: ten times its budget, because ChatGPT brings many people's calls from a few shared
   * addresses, yet still a ceiling, so replaying any token (valid, revoked or junk) cannot run
   * unbounded lookups from one address. Each credential has its own budget besides (`apiToken`,
   * the tool-call cap) and failures their own (`mcpAuthFailure`).
   */
  mcpBearer: { limit: 30000, relaxable: true, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * Portfolio and transaction import-session *mutations*: parsing, mapping, row decisions and
   * commits are CPU- and IO-heavy. The preview GET the wizard polls while a parse runs rides the `read` family, so
   * polling can never exhaust the parse budget.
   */
  importSession: { limit: 120, relaxable: true, scope: 'identity', windowMs: QUARTER_HOUR_MS },

  /**
   * `/v1/household/invites/validate` — public, pre-signup, and takes an invite token in the
   * query string. That makes it the one genuinely guessable-secret endpoint on the public
   * surface, so it gets a tighter ceiling than the old blanket rule ever gave it, IP-keyed
   * and never relaxed.
   */
  inviteLookup: { limit: 20, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * Reads that fan out to the paid market-data provider (EODHD) even when cached. Six to
   * eight of these land on a single portfolio page load, so the previous per-route ceilings
   * of 60 and 300 were the tightest limits in the app; 600 keeps the vendor spend bounded
   * without punishing a browsing session.
   */
  marketData: { limit: 600, relaxable: true, scope: 'identity', windowMs: QUARTER_HOUR_MS },

  /**
   * Failed authentications on `POST /v1/mcp` while OAuth is on (`MCP_OAUTH_ENABLED`), per address:
   * an OAuth token whose signature or issuer does not check out, a bearer that is no token at all,
   * and an unknown personal token. A token that is genuine but expired, for another audience or
   * revoked is refused without counting. MCP calls with a bearer skip the per-IP backstop then
   * (`isSharedEgressRequest`), so this bounds junk from one address. The count is read before
   * anything is looked up: once an address is over it, a personal-token-shaped bearer is refused
   * without a database lookup, and an OAuth token only gets past with a valid signature. Never
   * relaxed: it guards a credential check.
   */
  mcpAuthFailure: { limit: 300, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * `POST /v1/auth/pair` — public, and takes a pairing code that is a credential. Codes are
   * 256-bit, single-use and short-lived, so guessing one is not realistic, but this is still
   * the unauthenticated edge of the session exchange: IP-keyed, strict, never relaxed.
   */
  pairing: { limit: 10, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * Wrong authenticator codes on the routes behind `requireSensitiveSession` (API tokens, pairing
   * codes, the calendar feed, Enable Banking keys), per person. The code is checked in-process
   * (`auth.api.verifyTOTP`), which neither the `/api/auth/two-factor` limiter nor better-auth's own
   * sees, so without this a stolen session could try every 6-digit code. Only a wrong code counts,
   * a right one does not clear it, and the count is read before any code is checked. Keyed on the
   * person, as the session already names them, so one person's guesses never lock out others
   * behind the same address; `sensitiveTotpFailureIp` bounds an address across accounts. Never
   * relaxed: it guards a credential check.
   */
  sensitiveTotpFailure: { limit: 5, relaxable: false, scope: 'identity', windowMs: QUARTER_HOUR_MS },

  /** The same wrong codes, per address, across every account it uses. Never relaxed. */
  sensitiveTotpFailureIp: { limit: 30, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /** `/v1/marketing` — unauthenticated opt-out/lead endpoints. Unchanged from the previous rule. */
  publicMarketing: { limit: 50, relaxable: false, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /**
   * Unauthenticated reads with no secret in them: the Enable Banking bank-connection redirect.
   * Keyed on IP because there is no identity yet, so the ceiling has to leave room for
   * carrier-grade NAT.
   */
  publicRead: { limit: 300, relaxable: true, scope: 'ip', windowMs: QUARTER_HOUR_MS },

  /** `POST /v1/user/me/push-test` — each request sends a notification through the Expo push service. */
  pushTest: { limit: 10, relaxable: true, scope: 'identity', windowMs: HOUR_MS },

  /**
   * Ordinary authenticated GET/HEAD traffic — the family the ticket is about. A budget page
   * costs on the order of 15 requests, so 1200 is roughly eighty page loads in fifteen
   * minutes: unreachable by hand, still a bound on a runaway client.
   */
  read: { limit: 1200, relaxable: true, scope: 'identity', windowMs: QUARTER_HOUR_MS },

  /** `/v1/support` — sends email. Unchanged from the previous rule. */
  support: { limit: 5, relaxable: false, scope: 'ip', windowMs: HOUR_MS },

  /** Authenticated mutations on ordinary product data. */
  write: { limit: 300, relaxable: true, scope: 'identity', windowMs: QUARTER_HOUR_MS },
} as const satisfies Record<string, RateLimitFamily>;

export type RateLimitFamilyName = keyof typeof RATE_LIMIT_FAMILIES;

export function resolveFamilyLimit(name: RateLimitFamilyName): number {
  const family = RATE_LIMIT_FAMILIES[name];
  return family.relaxable ? family.limit * RELAXED_MULTIPLIER : family.limit;
}

/**
 * Build the counter key for a family.
 *
 * `req.authUser` is only ever populated by the auth middleware after a verified better-auth
 * session, and `req.user` only after a database lookup keyed on that same subject. Neither
 * is readable from anything the client controls, so a caller cannot nominate its own bucket.
 * Requests that carry no verified identity fall back to the source IP.
 */
export function buildRateLimitKey(req: Request, scope: RateLimitFamily['scope']): string {
  if (scope === 'token') {
    const apiTokenKey = req.apiToken?.apiTokenKey;
    if (apiTokenKey !== undefined) {
      return `t:${apiTokenKey}`;
    }
    // An MCP OAuth grant (one person, one client) has no token row: it keys on the grant, so
    // everyone reaching the server through the same client's addresses keeps a budget of their own.
    const mcpIdentity = req.mcpIdentity;
    if (mcpIdentity) return mcpCredentialKey(mcpIdentity.credential);
    return `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;
  }
  return subjectRateLimitKey(scope, { ip: req.ip, userId: req.authUser?.user.id ?? req.user?.appuserKey });
}

/** Who a request is, for a limiter outside Express: the verified person, if any, and the client address. */
export interface RateLimitSubject {
  /** The resolved client address (`req.ip`, which better-auth reads from `x-wondermoney-client-ip`). */
  ip: string | undefined;
  /** The verified person: better-auth's user id, as `req.authUser` carries it. */
  userId: number | string | undefined;
}

/** The counter key for an identity- or address-scoped family. */
function subjectRateLimitKey(scope: RateLimitFamily['scope'], { ip, userId }: RateLimitSubject): string {
  if (scope === 'identity' && userId !== undefined && String(userId).length > 0) {
    return `u:${String(userId)}`;
  }
  return `ip:${ipKeyGenerator(ip ?? 'unknown')}`;
}

/** Build the middleware for one named family. */
export function createRateLimiter({ family, skip }: CreateRateLimiterOptions): RequestHandler {
  const { scope, windowMs } = RATE_LIMIT_FAMILIES[family];

  return rateLimit({
    handler: buildLimitHandler(family),
    keyGenerator: (req) => buildRateLimitKey(req, scope),
    legacyHeaders: false,
    limit: resolveFamilyLimit(family),
    skip,
    standardHeaders: 'draft-7',
    windowMs,
  });
}

/**
 * Making a mis-sized family visible.
 *
 * The ceilings were sized from an estimate of how many requests a page costs, not from
 * measured traffic. A single 429 is not an incident and must not page, so the handler
 * deliberately bypasses the shared error handler. The cost of that: the only trace of a
 * family that is far too tight is a `warn` line nobody reads.
 *
 * So: count every 429 per family, and raise **one** Sentry event per family per hour once
 * a family passes a threshold no ordinary user should reach. That is loud enough to notice
 * a bad ceiling and quiet enough that a scripted client cannot turn it into a flood.
 *
 * The counter is per-process and resets on deploy, which is fine — this is a signal that
 * something is wrong, not a metric to reconcile.
 */
export const RATE_LIMIT_REPORT_THRESHOLD = 50;
const RATE_LIMIT_REPORT_WINDOW_MS = HOUR_MS;

interface FamilyBreachWindow {
  count: number;
  reported: boolean;
  windowStart: number;
}

const breachWindows = new Map<RateLimitFamilyName, FamilyBreachWindow>();

/** Exported for tests: drops the accumulated counters. */
export function resetRateLimitBreachCounters(): void {
  breachWindows.clear();
}

function recordBreach(family: RateLimitFamilyName, limit: number | undefined): void {
  const now = Date.now();
  const current = breachWindows.get(family);

  if (!current || now - current.windowStart >= RATE_LIMIT_REPORT_WINDOW_MS) {
    breachWindows.set(family, { count: 1, reported: false, windowStart: now });
    return;
  }

  current.count += 1;
  if (current.reported || current.count < RATE_LIMIT_REPORT_THRESHOLD) return;

  current.reported = true;
  Sentry.captureMessage(`Rate limit family "${family}" is breaching repeatedly`, {
    extra: {
      breaches: current.count,
      limit,
      thresholdWindowMs: RATE_LIMIT_REPORT_WINDOW_MS,
      windowStart: new Date(current.windowStart).toISOString(),
    },
    level: 'warning',
    tags: { family, rate_limit_family: family },
  });
}

/**
 * 429 responder. Emits a standards-compliant `Retry-After` (delta-seconds) plus a
 * machine-readable JSON body so the web layer can show "too many requests, retrying"
 * instead of a generic error screen. Kept out of the shared error handler on purpose: a
 * 429 is an expected outcome, not an application error, and must not be reported to Sentry
 * as an exception — see `recordBreach` for the aggregate signal that replaces it.
 */
function buildLimitHandler(family: RateLimitFamilyName) {
  return (req: Request, res: Response, _next: NextFunction): void => {
    // express-rate-limit augments `express.Request` with `rateLimit`, but this project ships
    // its own `Express.Request` augmentation, which shadows it. Narrow locally instead.
    const info = (req as Request & { rateLimit?: RateLimitInfo }).rateLimit;
    const { body, retryAfter } = rateLimitRefusal(family, info, { method: req.method, mount: req.baseUrl, path: req.path });
    res.setHeader('Retry-After', String(retryAfter));
    res.status(StatusCodes.TOO_MANY_REQUESTS).json(body);
  };
}

/** A 429 to send: its JSON body and the `Retry-After` seconds that go with it. */
export interface RateLimitRefusal {
  body: { code: typeof ERROR_CODE.TOO_MANY_REQUESTS; family: RateLimitFamilyName; message: string; retryAfter: number };
  retryAfter: number;
}

/** How a refused request is named in the log: its method, its router's mount and its path below it. */
export interface RateLimitRequestLabel {
  method: string;
  mount?: string;
  path: string;
}

/** Log, record and describe one refused request; the caller sends it (Express) or throws it (better-auth). */
function rateLimitRefusal(
  family: RateLimitFamilyName,
  info: Partial<Pick<RateLimitInfo, 'limit' | 'resetTime'>> | undefined,
  where: RateLimitRequestLabel,
): RateLimitRefusal {
  const remainingMs = info?.resetTime ? info.resetTime.getTime() - Date.now() : RATE_LIMIT_FAMILIES[family].windowMs;
  const retryAfter = Math.max(1, Math.ceil(remainingMs / 1000));

  logger.warn(
    { family, limit: info?.limit, method: where.method, mount: where.mount, path: where.path, retryAfter },
    'Rate limit exceeded',
  );

  // A breadcrumb, not an event: if this request later fails for a real reason, the 429s
  // that preceded it are visible in that error's trail without generating traffic of
  // their own.
  Sentry.addBreadcrumb({
    category: 'rate-limit',
    data: { family, limit: info?.limit, method: where.method, mount: where.mount, retryAfter },
    level: 'warning',
    message: `Rate limit exceeded for "${family}"`,
  });
  recordBreach(family, info?.limit);

  return {
    body: { code: ERROR_CODE.TOO_MANY_REQUESTS, family, message: 'Too many requests. Please retry shortly.', retryAfter },
    retryAfter,
  };
}

/** One key's failed credential checks (an address, or a person), read before the credential is looked at. */
export interface AuthFailureBudget {
  /** The key has used its budget: the next failure would be refused. */
  overBudget: boolean;
  /** Answer 429 with `Retry-After`, as every limiter here does. */
  refuse: (res: Response) => void;
  /**
   * Count one failed check. True when that takes the key past its budget: a 429 has been
   * sent and the caller stops; false, and the caller sends its own refusal (401, 403).
   */
  failed: (res: Response) => Promise<boolean>;
}

/**
 * The same kind of budget, read by a caller outside Express (a better-auth hook), which throws
 * the refusal instead of sending it.
 */
export interface SubjectAuthFailureBudget {
  /** The key has used its budget: the next failure would be refused. */
  overBudget: boolean;
  /** The 429 to answer while over budget. */
  refusal: () => RateLimitRefusal;
  /** Count one failed check: the 429 to answer when that takes the key past its budget, else null. */
  failed: () => Promise<null | RateLimitRefusal>;
}

/** One failure budget, readable from Express (`check`) and from outside it (`checkSubject`), sharing one count. */
export interface AuthFailureLimiter {
  check: (req: Request) => Promise<AuthFailureBudget>;
  /**
   * The budget of the person and address a request outside Express names, under the same key
   * `check` reads for an Express request from them. `where` names the request in the log.
   */
  checkSubject: (subject: RateLimitSubject, where: RateLimitRequestLabel) => Promise<SubjectAuthFailureBudget>;
  reset: () => Promise<void>;
}

/**
 * A budget on failed credential checks, keyed as the family's scope says (per address, or per
 * verified person), in the same kind of store as every other family (express-rate-limit's
 * in-process `MemoryStore`, one per limiter). Unlike a limiter it counts only what the caller
 * reports as a failure, and it lets the caller read the count before looking anything up, so a
 * key over budget can be turned away before any database work.
 */
export function createAuthFailureLimiter(family: RateLimitFamilyName): AuthFailureLimiter {
  const { scope, windowMs } = RATE_LIMIT_FAMILIES[family];
  const limit = resolveFamilyLimit(family);
  const store = new MemoryStore();
  store.init({ windowMs } as RateLimitOptions);
  const refuse = (req: Request, res: Response, resetTime: Date | undefined) => {
    (req as Request & { rateLimit?: Partial<RateLimitInfo> }).rateLimit = { limit, resetTime };
    buildLimitHandler(family)(req, res, () => undefined);
  };
  return {
    check: async (req) => {
      const key = buildRateLimitKey(req, scope);
      const current = await store.get(key);
      return {
        failed: async (res) => {
          const info = await store.increment(key);
          if (info.totalHits <= limit) return false;
          refuse(req, res, info.resetTime);
          return true;
        },
        overBudget: (current?.totalHits ?? 0) >= limit,
        refuse: (res) => { refuse(req, res, current?.resetTime); },
      };
    },
    checkSubject: async (subject, where) => {
      const key = subjectRateLimitKey(scope, subject);
      const current = await store.get(key);
      return {
        failed: async () => {
          const info = await store.increment(key);
          return info.totalHits <= limit ? null : rateLimitRefusal(family, { limit, resetTime: info.resetTime }, where);
        },
        overBudget: (current?.totalHits ?? 0) >= limit,
        refusal: () => rateLimitRefusal(family, { limit, resetTime: current?.resetTime }, where),
      };
    },
    reset: async () => {
      await store.resetAll();
    },
  };
}

/**
 * Split a mount into separate read and write budgets. GET/HEAD/OPTIONS are cheap and
 * bursty; mutations are neither, and lumping them together is what made the old single
 * bucket behave badly. Each half keeps its own store, so exhausting one never blocks the
 * other.
 */
export function createMethodScopedRateLimiter(read: RateLimitFamilyName, write: RateLimitFamilyName): RequestHandler {
  const readLimiter = createRateLimiter({ family: read });
  const writeLimiter = createRateLimiter({ family: write });
  const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

  return (req: Request, res: Response, next: NextFunction) => {
    const limiter = readMethods.has(req.method.toUpperCase()) ? readLimiter : writeLimiter;
    limiter(req, res, next);
  };
}

/**
 * Coolify's Docker healthcheck hits `GET /v1/health` every ~5s. A 429 there marks the
 * container unhealthy after a redeploy, so it never counts against any family.
 */
export const isHealthCheckPath = (req: Request): boolean =>
  req.path === '/v1/health' || req.path.startsWith('/v1/health/');

/** `POST /v1/mcp` carrying a bearer credential, while OAuth for the MCP server is on. */
export const isMcpBearerRequest = (req: Request): boolean =>
  mcpOAuthResourceIfEnabled() !== null && /^bearer\s+\S/i.test(req.get('authorization') ?? '');

/**
 * Traffic that arrives from a shared egress, many people behind one address: ChatGPT and other
 * hosted MCP clients call the MCP server, read its OAuth discovery documents and refresh tokens
 * from a handful of their own addresses. A per-IP budget sized for one person would let one busy
 * client lock everyone out, so, while OAuth is on (`mcpOAuthResourceIfEnabled`, the same test the
 * failure budget uses; off, nothing changes), these skip the backstop: an MCP call with a bearer
 * credential has its own, larger per-address family (`mcpBearer`) besides its per-credential
 * budgets and the failure budget (`mcpAuthFailure`), the token and registration endpoints have
 * better-auth's own limits, and the discovery documents and OpenAI's domain-verification token
 * (`/.well-known/openai-apps-challenge`) are static.
 */
export const isSharedEgressRequest = (req: Request): boolean =>
  mcpOAuthResourceIfEnabled() !== null && (
    (req.path === '/v1/mcp' && isMcpBearerRequest(req))
    || req.path.startsWith('/.well-known/oauth-')
    // OpenAI's domain verification for the ChatGPT plugin: fetched from the same shared addresses
    // as ChatGPT's own calls, and a static string that reads nothing.
    || req.path === '/.well-known/openai-apps-challenge'
    // Budgeted by better-auth's own OAuth limits instead (services/auth/mcp-oauth.ts).
    || req.path === '/api/auth/oauth2/token'
    || req.path === '/api/auth/oauth2/register'
  );

// ---------------------------------------------------------------------------
// Ready-made limiters.
//
// Every helper is a *factory*, called once per mount. That gives each mount its own store, so
// a runaway poller on one page exhausts only its own budget and never starves another route
// family — and it keeps this module free of import-time side effects.
// ---------------------------------------------------------------------------

/** Per-IP backstop in front of the whole app, including the auth middleware. */
export const globalBackstopRateLimit = (): RequestHandler =>
  createRateLimiter({ family: 'globalBackstop', skip: (req) => isHealthCheckPath(req) || isSharedEgressRequest(req) });

/**
 * `POST /v1/mcp` with a bearer while OAuth is on, per address (`mcpBearer`), where the backstop
 * steps aside (`isSharedEgressRequest`). Every other request to the route skips it, the backstop
 * having counted it already.
 */
export const mcpBearerRateLimit = (): RequestHandler =>
  createRateLimiter({ family: 'mcpBearer', skip: (req) => !isMcpBearerRequest(req) });

/** `/v1/admin` and the credential-gated Swagger UI. */
export const adminApiRateLimit = (): RequestHandler => createRateLimiter({ family: 'adminApi' });

/** `/v1/auth` — Supabase token exchange. */
export const authExchangeRateLimit = (): RequestHandler => createRateLimiter({ family: 'authExchange' });

/**
 * `/api/auth/passkey/*` — passkey sign-in and adding, renaming or deleting a passkey, on the
 * `authExchange` family with a store of its own. The login page asks for passkey options on
 * every visit (the email field offers saved passkeys), so sharing the password sign-in store
 * would spend a password attempt each time. Listing passkeys is an ordinary read and is not
 * counted.
 */
export const passkeyRateLimit = (): RequestHandler =>
  createRateLimiter({ family: 'authExchange', skip: (req) => req.method === 'GET' && req.path === '/list-user-passkeys' });

/**
 * `/api/auth/callback/oidc` — the single sign-on callback, where an authorization code is traded
 * for the provider's tokens. On the `authExchange` family with a store of its own, so one sign-in
 * spends one attempt of each budget: `POST /sign-in/social` counts against the sign-in one.
 */
export const oidcCallbackRateLimit = (): RequestHandler => createRateLimiter({ family: 'authExchange' });

/** `/api/auth/app-attestation/*` — the mobile app's sign-up challenge and attestation check. */
export const appAttestationRateLimit = (): RequestHandler => createRateLimiter({ family: 'appAttestation' });

/** `/v1/household/invites/validate` — public invite-token lookup. */
export const inviteLookupRateLimit = (): RequestHandler => createRateLimiter({ family: 'inviteLookup' });

/**
 * `POST /v1/auth/demo` — public, password-less sign-in to the shared demo account. On the
 * `authExchange` family (IP-keyed, never relaxed) with a store of its own: every call creates a
 * session, and clicking "Try the demo" must not spend the attempts a password sign-in gets.
 */
export const demoSignInRateLimit = (): RequestHandler => createRateLimiter({ family: 'authExchange' });

/** `POST /v1/auth/pair` — public session exchange for a QR pairing code. */
export const pairingRateLimit = (): RequestHandler => createRateLimiter({ family: 'pairing' });

/** `/v1/marketing` — public opt-out and lead endpoints. */
export const publicMarketingRateLimit = (): RequestHandler => createRateLimiter({ family: 'publicMarketing' });

/** Connecting a bank with a pasted credential (SimpleFIN setup token). */
export const bankConnectRateLimit = (): RequestHandler => createRateLimiter({ family: 'bankConnect' });

/** Activating a pending Enable Banking key under its application ID. */
export const enableBankingActivateRateLimit = (): RequestHandler => createRateLimiter({ family: 'enableBankingActivate' });

/** Generating an Enable Banking key pair and certificate. */
export const enableBankingCertificateRateLimit = (): RequestHandler => createRateLimiter({ family: 'enableBankingCertificate' });

/** What a request took from the setup link's limits and may give back, by request. */
const setupLinkAllowances = new WeakMap<Request, () => Promise<void>>();

/**
 * Emailing the person a link to the bank key setup: five an hour and ten a day for each account,
 * three a day while its address is not confirmed, and twenty attempts a day whatever came of them.
 * A request over any of them is refused and takes nothing from the others.
 *
 * The counts are in this process's memory, like every family here: a restart starts them over, and
 * each API process behind a load balancer counts on its own, so the real ceiling is the limit times
 * the processes.
 */
export function enableBankingSetupLinkRateLimit(): RequestHandler {
  const budget = (family: RateLimitFamilyName) => {
    const store = new MemoryStore();
    store.init({ windowMs: RATE_LIMIT_FAMILIES[family].windowMs } as RateLimitOptions);
    return { family, limit: resolveFamilyLimit(family), store };
  };
  const attempts = budget('enableBankingSetupLinkAttempt');
  const hourly = budget('enableBankingSetupLink');
  const daily = budget('enableBankingSetupLinkDaily');
  const unconfirmed = budget('enableBankingSetupLinkUnconfirmed');

  return async (req, res, next) => {
    const key = buildRateLimitKey(req, 'identity');
    const taken: (typeof attempts)[] = [];
    const giveBack = async (budgets: (typeof attempts)[]) => {
      for (const { store } of budgets) await store.decrement(key);
    };
    const confirmed = req.authUser?.user.emailVerified === true;
    for (const current of [attempts, hourly, daily, ...(confirmed ? [] : [unconfirmed])]) {
      const { resetTime, totalHits } = await current.store.increment(key);
      taken.push(current);
      if (totalHits <= current.limit) continue;
      await giveBack(taken);
      (req as Request & { rateLimit?: Partial<RateLimitInfo> }).rateLimit = { limit: current.limit, resetTime };
      buildLimitHandler(current.family)(req, res, () => undefined);
      return;
    }
    setupLinkAllowances.set(req, () => giveBack(taken.filter((current) => current !== attempts)));
    next();
  };
}

/** The provider refused the email, so nobody got one: it does not count against the person, only as an attempt. */
export async function giveBackSetupLinkAllowance(req: Request): Promise<void> {
  const giveBack = setupLinkAllowances.get(req);
  setupLinkAllowances.delete(req);
  await giveBack?.();
}

/** `/v1/feedback` — sends email. */
export const feedbackRateLimit = (): RequestHandler => createRateLimiter({ family: 'feedback' });

/** Starting or downloading a full data export. */
export const dataExportRateLimit = (): RequestHandler => createRateLimiter({ family: 'dataExport' });

/** Starting, validating or committing a restore. */
export const dataRestoreRateLimit = (): RequestHandler => createRateLimiter({ family: 'dataRestore' });

/** `/v1/support` — sends email. */
export const pushTestRateLimit = (): RequestHandler => createRateLimiter({ family: 'pushTest' });

export const supportRateLimit = (): RequestHandler => createRateLimiter({ family: 'support' });

/** Unauthenticated reads with no secret in them. */
export const publicReadRateLimit = (): RequestHandler => createRateLimiter({ family: 'publicRead' });

/** `/v1/calendar/bills.ics` — the feed token is resolved first, so the bucket is keyed on its row. */
export const calendarFeedRateLimit = (): RequestHandler => createRateLimiter({ family: 'calendarFeed' });

/** `/v1/assistant` — cheap GETs on the ordinary read budget, LLM calls on their own. */
export const assistantRateLimit = (): RequestHandler => createMethodScopedRateLimiter('read', 'assistant');

/**
 * `/v1/mcp` — always a personal-token request, so always the token's own budget. Mount after
 * `requireMcpToken` so the bucket is keyed on the token's row rather than the source address.
 */
export const apiTokenRateLimit = (): RequestHandler => createRateLimiter({ family: 'apiToken' });

/** `/v1/portfolio-import-sessions` and `/v1/transaction-import-sessions` — polling on the read budget, mutations on their own. */
export const importSessionRateLimit = (): RequestHandler => createMethodScopedRateLimiter('read', 'importSession');

/**
 * `POST /v1/account/:accountId/transaction/import` and `.../import/preview` read the uploaded
 * statement, spreadsheets in a worker of their own, so they spend the `importSession` budget; the
 * other account routes pass through to the mount's ordinary limiter. Mount after `authedTenant`.
 */
export const accountImportRateLimit = (): RequestHandler =>
  // Case-insensitive, as Express routes: `/1/Transaction/IMPORT` reaches the same handler.
  createRateLimiter({ family: 'importSession', skip: (req) => req.method.toUpperCase() !== 'POST' || !ACCOUNT_IMPORT_PATH.test(req.path) });

const ACCOUNT_IMPORT_PATH = /^\/[^/]+\/transaction\/import(?:\/preview)?\/?$/i;

/** Reads that reach the paid market-data provider; called per route group. */
export const marketDataRateLimit = (): RequestHandler => createRateLimiter({ family: 'marketData' });

/**
 * The default for an authenticated product mount. Must be mounted *after* `requireAuth` so
 * that `req.authUser` (or `req.apiToken`) carries a verified subject to key on. Called per
 * mount.
 *
 * Token traffic gets the `apiToken` family instead of the session read/write budgets: a
 * script's ceiling belongs to the token, not to the person's browser session.
 */
export const productDataRateLimit = (): RequestHandler => {
  const sessionLimiter = createMethodScopedRateLimiter('read', 'write');
  const tokenLimiter = createRateLimiter({ family: 'apiToken' });
  return (req, res, next) => {
    const limiter = req.apiToken ? tokenLimiter : sessionLimiter;
    limiter(req, res, next);
  };
};
