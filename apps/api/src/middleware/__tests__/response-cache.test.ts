import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { cacheAtMost, cacheJson, createResponseCache } from '../response-cache';

const MINUTE = 60_000;

describe('ResponseCache', () => {
  it('returns a stored body until its time to live runs out, then forgets it', () => {
    const cache = createResponseCache('ttl', { maxBytes: 1024, maxEntries: 10 });

    cache.set('a', '{"a":1}', MINUTE, 0);

    expect(cache.get('a', MINUTE - 1)?.body).toBe('{"a":1}');
    expect(cache.get('a', MINUTE)).toBeUndefined();
    expect(cache.stats().entries).toBe(0);
  });

  it('evicts the least recently used entry once the entry cap is reached', () => {
    const cache = createResponseCache('entries', { maxBytes: 1024, maxEntries: 2 });

    cache.set('a', '1', MINUTE, 0);
    cache.set('b', '2', MINUTE, 0);
    cache.get('a', 1);
    cache.set('c', '3', MINUTE, 2);

    expect(cache.get('a', 3)?.body).toBe('1');
    expect(cache.get('b', 3)).toBeUndefined();
    expect(cache.get('c', 3)?.body).toBe('3');
    expect(cache.stats().entries).toBe(2);
  });

  it('evicts the oldest entries to stay within the byte cap', () => {
    const cache = createResponseCache('bytes', { maxBytes: 10, maxEntries: 100 });

    cache.set('a', '12345', MINUTE, 0);
    cache.set('b', '12345', MINUTE, 0);
    cache.set('c', '123', MINUTE, 0);

    expect(cache.get('a', 1)).toBeUndefined();
    expect(cache.stats()).toMatchObject({ bytes: 8, entries: 2 });
  });

  it('never stores a body larger than the byte cap', () => {
    const cache = createResponseCache('oversized', { maxBytes: 4, maxEntries: 100 });
    cache.set('small', '1', MINUTE, 0);

    expect(cache.set('big', '12345', MINUTE, 0)).toBe(false);
    expect(cache.get('big', 1)).toBeUndefined();
    expect(cache.get('small', 1)?.body).toBe('1');
  });

  it('replaces an entry stored again under the same key without counting it twice', () => {
    const cache = createResponseCache('replace', { maxBytes: 100, maxEntries: 10 });

    cache.set('a', '1234', MINUTE, 0);
    cache.set('a', '12', MINUTE, 0);

    expect(cache.stats()).toMatchObject({ bytes: 2, entries: 1 });
  });
});

describe('cacheJson', () => {
  function appWith(keyOf: (req: express.Request) => null | string, status = 200) {
    const cache = createResponseCache('http', { maxBytes: 1024 * 1024, maxEntries: 100 });
    let calls = 0;
    const app = express();
    app.get('/thing', cacheJson(cache, MINUTE, keyOf), (_req, res) => {
      calls += 1;
      res.status(status).json({ calls });
    });
    return { app, cache, calls: () => calls };
  }

  it('answers repeat requests for one key from the cache with the same JSON body', async () => {
    const { app, calls } = appWith(() => 'thing');

    const first = await request(app).get('/thing');
    const second = await request(app).get('/thing?ignored=1');

    expect(first.body).toEqual({ calls: 1 });
    expect(second.body).toEqual({ calls: 1 });
    expect(second.headers['content-type']).toMatch(/^application\/json/);
    expect(second.headers['cache-control']).toMatch(/^private, max-age=\d+$/);
    expect(calls()).toBe(1);
  });

  it('never stores an error response', async () => {
    const { app, cache, calls } = appWith(() => 'thing', 502);

    await request(app).get('/thing');
    const second = await request(app).get('/thing');

    expect(second.status).toBe(502);
    expect(second.headers['cache-control']).toBe('no-store');
    expect(calls()).toBe(2);
    expect(cache.stats().entries).toBe(0);
  });

  it.each([['less', 1000, 1], ['no longer than the route allows', 2 * MINUTE, 60]])('keeps an answer for %s when its handler says so', async (_name, ms, seconds) => {
    const cache = createResponseCache('http', { maxBytes: 1024 * 1024, maxEntries: 100 });
    const app = express();
    app.get('/thing', cacheJson(cache, MINUTE, () => 'thing'), (_req, res) => {
      cacheAtMost(res, ms);
      res.json({ part: null });
    });

    const { headers } = await request(app).get('/thing');

    expect(headers['cache-control']).toBe(`private, max-age=${seconds}`);
    expect(cache.get('thing', Date.now() + seconds * 1000)).toBeUndefined();
  });

  it('passes the request through uncached when no key can be built', async () => {
    const { app, cache, calls } = appWith(() => null);

    await request(app).get('/thing');
    await request(app).get('/thing');

    expect(calls()).toBe(2);
    expect(cache.stats().entries).toBe(0);
  });
});
