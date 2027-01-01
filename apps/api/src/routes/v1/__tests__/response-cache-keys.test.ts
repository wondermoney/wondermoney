import type { Server } from 'node:http';

import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { responseCaches } from '@middleware/response-cache';

/**
 * The in-process response caches on the account reference routes and the market-data routes
 * hold whole response bodies, so the number of entries must never depend on parts of the
 * request a handler ignores. Each case mounts the real router and counts handler calls and
 * cache entries.
 */

const { calls, controllerStub } = vi.hoisted(() => {
  const RESERVED_MODULE_KEYS = new Set(['__esModule', 'constructor', 'default', 'then', 'toJSON']);
  const calls = new Map<string, number>();

  return {
    calls,
    controllerStub: () =>
      new Proxy<Record<string, unknown>>({}, {
        get: (target, property) => {
          if (typeof property !== 'string' || RESERVED_MODULE_KEYS.has(property)) return undefined;
          target[property] ??= (req: express.Request, res: express.Response) => {
            calls.set(property, (calls.get(property) ?? 0) + 1);
            res.json({ handler: property, params: req.params, query: req.query });
          };
          return target[property];
        },
        getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true, value: undefined }),
        has: () => true,
        ownKeys: () => [],
      }),
  };
});

vi.mock('@controller/account', controllerStub);
vi.mock('@controller/account/credit-card', controllerStub);
vi.mock('@controller/tag', controllerStub);
vi.mock('@controller/transaction-reimbursement', controllerStub);
vi.mock('@controller/transaction-split', controllerStub);
vi.mock('@controller/financial-markets', controllerStub);
vi.mock('@controller/watchlist', controllerStub);
vi.mock('@middleware/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@middleware/rate-limit')>()),
  marketDataRateLimit: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => {
    next();
  },
}));

function cacheEntries(name: string): number {
  const cache = responseCaches().find((candidate) => candidate.name === name);
  if (!cache) throw new Error(`no response cache named ${name}`);
  return cache.stats().entries;
}

async function listen(routerModule: string): Promise<Server> {
  const { default: router } = (await import(routerModule)) as { default: express.Router };
  const app = express();
  app.use(router);
  return await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => { resolve(server); });
  });
}

beforeEach(() => {
  calls.clear();
  for (const cache of responseCaches()) cache.clear();
});

describe('account reference routes', () => {
  let server: Server;
  beforeAll(async () => {
    server = await listen('@route/account');
  });
  afterAll(() => {
    server.close();
  });

  const routes: [string, string][] = [
    ['/currencies', 'getCurrencies'],
    ['/transaction-types', 'getTransactionTypes'],
    ['/financial-institutions', 'getAccountFinancialInstitutions'],
    ['/account-types', 'getAccountTypes'],
  ];

  it.each(routes)('GET %s keeps one cache entry whatever the query string or path spelling', async (path, handler) => {
    const variants = [path, `${path}/`, path.toUpperCase()];
    for (let index = 0; index < 50; index += 1) variants.push(`${path}?r=${index}`);

    for (const url of variants) {
      const response = await request(server).get(url);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ handler });
    }

    expect(calls.get(handler)).toBe(1);
    expect(cacheEntries('account-reference')).toBe(1);
  });

  it('holds at most one entry per reference route', async () => {
    for (const [path] of routes) {
      for (let index = 0; index < 5; index += 1) await request(server).get(`${path}?r=${index}`);
    }

    expect(cacheEntries('account-reference')).toBe(routes.length);
  });
});

describe('market-data routes', () => {
  let server: Server;
  let limits: { maxBytes: number; maxEntries: number };
  beforeAll(async () => {
    server = await listen('@route/financial-markets');
    ({ MARKET_DATA_CACHE_LIMITS: limits } = (await import('@route/financial-markets')) as {
      MARKET_DATA_CACHE_LIMITS: typeof limits;
    });
  });
  afterAll(() => {
    server.close();
  });

  it('ignores query parameters the handler does not read', async () => {
    for (let index = 0; index < 50; index += 1) {
      await request(server).get(`/ticker/AAPL/quote?r=${index}`);
      await request(server).get(`/ticker/AAPL/info?r=${index}`);
      await request(server).get(`/ticker/AAPL/historical-dividend?r=${index}`);
    }

    expect(calls.get('getQuote')).toBe(1);
    expect(calls.get('getCompanyInformation')).toBe(1);
    expect(calls.get('getHistoricalDividend')).toBe(1);
    expect(cacheEntries('market-data')).toBe(3);
  });

  it('keys historical prices on the validated range and dividend switch only', async () => {
    const range = 'from=2020-01-01&to=2021-01-01';
    for (let index = 0; index < 20; index += 1) {
      await request(server).get(`/ticker/AAPL/historical-price?${range}&r=${index}`);
    }
    // The same validated values spelled differently share the entry.
    await request(server).get('/ticker/AAPL/historical-price?to=2021-01-01&from=2020-01-01&includeDividends=false');
    expect(calls.get('getHistoricalPrice')).toBe(1);

    await request(server).get(`/ticker/AAPL/historical-price?${range}&includeDividends=true`);
    await request(server).get('/ticker/AAPL/historical-price?from=2020-01-02&to=2021-01-01');
    await request(server).get('/ticker/MSFT/historical-price?from=2020-01-01&to=2021-01-01');

    expect(calls.get('getHistoricalPrice')).toBe(4);
    expect(cacheEntries('market-data')).toBe(4);
  });

  it('keys ticker search on the trimmed search term only', async () => {
    await request(server).get('/ticker/search?searchTerm=apple');
    await request(server).get('/ticker/search?searchTerm=%20apple%20&r=1');
    await request(server).get('/ticker/search?r=2&searchTerm=apple');

    expect(calls.get('searchTicker')).toBe(1);
    expect(cacheEntries('market-data')).toBe(1);
  });

  it('never stores a request that fails validation', async () => {
    for (let index = 0; index < 10; index += 1) {
      await request(server).get(`/ticker/search?searchTerm=${'%3C'.repeat(index + 1)}`);
      await request(server).get(`/ticker/AAPL/historical-price?from=bad-${index}`);
    }

    expect(cacheEntries('market-data')).toBe(0);
  });

  it('stays within its entry cap however many distinct tickers are requested', async () => {
    for (let index = 0; index < limits.maxEntries + 25; index += 1) {
      await request(server).get(`/ticker/T${index}/quote`);
    }

    expect(cacheEntries('market-data')).toBe(limits.maxEntries);
  });
});
