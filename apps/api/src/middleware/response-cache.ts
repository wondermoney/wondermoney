import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

/**
 * A bounded, in-process cache of JSON response bodies.
 *
 * Every entry holds a whole response body for its time to live, so the number of entries must
 * be bounded by the server, never by what a client sends. Two rules keep it that way:
 *
 * - A route builds its key with `cacheJson`'s `keyOf` from the validated values its handler
 *   reads (or a fixed name when the handler reads none), never from the raw URL, so an unused
 *   or reordered query parameter or another spelling of the path cannot add an entry.
 * - Each cache has an entry cap and a byte cap and evicts the least recently used entry to
 *   stay within both. Expired entries are dropped when read or evicted; there are no timers.
 */

export interface CachedJson {
  body: string;
  expiresAt: number;
}

export interface ResponseCacheLimits {
  /** Total UTF-8 size of the stored bodies. A body larger than this is never stored. */
  maxBytes: number;
  maxEntries: number;
}

export interface ResponseCacheStats {
  bytes: number;
  entries: number;
  hits: number;
  keys: string[];
  maxBytes: number;
  maxEntries: number;
  misses: number;
  name: string;
}

interface Entry extends CachedJson {
  bytes: number;
}

export class ResponseCache {
  private bytes = 0;
  // A Map iterates in insertion order; reads re-insert, so the first key is the least recent.
  private readonly entries = new Map<string, Entry>();
  private hits = 0;
  private misses = 0;

  constructor(
    readonly name: string,
    private readonly limits: ResponseCacheLimits,
  ) {}

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
    this.hits = 0;
    this.misses = 0;
  }

  get(key: string, now = Date.now()): CachedJson | undefined {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (entry) this.remove(key, entry);
      this.misses += 1;
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry;
  }

  /** Stores `body` under `key`; false when the body alone exceeds the byte cap. */
  set(key: string, body: string, ttlMs: number, now = Date.now()): boolean {
    const previous = this.entries.get(key);
    if (previous) this.remove(key, previous);

    const bytes = Buffer.byteLength(body, 'utf8');
    if (bytes > this.limits.maxBytes || this.limits.maxEntries < 1) return false;

    this.entries.set(key, { body, bytes, expiresAt: now + ttlMs });
    this.bytes += bytes;
    for (const [oldestKey, oldest] of this.entries) {
      if (this.entries.size <= this.limits.maxEntries && this.bytes <= this.limits.maxBytes) break;
      this.remove(oldestKey, oldest);
    }
    return true;
  }

  stats(): ResponseCacheStats {
    return {
      bytes: this.bytes,
      entries: this.entries.size,
      hits: this.hits,
      keys: [...this.entries.keys()],
      maxBytes: this.limits.maxBytes,
      maxEntries: this.limits.maxEntries,
      misses: this.misses,
      name: this.name,
    };
  }

  private remove(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.bytes -= entry.bytes;
  }
}

const registry: ResponseCache[] = [];

/** Creates a cache and lists it in `responseCaches()` (the admin cache index reads it). */
export function createResponseCache(name: string, limits: ResponseCacheLimits): ResponseCache {
  const cache = new ResponseCache(name, limits);
  registry.push(cache);
  return cache;
}

export function responseCaches(): readonly ResponseCache[] {
  return registry;
}

/**
 * The cache key for a request, or null to pass it through uncached (for instance when its
 * parameters fail validation, so the handler answers the 400 itself).
 */
export type CacheKeyFn = (req: Request) => null | Promise<null | string> | string;

const shorterTtls = new WeakMap<Response, number>();

/** For a handler whose answer lacks something for now: `cacheJson` keeps it no longer than `ms`. */
export function cacheAtMost(res: Response, ms: number): void {
  shorterTtls.set(res, ms);
}

/**
 * Serves a 2xx JSON response from `cache` under `keyOf(req)` for `ttlMs`, and stores the
 * handler's 2xx `res.json` body on a miss. Error responses are never stored, and a
 * handler can have its answer kept for less time with `cacheAtMost`.
 */
export function cacheJson(cache: ResponseCache, ttlMs: number, keyOf: CacheKeyFn): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = await keyOf(req);
    if (key === null) {
      next();
      return;
    }

    const now = Date.now();
    const hit = cache.get(key, now);
    if (hit) {
      res.set('Cache-Control', `private, max-age=${Math.max(0, Math.floor((hit.expiresAt - now) / 1000))}`);
      res.type('json').send(hit.body);
      return;
    }

    const sendJson = res.json.bind(res);
    res.json = (payload: unknown) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.set('Cache-Control', 'no-store');
        return sendJson(payload);
      }
      const body = JSON.stringify(payload);
      // JSON.stringify(undefined) is undefined: nothing to store, let Express answer as usual.
      if (typeof body !== 'string') return sendJson(payload);
      const keepMs = Math.min(ttlMs, shorterTtls.get(res) ?? ttlMs);
      cache.set(key, body, keepMs);
      res.set('Cache-Control', `private, max-age=${Math.floor(keepMs / 1000)}`);
      return res.type('json').send(body);
    };
    next();
  };
}

/**
 * Keys a request on the values `pick` takes from its parse by `schema`, the schema its handler
 * validates with, prefixed by `route`. A request the schema rejects is not cached (the handler
 * answers the 400 itself).
 */
export function keyFromSchema<T extends z.ZodType>(route: string, schema: T, pick: (parsed: z.output<T>) => unknown[]): CacheKeyFn {
  return async (req) => {
    const parsed = await schema.safeParseAsync(req);
    return parsed.success ? `${route}:${JSON.stringify(pick(parsed.data))}` : null;
  };
}
