import { isIP } from 'node:net';

import { createCimdClientDiscovery } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { defineRequestState } from '@better-auth/core/context';
import { mcp } from '@better-auth/mcp';
import type { ClientDiscovery } from '@better-auth/oauth-provider';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { decodeJwt } from 'jose';

import { SENSITIVE_SESSION_MAX_AGE_MS } from '@service/auth/sensitive-session-age';
import { MCP_OAUTH_ACCESS_TOKEN_SECONDS, MCP_OAUTH_HOUSEHOLD_CLAIM, MCP_OAUTH_SCOPES } from '@service/mcp/mcp-oauth-config';
import logger from '@utils/logger';

/**
 * Request budgets per client address and minute (better-auth's own limiter, which keys on the
 * address and the path; it applies them in production only).
 * - `register` and `token`, the two endpoints clients call without a person in the browser, are
 *   sized for a hosted server where many people's ChatGPT sessions arrive from the same few
 *   OpenAI addresses: a token refresh every quarter hour per person, and one registration per
 *   connection.
 * - `authorize` is where a browser brings a client ID the server has not seen, which can make it
 *   fetch a metadata document, so one address may spend only a few of the fetches all clients
 *   share (the CIMD plugin's `metadataFetchPolicy`: 120 a minute, 30 per origin). A person connecting a client loads it two or three times.
 */
export const MCP_OAUTH_RATE_LIMITS = {
  authorize: { max: 10, window: 60 },
  register: { max: 60, window: 60 },
  token: { max: 300, window: 60 },
} as const;

/**
 * How long a client known by its metadata document may be served from its stored copy when its
 * document cannot be read again: the host is down (the plugin's `metadataStaleIfError`), or the
 * fetches every client shares are used up for the minute (`resilientCimdDiscovery`).
 */
const CIMD_STALE_CLIENT_MS = 60 * 60 * 1000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * Whether a client may register `uri` as a redirect: `https` with a host, or plain `http` on a
 * loopback host (a native client's local callback, RFC 8252 §7.3). Private-use schemes
 * (`myapp://callback`) are refused outright: nothing that connects here needs one, and one can
 * name any host (`evilapp://chatgpt.com/…`), so the consent page could not say honestly where
 * the person's answer goes.
 */
interface McpOAuthPolicyDeps {
  /** Someone consented to `clientId`: it no longer counts as disconnected (`clearMcpOAuthClientGrantEnd`). */
  clearGrantEnd: (clientId: string) => Promise<void>;
  /**
   * The session `headers` carry, as the consent endpoint reads it: from a bearer token first,
   * then the session cookie. The consent hook cannot read it with `getSessionFromCtx`, which
   * misses a bearer token (`bearer()` turns it into a cookie only for the endpoint) and would
   * hand the endpoint the cookie's session when a request carries both. Never refreshes the session.
   */
  getSession: (headers: Headers) => Promise<McpOAuthConsentSession | null>;
  /** The opaque reference of the household `userId` belongs to now, or null when they have none. */
  householdReferenceOf: (userId: string) => Promise<null | string>;
  /** Whether `clientId` is registered, waiting for a removal under way (`isMcpOAuthClientRegistered`). */
  isClientRegistered: (clientId: string) => Promise<boolean>;
  /** The MCP resource identifier, defaulted onto an authorization request that names none. */
  resource: string;
  /**
   * A consent was stored: `userId` connected the client (`ai_client_connected`). Called with the
   * client ID and the redirect the authorization named, for the assistant's class only.
   */
  recordConnected?: (input: { clientId: string; redirectUri: null | string; userId: string }) => Promise<void>;
  /** Throws unless `code` is the signed-in person's current TOTP code. */
  verifyTotp: (headers: Headers, code: string) => Promise<void>;
}

/** What the consent hook reads of a session. */
export interface McpOAuthConsentSession {
  session: { createdAt: Date | string };
  user: { id: string; twoFactorEnabled?: boolean | null };
}

export function isAllowedMcpRedirectUri(uri: unknown): boolean {
  if (typeof uri !== 'string') return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.username || url.password || uri.includes('#')) return false;
  if (url.protocol === 'https:') return url.hostname.length > 0;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * The longest client ID URL taken: the assistant audit log records the client an MCP call came
 * through in 255 characters (`assistant_audit_log.oauth_client_id`).
 */
const MAX_CLIENT_ID_URL_LENGTH = 255;

/**
 * Whether the API may fetch `clientId` as a Client ID Metadata Document, the policy checked before
 * every fetch, beside the checks the CIMD plugin makes itself (an https URL with a path, no
 * fragment, credentials or dot segments, and a host that is not a private or reserved address).
 * It keeps the SimpleFIN guard's rules (`services/simplefin/simplefin-url-guard.ts`) for a URL
 * that came from outside: `https` on the default port, a host name rather than an IP address,
 * no credentials, and no query or fragment. A single-label host (`https://postgres/…`) or a `localhost` name is refused
 * too, since those name machines on the server's own network. What a name resolves to is checked
 * by the transport (`@better-auth/cimd/node`) when it connects, not here: it resolves the name
 * once, refuses it unless every address is public, connects to that address and follows no
 * redirect, so a name cannot resolve to one address for a check and to another for the request.
 */
export function isAllowedMcpClientIdUrl(clientId: string): boolean {
  if (clientId.length > MAX_CLIENT_ID_URL_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  // Neither a query nor a fragment, not even an empty one (`…/client.json?`), which `URL` drops.
  if (clientId.includes('?') || clientId.includes('#')) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) return false;
  return host.includes('.') && host !== 'localhost' && !host.endsWith('.localhost');
}

/** Whether `clientId` is one the CIMD plugin would fetch as a metadata document: an `https` URL. */
function isMetadataDocumentClientId(clientId: string): boolean {
  try {
    return new URL(clientId).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Every client ID an OAuth request names, wherever better-auth reads one: `client_id` in the
 * query or the body, inside a consent's signed `oauth_query`, the HTTP Basic user, and the `sub`
 * and `iss` of a client assertion (RFC 7523), which better-auth looks up without `client_id`.
 * Null when the Basic user is not valid percent-encoding: no client ID could be read from it
 * the way better-auth reads it. A first filter only: `resilientCimdDiscovery` makes the same
 * checks wherever better-auth looks a client up.
 */
function requestedClientIds(ctx: { body?: unknown; headers?: Headers; query?: unknown }): null | string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value !== '') ids.add(value);
  };
  const query = (ctx.query ?? {}) as Record<string, unknown>;
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  add(query['client_id']);
  add(body['client_id']);
  if (typeof body['oauth_query'] === 'string') add(new URLSearchParams(body['oauth_query']).get('client_id'));
  if (typeof body['client_assertion'] === 'string') {
    try {
      const claims = decodeJwt(body['client_assertion']);
      add(claims.sub);
      add(claims.iss);
    } catch {
      // better-auth refuses a malformed assertion itself.
    }
  }
  const basic = /^basic\s+(?<credentials>\S+)$/i.exec(ctx.headers?.get('authorization') ?? '')?.groups?.['credentials'];
  if (basic) {
    const user = Buffer.from(basic, 'base64').toString('utf8').split(':')[0] ?? '';
    try {
      add(decodeURIComponent(user.replace(/\+/g, ' ')));
    } catch {
      return null;
    }
  }
  return [...ids];
}

const REFUSED_CLIENT_ID = {
  error: 'invalid_client',
  error_description: 'This client ID cannot be used with this server.',
};

function refuse(status: 'BAD_REQUEST' | 'FORBIDDEN', body: Record<string, string>): never {
  throw new APIError(status, body);
}

/**
 * Set, within one request, once the consent hook has passed (fresh session, TOTP): only the
 * authorization that consent dispatches may then issue a code. Every other authorization
 * request, including one with a consent already stored, is sent to the consent page.
 */
const consentApproved = defineRequestState(() => false);

/** The client an accepted consent is for, as the signed authorization request names it. */
function consentClientId(body: unknown): null | string {
  return consentQueryParam(body, 'client_id');
}

function consentQueryParam(body: unknown, name: string): null | string {
  const query = (body as undefined | { oauth_query?: unknown })?.oauth_query;
  return typeof query === 'string' ? new URLSearchParams(query).get(name) || null : null;
}

/** better-auth's OAuth error for a consent whose client is gone (removed by the daily prune). */
const UNREGISTERED_CLIENT = {
  error: 'invalid_client',
  error_description: 'This client is no longer registered. Add it again in the app you are connecting.',
};

/** Postgres's foreign key violation: a row that references one that no longer exists. */
const isForeignKeyViolation = (error: unknown) => (error as null | undefined | { code?: unknown })?.code === '23503';

const isAcceptedConsent = (ctx: { body?: unknown; path?: string }) =>
  ctx.path === '/oauth2/consent' && (ctx.body as undefined | { accept?: unknown })?.accept === true;

const CONSENT_MANAGEMENT_PATHS: ReadonlySet<string> = new Set(['/oauth2/delete-consent', '/oauth2/get-consent', '/oauth2/get-consents', '/oauth2/update-consent']);

/** Whether `requested` is one of `registered`, a loopback one up to its port (RFC 8252 §7.3). */
function isRegisteredRedirect(registered: unknown, requested: string): boolean {
  const uris = Array.isArray(registered) ? registered.filter((uri): uri is string => typeof uri === 'string') : [];
  const withoutLoopbackPort = (uri: string) => {
    try {
      const url = new URL(uri);
      if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) url.port = '';
      return url.toString();
    } catch {
      return uri;
    }
  };
  return uris.some((uri) => uri === requested || withoutLoopbackPort(uri) === withoutLoopbackPort(requested));
}

/**
 * `prompt=none` asks for a code without showing the person anything, which consent here never
 * allows. A request from a known client to one of its own redirects gets `consent_required`
 * there (the RFC 6749 authorization error response, with `iss`, RFC 9207); anything else falls through to better-auth,
 * which refuses an unknown client or redirect on its own error page.
 */
async function refuseSilentAuthorization(ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0], params: Record<string, unknown>): Promise<void> {
  const clientId = typeof params['client_id'] === 'string' ? params['client_id'] : '';
  const redirectUri = typeof params['redirect_uri'] === 'string' ? params['redirect_uri'] : '';
  if (!clientId || !redirectUri) return;
  const client = await ctx.context.adapter.findOne<{ disabled?: boolean | null; redirectUris?: unknown }>({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
  });
  if (!client || client.disabled || !isAllowedMcpRedirectUri(redirectUri) || !isRegisteredRedirect(client.redirectUris, redirectUri)) return;
  const target = new URL(redirectUri);
  target.searchParams.set('error', 'consent_required');
  target.searchParams.set('error_description', 'End-User consent is required');
  if (typeof params['state'] === 'string') target.searchParams.set('state', params['state']);
  target.searchParams.set('iss', ctx.context.baseURL.replace(/\/+$/, ''));
  throw ctx.redirect(target.toString());
}

/**
 * WonderMoney's rules around better-auth's OAuth endpoints, as before-hooks:
 *
 * - A client ID that is an `https` URL (a Client ID Metadata Document) is refused, with 400
 *   `invalid_client` and no fetch, when the API may not fetch it (`isAllowedMcpClientIdUrl`), and
 *   on every endpoint but authorization when no client is stored under it.
 * - Consent is a sensitive action, like creating a personal API token: accepting needs a session
 *   under 24 hours old and, for an account with two-factor authentication, the current
 *   authenticator code in `x-totp-code` (`middleware/sensitive-session.ts` holds the same rule
 *   for the `/v1` routes), whether the session arrives as a cookie or as a bearer token. Answers
 *   401 without a session, 403 with `session_not_fresh`, `totp_required` or `invalid_totp`,
 *   and 400 `invalid_client` for a client that is no longer registered (the daily prune removed
 *   it while the consent page was open, or removes it while the consent is being stored). A
 *   stored consent clears the client's disconnection time (`mcpOAuthClientActivity`).
 * - Registration takes `https` redirects, or `http` on a loopback host, and nothing else
 *   (`isAllowedMcpRedirectUri`), and no DPoP-bound clients. A client known by its metadata
 *   document registers no redirects here, so the same rule holds where the redirect is used: an
 *   authorization request for any other redirect is refused (`validateRedirectUri` in
 *   `mcpOAuthPlugins`), and `prompt=none` never answers to one.
 * - Every authorization request shows the consent page (`prompt=consent` is added, and
 *   `prompt=none` answers `consent_required`), even for a client the person allowed before: a
 *   stored consent never issues a code on its own, so the freshness and TOTP check above runs
 *   for every code. This covers authorizations better-auth dispatches itself, after a sign-in or
 *   from `/oauth2/continue`, as they pass through the same hook.
 * - An authorization request that names no `resource` is for the MCP server, the only resource
 *   here, so it gets that one: a token without the audience would be refused at `/v1/mcp`.
 * - A refresh may not drop `offline_access`, so the refresh-family check applies to every token.
 * - better-auth's consent read and edit routes answer 403: grants are listed and revoked in
 *   Settings (`/v1/user/mcp-clients`).
 * - The token endpoint refuses DPoP proofs. `/v1/mcp` checks no proof, so it accepts bearer
 *   tokens only, and a DPoP-bound token would never work there.
 */
function mcpOAuthPolicy(deps: McpOAuthPolicyDeps): BetterAuthPlugin {
  return {
    hooks: {
      after: [
        {
          // A stored consent is a grant again: the client is no longer disconnected.
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (returned instanceof Error || (returned instanceof Response && !returned.ok)) return;
            const clientId = consentClientId(ctx.body);
            // Bookkeeping only: the consent stands either way, and a stale time only lets the
            // prune count from an earlier disconnection, which it cannot act on while this consent lasts.
            if (clientId) {
              await deps.clearGrantEnd(clientId).catch((error: unknown) => {
                logger.warn({ err: error }, 'Clearing an MCP OAuth client\'s disconnection time failed');
              });
            }
            // Analytics only, and never in the consent's way.
            const record = deps.recordConnected;
            if (clientId && record) {
              await getSessionFromCtx(ctx)
                .then((session) => (session ? record({ clientId, redirectUri: consentQueryParam(ctx.body, 'redirect_uri'), userId: session.user.id }) : undefined))
                .catch((error: unknown) => {
                  logger.warn({ err: error }, 'Recording an MCP OAuth connection failed');
                });
            }
          }),
          matcher: isAcceptedConsent,
        },
      ],
      before: [
        {
          // A client ID URL the API may not fetch is refused here, before the CIMD plugin sees
          // it: the plugin counts a fetch against the budget every client shares before it checks
          // the URL (better-auth/better-auth#11949), so refused IDs would otherwise use it up.
          // Only an authorization request may bring a client the server has not stored: a token,
          // consent or any other request for an unknown one is refused without a fetch.
          handler: createAuthMiddleware(async (ctx) => {
            const clientIds = requestedClientIds(ctx);
            if (clientIds === null) refuse('BAD_REQUEST', REFUSED_CLIENT_ID);
            const urlClientIds = clientIds.filter(isMetadataDocumentClientId);
            if (urlClientIds.length === 0) return;
            if (!urlClientIds.every(isAllowedMcpClientIdUrl)) refuse('BAD_REQUEST', REFUSED_CLIENT_ID);
            if (ctx.path === '/oauth2/authorize') return;
            for (const clientId of urlClientIds) {
              const stored = await ctx.context.adapter.findOne({ model: 'oauthClient', where: [{ field: 'clientId', value: clientId }] });
              if (!stored) refuse('BAD_REQUEST', REFUSED_CLIENT_ID);
            }
          }),
          matcher: (ctx) => (ctx.path ?? '').startsWith('/oauth2/') && ctx.path !== '/oauth2/register',
        },
        {
          // OpenID Connect logout. The server issues no ID tokens (no `openid` scope), so there is
          // nothing to end, and the endpoint would look up whatever client an unsigned
          // `id_token_hint` names.
          handler: createAuthMiddleware(() => Promise.reject(new APIError('NOT_FOUND', { error: 'invalid_request', error_description: 'This server issues no ID tokens.' }))),
          matcher: (ctx) => (ctx.path ?? '').startsWith('/oauth2/end-session'),
        },
        {
          handler: createAuthMiddleware(async (ctx) => {
            const headers = ctx.headers ?? new Headers();
            const session = await deps.getSession(headers);
            // The endpoint needs a session too: refusing here keeps one this hook could not
            // read from getting past the checks below.
            if (!session) throw APIError.from('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Unauthorized' });
            // A client removed since the consent page opened (the daily prune), or being removed
            // now: better-auth would fail storing the consent with a server error.
            const clientId = consentClientId(ctx.body);
            if (clientId && !await deps.isClientRegistered(clientId)) refuse('BAD_REQUEST', UNREGISTERED_CLIENT);
            const createdAt = new Date(session.session.createdAt).getTime();
            if (!Number.isFinite(createdAt) || Date.now() - createdAt > SENSITIVE_SESSION_MAX_AGE_MS) {
              refuse('FORBIDDEN', { code: 'session_not_fresh', message: 'Please sign in again before connecting a client.' });
            }
            if (session.user.twoFactorEnabled) {
              const code = headers.get('x-totp-code')?.trim();
              if (!code) refuse('FORBIDDEN', { code: 'totp_required', message: 'Enter your authenticator code to continue.' });
              try {
                await deps.verifyTotp(headers, code);
              } catch {
                refuse('FORBIDDEN', { code: 'invalid_totp', message: 'That authenticator code is not valid.' });
              }
            }
            // The one way to a code: the authorization this consent dispatches may issue it.
            await consentApproved.set(true);
            if (!clientId) return;
            // The prune can still remove the client between the check above and better-auth
            // storing the consent, which then fails its foreign key: that answers invalid_client too.
            const adapter = ctx.context.adapter;
            const create = (async (input: Parameters<typeof adapter.create>[0]) => {
              try {
                return await adapter.create(input);
              } catch (error) {
                if (input.model === 'oauthConsent' && isForeignKeyViolation(error) && !await deps.isClientRegistered(clientId)) {
                  refuse('BAD_REQUEST', UNREGISTERED_CLIENT);
                }
                throw error;
              }
            });
            return { context: { context: { adapter: { ...adapter, create } } } };
          }),
          matcher: isAcceptedConsent,
        },
        {
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as { dpop_bound_access_tokens?: unknown; post_logout_redirect_uris?: unknown; redirect_uris?: unknown };
            const redirects = [
              ...(Array.isArray(body.redirect_uris) ? body.redirect_uris : [body.redirect_uris]),
              ...(Array.isArray(body.post_logout_redirect_uris) ? body.post_logout_redirect_uris : []),
            ];
            if (!redirects.every(isAllowedMcpRedirectUri)) {
              refuse('BAD_REQUEST', {
                error: 'invalid_redirect_uri',
                error_description: 'Redirect URIs must use https, or http on 127.0.0.1 or localhost.',
              });
            }
            if (body.dpop_bound_access_tokens === true) {
              refuse('BAD_REQUEST', { error: 'invalid_client_metadata', error_description: 'DPoP-bound access tokens are not supported.' });
            }
            return Promise.resolve();
          }),
          matcher: (ctx) => ctx.path === '/oauth2/register',
        },
        {
          // An authorization request, from a client (GET query or POST form) or dispatched inside
          // better-auth (after a sign-in or `/oauth2/continue`), never issues a code by itself.
          handler: createAuthMiddleware(async (ctx) => {
            const fromBody = ctx.method === 'POST' && (ctx as { authorizeSettings?: unknown }).authorizeSettings === undefined;
            const params = ((fromBody ? ctx.body : ctx.query) ?? {}) as Record<string, unknown>;
            const resource = params['resource'] === undefined || params['resource'] === '' ? { resource: deps.resource } : {};
            if (await consentApproved.get()) {
              return { context: fromBody ? { body: { ...params, ...resource } } : { query: { ...params, ...resource } } };
            }
            const prompts = new Set(typeof params['prompt'] === 'string' ? params['prompt'].split(' ').filter(Boolean) : []);
            if (prompts.has('none')) await refuseSilentAuthorization(ctx, params);
            prompts.add('consent');
            const forced = { ...params, ...resource, prompt: [...prompts].join(' ') };
            return { context: fromBody ? { body: forced } : { query: forced } };
          }),
          matcher: (ctx) => ctx.path === '/oauth2/authorize',
        },
        {
          // Consent is given once per authorization, on the consent page; better-auth's own consent
          // routes would let a session read or change grants behind `revokeMcpOAuthGrant`.
          handler: createAuthMiddleware(() => Promise.reject(new APIError('FORBIDDEN', { error: 'access_denied', error_description: 'Manage connected clients in Settings.' }))),
          matcher: (ctx) => CONSENT_MANAGEMENT_PATHS.has(ctx.path ?? ''),
        },
        {
          // A refresh may not narrow away `offline_access`: every access token from a grant with a
          // refresh family must carry it, so `/v1/mcp` checks that family for each of them.
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as { grant_type?: unknown; scope?: unknown };
            if (body.grant_type === 'refresh_token' && typeof body.scope === 'string' && !body.scope.split(' ').includes('offline_access')) {
              refuse('BAD_REQUEST', { error: 'invalid_scope', error_description: 'A refresh must keep the offline_access scope.' });
            }
            return Promise.resolve();
          }),
          matcher: (ctx) => ctx.path === '/oauth2/token',
        },
        {
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.headers?.get('dpop') || /^dpop\s/i.test(ctx.headers?.get('authorization') ?? '')) {
              refuse('BAD_REQUEST', { error: 'invalid_dpop_proof', error_description: 'DPoP is not supported by this server.' });
            }
            return Promise.resolve();
          }),
          matcher: (ctx) => ctx.path === '/oauth2/token',
        },
      ],
    },
    id: 'wondermoney-mcp-oauth-policy',
  };
}

/** The CIMD plugin's refusal when a fetch would go over its budgets (`metadataFetchPolicy`). */
function isFetchBudgetRefusal(error: unknown): boolean {
  const refusal = error as null | undefined | { body?: { error?: unknown }; status?: unknown };
  return refusal?.status === 'TOO_MANY_REQUESTS' && refusal.body?.error === 'temporarily_unavailable';
}

/**
 * The CIMD plugin's client discovery, which every client lookup in better-auth goes through
 * (`getClient`, on every endpoint), with WonderMoney's rules around it:
 *
 * - No fetch for a client ID the API may not fetch (`isAllowedMcpClientIdUrl`), and none for a
 *   client the server has not stored, except on the authorization endpoint, the one place a
 *   browser brings a new client. Both answer 400 `invalid_client`. `mcpOAuthPolicy` refuses the
 *   same requests earlier where it can read the client ID, but some endpoints find one where a
 *   hook cannot see it (an `id_token_hint`, a form-decoded Basic user), so this is the rule.
 * - A stored client whose document was read within the hour is served from its stored copy when
 *   the plugin refuses to fetch its document again because the fetches every client shares, or
 *   its own, are used up for the minute. The plugin falls back to the stored copy only after a
 *   failed fetch, so without this anyone sending enough made-up client IDs would cut off every
 *   connected client whose cached document had expired, at its next token refresh.
 * - A client whose document was refused (unreachable past the plugin's own outage allowance,
 *   changed to something invalid, withdrawn) is not served from its stored copy until a fetch
 *   succeeds again: the refusal sets its stored `updatedAt`, which says when its document was
 *   last read, to the epoch, and only a successful fetch writes it again. It is kept in the
 *   database rather than in memory, so no flood can push it out and every API process sees it.
 */
export function resilientCimdDiscovery(discovery: ClientDiscovery): ClientDiscovery {
  return {
    ...discovery,
    resolve: async (ctx, clientId, stored) => {
      if (!isAllowedMcpClientIdUrl(clientId)) refuse('BAD_REQUEST', REFUSED_CLIENT_ID);
      if (!stored && ctx.path !== '/oauth2/authorize') refuse('BAD_REQUEST', REFUSED_CLIENT_ID);
      try {
        return await discovery.resolve(ctx, clientId, stored);
      } catch (error) {
        const validatedAt = stored?.updatedAt ? new Date(stored.updatedAt).getTime() : Number.NaN;
        if (stored && isFetchBudgetRefusal(error) && Date.now() - validatedAt <= CIMD_STALE_CLIENT_MS) {
          logger.warn({ clientHost: new URL(clientId).host }, 'Serving an MCP OAuth client from its stored copy: no metadata fetch is left this minute');
          return stored;
        }
        if (stored && !isFetchBudgetRefusal(error)) {
          await ctx.context.adapter.update({ model: 'oauthClient', update: { updatedAt: new Date(0) }, where: [{ field: 'clientId', value: clientId }] }).catch((markError: unknown) => {
            logger.warn({ clientHost: new URL(clientId).host, err: markError }, 'Recording a refused MCP OAuth metadata document failed');
          });
        }
        throw error;
      }
    },
  };
}

/**
 * OAuth for the MCP server: better-auth's `@better-auth/mcp` plugin, which is its OAuth 2.1
 * provider (`@better-auth/oauth-provider`) set up for MCP clients, plus WonderMoney's policy
 * hooks (`mcpOAuthPolicy`). It makes the API an authorization server for exactly one protected
 * resource, `<API_URL>/v1/mcp`, so that a client that knows only that URL (ChatGPT, Claude) can
 * register, send the person through sign-in and consent, and call the read tools. Installed
 * only when `MCP_OAUTH_ENABLED` is on (`services/mcp/mcp-oauth-config.ts`).
 *
 * The policy, beyond the plugin's defaults:
 * - Two ways for a client to make itself known, neither needing an account, as MCP clients
 *   expect. Either gets nothing by itself: every grant needs the person's consent, given from a
 *   fresh session (and TOTP).
 *   - Dynamic client registration (RFC 7591) without authentication, with `https` or loopback
 *     redirects only.
 *   - A Client ID Metadata Document (`@better-auth/cimd`, the MCP 2026-07-28 profile): the client
 *     ID is an `https` URL the client controls, such as one on chatgpt.com, and the API fetches
 *     the client's metadata from it. The consent page can then name the host that vouches for
 *     the client. Those fetches (the document, and the key set a `private_key_jwt` client such
 *     as ChatGPT names, which must be on the document's own origin) are the one place a client
 *     makes the API call out. So they go only where `isAllowedMcpClientIdUrl` allows, through
 *     the plugin's Node transport (resolved once, public addresses only, connected to the
 *     address it checked, no redirects), with the plugin's limits: 5 seconds and 5 KB a
 *     document, and a bounded number of fetches a minute, per origin and in all. A document is
 *     cached for the time its response allows, at most an hour. A known client keeps working
 *     from its stored copy, up to an hour after its document was last read, through a brief
 *     outage of its host or while those fetches are used up (`resilientCimdDiscovery`). Only an
 *     authorization request can bring a client the server has not stored, and a client ID the
 *     API may not fetch is refused before it costs a fetch (`mcpOAuthPolicy`). The client is
 *     stored like a registered one, so the daily prune removes it once unused; it is stored
 *     again from its document the next time it connects.
 * - Authorization code with PKCE (S256) only, plus refresh tokens, which rotate on every use.
 *   The MCP preset keeps a 30-second overlap in which a retried refresh gets the same response
 *   again (`refreshTokenReuseInterval`), because ChatGPT can send two refreshes at once; past it,
 *   reusing a rotated refresh token is a replay. No client credentials grant.
 * - Scopes `mcp:read` and `offline_access`; no OpenID scopes, so the client learns nothing about
 *   the person beyond what the tools return.
 * - Access tokens are JWTs bound to the MCP resource (`aud`), valid for 15 minutes, carrying the
 *   household the person consented for (`MCP_OAUTH_HOUSEHOLD_CLAIM`; the consent records it as
 *   its reference). `middleware/mcp-auth.ts` checks each one against the consent, its refresh
 *   tokens and the person's current household on every call, so revoking stops it at once.
 * - No session-backed client management (create, update, rotate, delete through better-auth's
 *   client routes) and no resource administration over HTTP: `clientPrivileges` and
 *   `resourcePrivileges` refuse every action.
 * - Sign-in and consent both land on the web app's consent page, which sends a signed-out
 *   visitor through the ordinary sign-in first (any method: password, passkey, Google, OIDC,
 *   with the second factor) and comes back to ask for consent.
 */
export function mcpOAuthPlugins(input: McpOAuthPolicyDeps & { appUrl: string }): BetterAuthPlugin[] {
  const consentPage = new URL('oauth/consent', input.appUrl.endsWith('/') ? input.appUrl : `${input.appUrl}/`).toString();
  const scopes = [...MCP_OAUTH_SCOPES];
  const householdReference = async (userId: string): Promise<string> => {
    const household = await input.householdReferenceOf(userId);
    if (household === null) refuse('FORBIDDEN', { error: 'access_denied', error_description: 'This account has no household yet.' });
    return household;
  };
  return [
    mcp({
      accessTokenExpiresIn: MCP_OAUTH_ACCESS_TOKEN_SECONDS,
      // The CIMD plugin's discovery, composed here rather than as the `cimd()` plugin so that it
      // can be wrapped (`resilientCimdDiscovery`).
      advertisedMetadata: { scopes_supported: scopes },
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientPrivileges: () => false,
      clientRegistrationDefaultApplicationType: 'infer',
      clientRegistrationDefaultScopes: scopes,
      consentPage,
      extensions: [{
        clientDiscovery: resilientCimdDiscovery(createCimdClientDiscovery({
          fetchClientMetadataResource,
          isMetadataDocumentUrlAllowed: (clientId) => isAllowedMcpClientIdUrl(clientId),
          metadataProfile: 'mcp-2026-07-28',
          metadataStaleIfError: CIMD_STALE_CLIENT_MS / 1000,
          onClientCreated: ({ client }) => {
            logger.info({ clientHost: new URL(client.clientId).host }, 'An MCP OAuth client made itself known by its metadata document');
          },
        })),
      }],
      // The household the consent was given for, carried by every token from it.
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { [MCP_OAUTH_HOUSEHOLD_CLAIM]: referenceId } : {}),
      grantTypes: ['authorization_code', 'refresh_token'],
      loginPage: consentPage,
      // Never a page of its own: only here so that each consent is stored for, and its tokens
      // carry, the household the person is in when they give it.
      postLogin: {
        consentReferenceId: ({ user }) => householdReference(user.id),
        page: consentPage,
        shouldRedirect: () => false,
      },
      prefix: { clientSecret: 'wm_oauth_cs_', refreshToken: 'wm_oauth_rt_' },
      rateLimit: MCP_OAUTH_RATE_LIMITS,
      resource: input.resource,
      resourcePrivileges: () => false,
      scopes,
      // A redirect the registration rule would refuse is never used, whichever way the client
      // made itself known: a metadata document may list any redirect.
      validateRedirectUri: (uri, _registered, matchesRegistered) => matchesRegistered && isAllowedMcpRedirectUri(uri),
    }),
    mcpOAuthPolicy(input),
  ];
}

/**
 * Take back every OAuth grant a person gave when they secure their account: on a password
 * change and on signing out of other devices or everywhere (better-auth's `/change-password`,
 * `/revoke-other-sessions`, `/revoke-sessions`). A password reset does the same through
 * `emailAndPassword.onPasswordReset`. Installed whether or not OAuth is on, so a grant from
 * before the switch went off does not survive a password change made while it was off.
 */
export function mcpOAuthRevocationPlugin(input: { revokeAll: (userId: string) => Promise<void> }): BetterAuthPlugin {
  return {
    hooks: {
      after: [
        {
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (returned instanceof Error || (returned instanceof Response && !returned.ok)) return;
            const userId = ctx.context.session?.user.id;
            if (userId) await input.revokeAll(userId);
          }),
          matcher: (ctx) => ctx.path === '/change-password' || ctx.path === '/revoke-sessions' || ctx.path === '/revoke-other-sessions',
        },
      ],
    },
    id: 'wondermoney-mcp-oauth-revocation',
  };
}
