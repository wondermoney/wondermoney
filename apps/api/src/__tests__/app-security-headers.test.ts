import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The security headers of the real application, pinned whole: a change to any of them, ours or a
 * helmet default's, can stop the web app, an OAuth window or an install without HTTPS from
 * working, so it has to be made on purpose. Only the database is stood in for; every request here
 * is answered without one.
 */
vi.mock('@app/database/di', () => {
  const connection = () => ({ isConnected: vi.fn().mockResolvedValue(true) });
  const em = { fork: () => ({ getConnection: connection }), getConnection: connection };
  return { connectDatabase: vi.fn().mockResolvedValue({ em }), DI: { em } };
});
vi.mock('@service/sentry', () => ({}));

const SECURITY_HEADERS = {
  'content-security-policy': [
    "base-uri 'self'",
    "connect-src 'self' https: http://localhost:3000 http://localhost:3001",
    "default-src 'self'",
    "font-src 'self' https: data:",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "img-src 'self' data:",
    "object-src 'none'",
    "script-src 'self'",
    "script-src-attr 'none'",
    "style-src 'self' https: 'unsafe-inline'",
    'upgrade-insecure-requests',
  ],
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-site',
  'origin-agent-cluster': '?1',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-dns-prefetch-control': 'off',
  'x-download-options': 'noopen',
  'x-frame-options': 'DENY',
  'x-permitted-cross-domain-policies': 'none',
  'x-xss-protection': '0',
};

/** Every response header a browser reads as a security policy, including one not pinned above. */
const isSecurityHeader = (name: string) =>
  name in SECURITY_HEADERS
  || /^(?:content-security-policy|cross-origin|permissions-policy|x-powered-by|x-(?!request-id$|ratelimit|robots-tag$))/u.test(name);

const securityHeadersOf = (headers: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(headers)
      .filter(([name]) => isSecurityHeader(name))
      // The order of a policy's directives means nothing.
      .map(([name, value]) => [name, name === 'content-security-policy' ? value.split(';').sort() : value]),
  );

describe('the security headers of every response', () => {
  let host: Express;

  beforeAll(async () => {
    Object.assign(process.env, { ADMIN_API_KEY: 'admin-key', MCP_OAUTH_ENABLED: 'true', NODE_ENV: 'production', PORT: '3001' });
    const { default: Application } = await import('../app');
    const app = new Application();
    await app.connect();
    await app.init(false);
    host = app.host;
  }, 60_000);

  it.each([
    { answer: 'JSON', path: '/v1/health', status: 200 },
    { answer: 'an unknown path', path: '/nope', status: 404 },
    { answer: 'a data route without a session', path: '/v1/account', status: 401 },
    { answer: 'the API reference page', path: '/docs/', status: 200 },
    { answer: 'a script of the API reference', path: '/docs/swagger-ui-init.js', status: 200 },
    { answer: 'the OAuth metadata', path: '/.well-known/oauth-protected-resource/v1/mcp', status: 200 },
  ])('are the same on $answer', async ({ path, status }) => {
    const response = await request(host).get(path).set('x-api-key', 'admin-key');

    expect(response.status).toBe(status);
    expect(securityHeadersOf(response.headers)).toEqual(SECURITY_HEADERS);
  });

  it('are the same on the MCP server\'s refusal', async () => {
    const response = await request(host).post('/v1/mcp').send({ id: 1, jsonrpc: '2.0', method: 'tools/list' });

    expect(response.status).toBe(401);
    expect(securityHeadersOf(response.headers)).toEqual(SECURITY_HEADERS);
  });
});
