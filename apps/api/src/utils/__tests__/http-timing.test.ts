import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';

import { assertTenantResolved } from '@middleware/tenant-scope';
import httpLogger from '@utils/logger-http';

interface HttpLog {
  error?: unknown;
  eventLoopBusyPct?: number;
  request: { url: string };
  response?: { statusCode: number };
  responseTime?: number;
  tenantReadyMs?: number;
}

const lines = vi.hoisted(() => [] as string[]);
vi.mock('@utils/logger', async () => {
  const { default: pino } = await import('pino');
  return { default: pino({}, { write: (line: string) => { lines.push(line); } }) };
});

it('logs timing on scoped responses without copying tenant, session or query data', async () => {
  const app = express();
  app.use(httpLogger);
  app.get(['/data', '/failure'], (req, _res, next) => {
    Object.assign(req, { tenant: { name: 'private-household' }, user: { name: 'private-member' } });
    next();
  }, assertTenantResolved, (req, res) => res.sendStatus(req.path === '/failure' ? 500 : 200));
  app.get('/public', (_req, res) => res.sendStatus(200));
  await Promise.all([
    request(app).get('/data?token=private-query').set('Cookie', 'token=private-cookie').expect(200),
    request(app).get('/failure').expect(500),
    request(app).get('/public').expect(200),
  ]);

  expect(lines.join('')).not.toContain('private-');
  const results = lines.map((line) => JSON.parse(line) as HttpLog).filter((log) => log.responseTime !== undefined);
  const scoped = results.find((log) => log.request.url.startsWith('/data'));
  expect(scoped?.tenantReadyMs).toBeGreaterThanOrEqual(0);
  expect(scoped?.eventLoopBusyPct).toBeGreaterThanOrEqual(0);
  expect(scoped?.eventLoopBusyPct).toBeLessThanOrEqual(100);
  const failure = results.find((log) => log.request.url === '/failure');
  expect(failure?.tenantReadyMs).toBeGreaterThanOrEqual(0);
  expect(failure?.response?.statusCode).toBe(500);
  expect(failure?.error).toBeDefined();
  const unscoped = results.find((log) => log.request.url === '/public');
  expect(unscoped).toBeDefined();
  expect(unscoped).not.toHaveProperty('tenantReadyMs');
  expect(unscoped).not.toHaveProperty('eventLoopBusyPct');
});
