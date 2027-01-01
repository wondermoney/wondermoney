import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { browserCors } from '../browser-cors';
import { errorHandler } from '../error-handler';

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock('@sentry/node', () => sentry);
vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), warn: vi.fn() } }));

const allowedOrigin = 'https://app.example.test';
const disallowedOrigin = 'https://other.example.test';

function appWithCors() {
  const app = express();
  app.use(browserCors);
  app.post(['/test', '/api/auth/verify-email'], (_req, res) => res.sendStatus(204));
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  vi.stubEnv('CORS_ALLOWED_ORIGINS', allowedOrigin);
  sentry.captureException.mockClear();
});

afterEach(() => vi.unstubAllEnvs());

describe('browserCors', () => {
  it('rejects disallowed origins as client errors without reporting them to Sentry', async () => {
    const res = await request(appWithCors()).post('/test').set('Origin', disallowedOrigin);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('forbidden');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('allows credentialed requests from a configured origin', async () => {
    const res = await request(appWithCors()).post('/test').set('Origin', allowedOrigin);

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('lets the web app send the request key', async () => {
    const res = await request(appWithCors()).options('/test').set({ 'Access-Control-Request-Headers': 'content-type,idempotency-key', 'Access-Control-Request-Method': 'POST', Origin: allowedOrigin });

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-headers']).toContain('idempotency-key');
  });

  it('lets requests without an Origin reach the route', async () => {
    const res = await request(appWithCors()).post('/test');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets the same-origin email confirmation form reach its handler without granting CORS access', async () => {
    const res = await request(appWithCors()).post('/api/auth/verify-email').set('Origin', 'https://api.example.test');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
