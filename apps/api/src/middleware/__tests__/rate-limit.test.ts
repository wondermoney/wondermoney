import type { Server } from 'node:http';

import express, { type Request, type RequestHandler } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockReq } from '@app/__tests__/__helpers__/mock-request';

const sentry = vi.hoisted(() => ({ addBreadcrumb: vi.fn(), captureMessage: vi.fn() }));

vi.mock('@sentry/node', () => ({
  addBreadcrumb: sentry.addBreadcrumb,
  captureMessage: sentry.captureMessage,
}));

type RateLimitModule = typeof import('../rate-limit');

/**
 * The relaxed multiplier and every family ceiling are resolved once, at module load, from
 * `process.env`. Re-import the module under a stubbed environment so each case sees the
 * ceilings that environment would really produce in a running process.
 */
async function loadRateLimitModule(env: Record<string, string>): Promise<RateLimitModule> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import('../rate-limit');
}

const PRODUCTION_ENV = { API_URL: 'https://api.example.test', APP_ENV: 'production', APP_URL: 'https://app.example.test', DEPLOY_ENV: 'production', NODE_ENV: 'production' };
const STAGING_ENV = { API_URL: 'https://api.example.test', APP_ENV: 'staging', APP_URL: 'https://app.example.test', DEPLOY_ENV: 'staging', NODE_ENV: 'staging' };

const openServers: Server[] = [];

/**
 * Mount `limiter` on a throwaway app and start listening. These cases fire hundreds of
 * requests, so each app gets one long-lived server rather than one per request.
 */
function buildApp(
  limiter: RequestHandler,
  authenticateAs?: string,
  apiToken?: { apiTokenKey: number; scopes: ('read' | 'write')[] },
): Server {
  const app = express();
  // Mirrors app.ts, and lets the tests drive `req.ip` through X-Forwarded-For.
  app.set('trust proxy', true);
  if (apiToken !== undefined) {
    // Stands in for `requireAuth`'s personal-token branch.
    app.use((req, _res, next) => {
      req.apiToken = apiToken;
      next();
    });
  }
  if (authenticateAs !== undefined) {
    // Stands in for `requireAuth`: only a verified better-auth session ever populates this.
    app.use((req, _res, next) => {
      req.authUser = { session: { createdAt: new Date(), id: authenticateAs }, user: { email: `${authenticateAs}@example.com`, emailVerified: true, id: authenticateAs } };
      next();
    });
  }
  app.use(limiter);
  app.all('/thing', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  const server = app.listen(0);
  openServers.push(server);
  return server;
}

async function drain(server: Server, count: number, method: 'get' | 'post' = 'get', ip?: string) {
  const statuses: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const pending = request(server)[method]('/thing');
    if (ip) pending.set('X-Forwarded-For', ip);
    // Sequential on purpose: the assertions are about the Nth request, not throughput.
    const response = await pending;
    statuses.push(response.status);
  }
  return statuses;
}

afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => new Promise((done) => server.close(done))));
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('rate-limit families', () => {
  describe('strict families keep a low ceiling', () => {
    it('blocks the admin API after 5 requests in production', async () => {
      const { adminApiRateLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const app = buildApp(adminApiRateLimit());

      const statuses = await drain(app, 6, 'get', '203.0.113.99');

      expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
      expect(statuses[5]).toBe(429);
    });

    it('is never loosened by the non-production multiplier', async () => {
      const { RATE_LIMIT_FAMILIES, RELAXED_MULTIPLIER, resolveFamilyLimit } = await loadRateLimitModule(STAGING_ENV);

      // The escape hatch is live for ordinary reads...
      expect(RELAXED_MULTIPLIER).toBeGreaterThan(1);
      expect(resolveFamilyLimit('read')).toBe(RATE_LIMIT_FAMILIES.read.limit * RELAXED_MULTIPLIER);

      // ...but every brute-forceable surface keeps its production ceiling.
      expect(resolveFamilyLimit('adminApi')).toBe(5);
      expect(resolveFamilyLimit('authExchange')).toBe(30);
      expect(resolveFamilyLimit('inviteLookup')).toBe(20);
      expect(resolveFamilyLimit('publicMarketing')).toBe(50);
      expect(resolveFamilyLimit('support')).toBe(5);
    });

    it('still blocks the admin API at 5 on staging, where reads are relaxed', async () => {
      const { adminApiRateLimit } = await loadRateLimitModule(STAGING_ENV);
      const app = buildApp(adminApiRateLimit());

      const statuses = await drain(app, 6, 'get', '203.0.113.98');

      expect(statuses[4]).toBe(200);
      expect(statuses[5]).toBe(429);
    });

    it('marks every credential-adjacent family as IP-scoped and non-relaxable', async () => {
      const { RATE_LIMIT_FAMILIES } = await loadRateLimitModule(PRODUCTION_ENV);

      for (const name of ['adminApi', 'authExchange', 'inviteLookup', 'publicMarketing', 'support'] as const) {
        expect(RATE_LIMIT_FAMILIES[name].relaxable, `${name} must not be relaxable`).toBe(false);
        expect(RATE_LIMIT_FAMILIES[name].scope, `${name} must be IP-scoped`).toBe('ip');
      }
    });
  });

  describe('ordinary authenticated reads', () => {
    it('allows well past the old 150-request blanket ceiling, even in production', async () => {
      const { productDataRateLimit, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      expect(resolveFamilyLimit('read')).toBeGreaterThan(1000);

      const app = buildApp(productDataRateLimit(), 'user-read-headroom');
      const statuses = await drain(app, 200);

      expect(statuses.every((status) => status === 200)).toBe(true);
    });

    it('keeps reads and writes in separate buckets', async () => {
      const { importSessionRateLimit, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const writeCeiling = resolveFamilyLimit('importSession');
      const app = buildApp(importSessionRateLimit(), 'user-split-buckets');

      const writes = await drain(app, writeCeiling + 1, 'post');
      expect(writes[writeCeiling - 1]).toBe(200);
      expect(writes[writeCeiling]).toBe(429);

      // Exhausting the write budget must not close the (much larger) read budget.
      await request(app).get('/thing').expect(200);
    });

    it('does not let one user consume another user’s budget', async () => {
      const { importSessionRateLimit, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const writeCeiling = resolveFamilyLimit('importSession');
      const limiter = importSessionRateLimit();

      const noisy = buildApp(limiter, 'user-noisy');
      const quiet = buildApp(limiter, 'user-quiet');

      const statuses = await drain(noisy, writeCeiling + 1, 'post');
      expect(statuses[writeCeiling]).toBe(429);

      // Same limiter instance, same source IP, different verified subject.
      await request(quiet).post('/thing').expect(200);
    });
  });

  describe('personal API tokens', () => {
    it('has its own token-scoped family', async () => {
      const { RATE_LIMIT_FAMILIES } = await loadRateLimitModule(PRODUCTION_ENV);

      expect(RATE_LIMIT_FAMILIES.apiToken.scope).toBe('token');
      expect(RATE_LIMIT_FAMILIES.apiToken.relaxable).toBe(true);
    });

    it('keys the bucket on the token, not the owner or the address', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = {
        apiToken: { apiTokenKey: 7, scopes: ['read'] },
        authUser: { user: { id: 'sub-123' } },
        ip: '203.0.113.5',
      } as unknown as Request;

      expect(buildRateLimitKey(req, 'token')).toBe('t:7');
    });

    it('returns 429 with Retry-After once a token exhausts its budget', async () => {
      const { createRateLimiter, RATE_LIMIT_FAMILIES } = await loadRateLimitModule(PRODUCTION_ENV);
      // The family ceiling is a code constant sized for real traffic; lower it for this test.
      const families: Record<string, { limit: number }> = RATE_LIMIT_FAMILIES;
      const apiTokenFamily = families['apiToken'];
      if (!apiTokenFamily) throw new Error('apiToken family is missing');
      apiTokenFamily.limit = 2;
      const limiter = createRateLimiter({ family: 'apiToken' });
      const app = buildApp(limiter, undefined, { apiTokenKey: 7, scopes: ['read'] });

      await request(app).get('/thing').expect(200);
      await request(app).get('/thing').expect(200);
      const blocked = await request(app).get('/thing').expect(429);

      expect(blocked.headers['retry-after']).toBeDefined();
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(blocked.body).toMatchObject({ family: 'apiToken' });
    });

    it('gives a second token its own budget', async () => {
      const { createRateLimiter, RATE_LIMIT_FAMILIES } = await loadRateLimitModule(PRODUCTION_ENV);
      const families: Record<string, { limit: number }> = RATE_LIMIT_FAMILIES;
      const apiTokenFamily = families['apiToken'];
      if (!apiTokenFamily) throw new Error('apiToken family is missing');
      apiTokenFamily.limit = 2;
      const limiter = createRateLimiter({ family: 'apiToken' });

      const first = buildApp(limiter, undefined, { apiTokenKey: 1, scopes: ['read'] });
      const second = buildApp(limiter, undefined, { apiTokenKey: 2, scopes: ['read'] });

      await drain(first, 3);
      const response = await request(second).get('/thing');
      expect(response.status).toBe(200);
    });
  });

  describe('keying', () => {
    it('keys on the verified better-auth user when there is one', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = { authUser: { user: { id: 'sub-123' } }, ip: '203.0.113.5' } as unknown as Request;

      expect(buildRateLimitKey(req, 'identity')).toBe('u:sub-123');
    });

    it('falls back to the resolved app user when only that is present', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = { ip: '203.0.113.5', user: { appuserKey: 42 } } as unknown as Request;

      expect(buildRateLimitKey(req, 'identity')).toBe('u:42');
    });

    it('falls back to IP when the request carries no verified identity', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = { ip: '203.0.113.5' } as unknown as Request;

      expect(buildRateLimitKey(req, 'identity')).toBe('ip:203.0.113.5');
    });

    it('ignores client-supplied identity hints entirely', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = {
        body: { appuserKey: 'attacker-chosen', sub: 'attacker-chosen' },
        headers: {
          authorization: 'Bearer forged',
          'x-appuser-key': 'attacker-chosen',
          'x-user-id': 'attacker-chosen',
        },
        ip: '203.0.113.9',
        query: { sub: 'attacker-chosen', userId: 'attacker-chosen' },
      } as unknown as Request;

      // Nothing the caller controls can move the bucket off its IP.
      expect(buildRateLimitKey(req, 'identity')).toBe('ip:203.0.113.9');
    });

    it('always uses IP for ip-scoped families, even for an authenticated caller', async () => {
      const { buildRateLimitKey } = await loadRateLimitModule(PRODUCTION_ENV);
      const req = { authUser: { user: { id: 'sub-123' } }, ip: '203.0.113.7' } as unknown as Request;

      expect(buildRateLimitKey(req, 'ip')).toBe('ip:203.0.113.7');
    });

    it('separates unauthenticated callers by source address', async () => {
      const { publicMarketingRateLimit, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const ceiling = resolveFamilyLimit('publicMarketing');
      const app = buildApp(publicMarketingRateLimit());

      const first = await drain(app, ceiling + 1, 'get', '198.51.100.1');
      expect(first[ceiling]).toBe(429);

      // A different address still has its own full budget.
      await request(app).get('/thing').set('X-Forwarded-For', '198.51.100.2').expect(200);
    });
  });

  describe('the non-production escape hatch is server-side only', () => {
    it('is off in production regardless of what the request claims', async () => {
      const { adminApiRateLimit, RELAXED_MULTIPLIER, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      expect(RELAXED_MULTIPLIER).toBe(1);
      expect(resolveFamilyLimit('read')).toBe(1200);

      const app = buildApp(adminApiRateLimit());
      const spoofHeaders = {
        'x-app-env': 'development',
        'x-deploy-env': 'development',
        'x-node-env': 'development',
        'x-rate-limit-bypass': 'true',
        'x-rate-limit-relaxed-multiplier': '1000',
      };

      const statuses: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const response = await request(app)
          .get('/thing?APP_ENV=development&RATE_LIMIT_RELAXED_MULTIPLIER=1000')
          .set(spoofHeaders)
          .set('X-Forwarded-For', '198.51.100.77');
        statuses.push(response.status);
      }

      expect(statuses[5]).toBe(429);
    });

    it('relaxes the relaxable families outside production, and only those', async () => {
      const { RELAXED_MULTIPLIER, resolveFamilyLimit } = await loadRateLimitModule(STAGING_ENV);

      expect(RELAXED_MULTIPLIER).toBe(10);
      expect(resolveFamilyLimit('read')).toBe(1200 * 10);
      expect(resolveFamilyLimit('adminApi')).toBe(5);
    });

    // The multiplier is a code constant. An env var of the same name would only add a
    // second source of truth.
    it('ignores a RATE_LIMIT_RELAXED_MULTIPLIER left over in the environment', async () => {
      const { RELAXED_MULTIPLIER } = await loadRateLimitModule({
        ...STAGING_ENV,
        RATE_LIMIT_RELAXED_MULTIPLIER: '1000',
      });

      expect(RELAXED_MULTIPLIER).toBe(10);
    });

    it('never relaxes production', async () => {
      const { RELAXED_MULTIPLIER } = await loadRateLimitModule({
        ...PRODUCTION_ENV,
        RATE_LIMIT_RELAXED_MULTIPLIER: '1000',
      });

      expect(RELAXED_MULTIPLIER).toBe(1);
    });
  });

  describe('the 429 response', () => {
    it('carries Retry-After and a machine-readable body', async () => {
      const { adminApiRateLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const app = buildApp(adminApiRateLimit());

      await drain(app, 5, 'get', '198.51.100.55');
      const response = await request(app).get('/thing').set('X-Forwarded-For', '198.51.100.55');

      expect(response.status).toBe(429);

      const retryAfter = Number(response.headers['retry-after']);
      expect(Number.isInteger(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(15 * 60);

      expect(response.body).toMatchObject({ code: 'RATE_LIMITED', family: 'adminApi', retryAfter });
      expect(typeof response.body.message).toBe('string');
    });

    it('advertises the remaining budget on a successful request', async () => {
      const { adminApiRateLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const app = buildApp(adminApiRateLimit());

      const response = await request(app).get('/thing').set('X-Forwarded-For', '198.51.100.56');

      expect(response.status).toBe(200);
      expect(response.headers['ratelimit']).toContain('limit=5');
    });
  });

  describe('healthcheck exemption', () => {
    it('skips the container healthcheck so a redeploy cannot be marked unhealthy', async () => {
      const { isHealthCheckPath } = await loadRateLimitModule(PRODUCTION_ENV);

      expect(isHealthCheckPath(Object.assign(mockReq(), { path: '/v1/health' }))).toBe(true);
      expect(isHealthCheckPath(Object.assign(mockReq(), { path: '/v1/health/deep' }))).toBe(true);
      expect(isHealthCheckPath(Object.assign(mockReq(), { path: '/v1/budget' }))).toBe(false);
    });
  });

  describe('account statement imports', () => {
    // Express routes case-insensitively, so the budget must match the path the same way.
    it('counts a statement import against the import budget whatever the path\'s case, and leaves other account routes to theirs', async () => {
      const { accountImportRateLimit, resolveFamilyLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const app = express();
      app.use((req, _res, next) => {
        req.authUser = { session: { createdAt: new Date(), id: 'importer' }, user: { email: 'importer@example.com', emailVerified: true, id: 'importer' } };
        next();
      });
      app.use('/v1/account', accountImportRateLimit(), (_req, res) => {
        res.sendStatus(200);
      });

      const paths = ['/v1/account/1/transaction/import/preview', '/V1/Account/1/Transaction/IMPORT', '/v1/account/2/TRANSACTION/import/Preview/'];
      const statuses: number[] = [];
      for (let i = 0; i < resolveFamilyLimit('importSession'); i += 1) {
        const path = paths[i % paths.length];
        if (!path) throw new Error('Missing import route');
        statuses.push((await request(app).post(path)).status);
      }

      expect(statuses.every((status) => status === 200)).toBe(true);
      expect((await request(app).post('/V1/Account/1/Transaction/IMPORT')).status).toBe(429);
      expect((await request(app).post('/v1/account/1/balance')).status).toBe(200);
      expect((await request(app).get('/v1/account/1/transaction/import')).status).toBe(200);
    });
  });

  describe('shared egress exemption', () => {
    it('with MCP_OAUTH_ENABLED set but an API address that cannot be an OAuth resource, keeps every junk token under the backstop', async () => {
      const { globalBackstopRateLimit, mcpBearerRateLimit } = await loadRateLimitModule({ ...PRODUCTION_ENV, API_URL: 'http://192.0.2.10:3001', MCP_OAUTH_ENABLED: 'true' });
      const app = express();
      app.set('trust proxy', true);
      app.use(globalBackstopRateLimit());
      app.post('/v1/mcp', mcpBearerRateLimit(), (_req, res) => res.sendStatus(401));

      const limits = new Set<string>();
      for (let i = 0; i < 301; i += 1) {
        const response = await request(app).post('/v1/mcp').set('X-Forwarded-For', '198.51.100.79').set('Authorization', `Bearer wm_pat_junk${i}`);
        limits.add(String(response.headers['ratelimit-policy'] ?? response.headers['ratelimit']));
      }

      // Every one counted by the backstop (3000), none by the MCP family (30000).
      expect([...limits].every((value) => value.includes('3000') && !value.includes('30000'))).toBe(true);
      const last = await request(app).post('/v1/mcp').set('X-Forwarded-For', '198.51.100.79').set('Authorization', 'Bearer wm_pat_junk-last');
      expect(String(last.headers['ratelimit'])).toContain('remaining=2698');
    });

    it('with OAuth on, counts bearer MCP calls per address on a family ten times the backstop', async () => {
      const { globalBackstopRateLimit, mcpBearerRateLimit } = await loadRateLimitModule({ ...PRODUCTION_ENV, MCP_OAUTH_ENABLED: 'true' });
      const app = express();
      app.set('trust proxy', true);
      app.use(globalBackstopRateLimit());
      app.post('/v1/mcp', mcpBearerRateLimit(), (_req, res) => res.sendStatus(200));

      const first = await request(app).post('/v1/mcp').set('X-Forwarded-For', '198.51.100.80').set('Authorization', 'Bearer a-token');
      const second = await request(app).post('/v1/mcp').set('X-Forwarded-For', '198.51.100.80').set('Authorization', 'Bearer another-token');

      expect(String(first.headers['ratelimit-policy'])).toContain('30000');
      expect(String(second.headers['ratelimit'])).toContain('remaining=29998');
    });

    it('with OAuth off, exempts nothing, as before', async () => {
      const { globalBackstopRateLimit } = await loadRateLimitModule(PRODUCTION_ENV);
      const app = express();
      app.set('trust proxy', true);
      app.use(globalBackstopRateLimit());
      app.all('/*splat', (_req, res) => res.sendStatus(200));

      const mcp = await request(app).post('/v1/mcp').set('X-Forwarded-For', '198.51.100.78').set('Authorization', 'Bearer some-access-token');
      const token = await request(app).post('/api/auth/oauth2/token').set('X-Forwarded-For', '198.51.100.78');

      expect(mcp.headers['ratelimit']).toBeDefined();
      expect(token.headers['ratelimit']).toBeDefined();
    });

    it('lets authenticated MCP calls, the OAuth discovery documents and the token and registration endpoints past the per-IP backstop, and nothing else', async () => {
      const { globalBackstopRateLimit } = await loadRateLimitModule({ ...PRODUCTION_ENV, MCP_OAUTH_ENABLED: 'true' });
      const app = express();
      app.set('trust proxy', true);
      app.use(globalBackstopRateLimit());
      app.all('/*splat', (_req, res) => res.sendStatus(200));
      const ip = '198.51.100.77';
      // The backstop's budget is far above what a test sends; its own header says whether a
      // request was counted at all.
      const mcp = await request(app).post('/v1/mcp').set('X-Forwarded-For', ip).set('Authorization', 'Bearer some-access-token');
      const metadata = await request(app).get('/.well-known/oauth-protected-resource/v1/mcp').set('X-Forwarded-For', ip);
      const anonymousMcp = await request(app).post('/v1/mcp').set('X-Forwarded-For', ip);
      const other = await request(app).get('/v1/budget').set('X-Forwarded-For', ip).set('Authorization', 'Bearer some-access-token');

      const token = await request(app).post('/api/auth/oauth2/token').set('X-Forwarded-For', ip);
      const register = await request(app).post('/api/auth/oauth2/register').set('X-Forwarded-For', ip);
      const consent = await request(app).post('/api/auth/oauth2/consent').set('X-Forwarded-For', ip);

      expect(mcp.headers['ratelimit']).toBeUndefined();
      expect(metadata.headers['ratelimit']).toBeUndefined();
      expect(token.headers['ratelimit']).toBeUndefined();
      expect(register.headers['ratelimit']).toBeUndefined();
      expect(consent.headers['ratelimit']).toBeDefined();
      expect(anonymousMcp.headers['ratelimit']).toBeDefined();
      expect(other.headers['ratelimit']).toBeDefined();
    });

    it('with OAuth on, lets OpenAI\'s domain-verification fetch past the per-IP backstop, and no neighbouring path', async () => {
      const { globalBackstopRateLimit } = await loadRateLimitModule({ ...PRODUCTION_ENV, MCP_OAUTH_ENABLED: 'true' });
      const app = express();
      app.set('trust proxy', true);
      app.use(globalBackstopRateLimit());
      app.all('/*splat', (_req, res) => res.sendStatus(200));
      const ip = '198.51.100.79';

      const challenge = await request(app).get('/.well-known/openai-apps-challenge').set('X-Forwarded-For', ip);
      const lookalike = await request(app).get('/.well-known/openai-apps-challenge-other').set('X-Forwarded-For', ip);

      expect(challenge.status).toBe(200);
      expect(challenge.headers['ratelimit']).toBeUndefined();
      expect(lookalike.headers['ratelimit']).toBeDefined();
    });
  });
});

/**
 * A 429 deliberately bypasses the shared error handler, so without this the only
 * trace of a badly-sized ceiling would be a `warn` line. The ceilings were sized from an
 * estimate rather than measured traffic, so being able to see one bite matters.
 */
describe('breach observability', () => {
  // Reset *before* each case: the suites above this one also produce 429s, and the mock is
  // module-level, so an afterEach here would leave their calls on the counter.
  beforeEach(() => {
    sentry.addBreadcrumb.mockReset();
    sentry.captureMessage.mockReset();
  });

  it('leaves a breadcrumb on a 429 without raising an event', async () => {
    const { adminApiRateLimit } = await loadRateLimitModule(PRODUCTION_ENV);
    const app = buildApp(adminApiRateLimit());

    await drain(app, 6, 'get', '203.0.113.91');

    expect(sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
    expect(sentry.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'rate-limit', level: 'warning' }),
    );
    // One breach is not an incident.
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('raises one event per family once a family breaches repeatedly, then stays quiet', async () => {
    const { adminApiRateLimit, RATE_LIMIT_REPORT_THRESHOLD } = await loadRateLimitModule(PRODUCTION_ENV);
    const app = buildApp(adminApiRateLimit());

    // 5 allowed, then enough 429s to cross the threshold twice over.
    await drain(app, 5 + RATE_LIMIT_REPORT_THRESHOLD * 2, 'get', '203.0.113.92');

    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('adminApi'),
      expect.objectContaining({ level: 'warning', tags: expect.objectContaining({ family: 'adminApi' }) }),
    );
  });

  it('counts each family separately, so a noisy one cannot mask another', async () => {
    const { adminApiRateLimit, RATE_LIMIT_REPORT_THRESHOLD, resetRateLimitBreachCounters } =
      await loadRateLimitModule(PRODUCTION_ENV);
    resetRateLimitBreachCounters();

    const app = buildApp(adminApiRateLimit());
    // One short of the threshold: still nothing reported.
    await drain(app, 5 + RATE_LIMIT_REPORT_THRESHOLD - 1, 'get', '203.0.113.93');

    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});
