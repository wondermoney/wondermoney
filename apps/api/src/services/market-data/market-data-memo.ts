import { loadCompanyReport, type SavedReport } from './company-reports';
import { searchListings } from './listing';
import type { DateRange, DividendEvent, MarketDataProviderId, MarketQuote, SecurityMatch } from './providers/types';
import { marketData, type MarketDataAnswer, type MarketDataRegistry } from './registry';

/**
 * Per-process memos of registry answers the API asks for again and again, so the market-data
 * provider is asked once per symbol rather than once per request:
 *
 * - `symbolListings`: the search for an exact symbol, which gives a quote its listing currency and
 *   the company card its profile. Listings hardly ever change: kept a week when the server's first
 *   search provider gave them, and an hour when it found nothing or a backup provider answered
 *   (its listings can differ: CoinGecko's are exchange `CC` in USD), so the next hour asks again.
 * - `latestQuote`: one quote shared by the requests that want it at the same moment (the quote and
 *   the company card of one asset screen), kept a minute; the routes cache their responses longer.
 * - `dividendsInRange`: the upcoming dividends the portfolio calendar asks for, per symbol and window,
 *   kept 12 hours, so every member and every reload of the calendar does not ask for each holding again.
 *
 * Concurrent callers of one key share a single request. Only answers are kept: a failure (including
 * a not-found) is never stored, so the next caller asks the registry again, with its fallbacks. The
 * answers are public market data, shared by every household, and deeply frozen, so a caller that
 * sorted or edited one in place would throw instead of changing it for everyone. Each memo is
 * bounded in entries and drops its least recently used one; keys are symbols the routes validated
 * or the household holds.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const LISTING_TTL_MS = 7 * DAY;
export const EMPTY_LISTING_TTL_MS = HOUR;
export const QUOTE_TTL_MS = MINUTE;
export const DIVIDENDS_TTL_MS = 12 * HOUR;

interface Entry<T> {
  expiresAt: number;
  value: T;
}

interface Memos {
  dividends: AnswerMemo<MarketDataAnswer<DividendEvent[]>>;
  listings: AnswerMemo<MarketDataAnswer<SecurityMatch[]>>;
  quotes: AnswerMemo<MarketDataAnswer<MarketQuote>>;
  reports: AnswerMemo<SavedReport>;
}

/** A bounded, expiring memo of async answers that shares one in-flight load per key. */
export class AnswerMemo<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: (value: T) => number,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      // A Map iterates in insertion order: re-inserting keeps the least recent first.
      this.entries.delete(key);
      this.entries.set(key, hit);
      return Promise.resolve(hit.value);
    }
    if (hit) this.entries.delete(key);

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = (async () => load())()
      .then((loaded) => {
        const value = deepFreeze(loaded);
        this.store(key, value);
        return value;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  private store(key: string, value: T): void {
    const ttl = this.ttlMs(value);
    if (ttl <= 0 || this.maxEntries < 1) return;
    this.entries.delete(key);
    this.entries.set(key, { expiresAt: Date.now() + ttl, value });
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(oldest);
    }
  }
}

function createMemos(registry: MarketDataRegistry): Memos {
  return {
    dividends: new AnswerMemo(2000, () => DIVIDENDS_TTL_MS),
    listings: new AnswerMemo(1000, (answer) => (answer.value.length > 0 && answer.provider === primarySearchProvider(registry) ? LISTING_TTL_MS : EMPTY_LISTING_TTL_MS)),
    quotes: new AnswerMemo(500, () => QUOTE_TTL_MS),
    // PostgreSQL owns freshness. Only coalesce concurrent requests in this process.
    reports: new AnswerMemo(0, () => 0),
  };
}

/** Freezes `value` and every object and array inside it (answers are plain JSON-like data). */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** The provider a search goes to first on this server: the first set-up one that can search. */
function primarySearchProvider(registry: MarketDataRegistry): MarketDataProviderId | undefined {
  return registry.providers.find((provider) => provider.capabilities.includes('search') && provider.search !== undefined && provider.isConfigured())?.id;
}

// One set per registry: a registry built for other providers (`MARKET_DATA_PROVIDERS` changed)
// starts with empty memos.
let memosByRegistry = new WeakMap<MarketDataRegistry, Memos>();

function memosOf(registry: MarketDataRegistry): Memos {
  let memos = memosByRegistry.get(registry);
  if (!memos) {
    memos = createMemos(registry);
    memosByRegistry.set(registry, memos);
  }
  return memos;
}

/** The registry's search for `symbol` (trimmed and upper-cased), kept for a week (or an hour, above). */
export function symbolListings(symbol: string): Promise<MarketDataAnswer<SecurityMatch[]>> {
  const registry = marketData();
  const key = symbol.trim().toUpperCase();
  return memosOf(registry).listings.get(key, () => searchListings(registry, key));
}

/** The registry's quote for `symbol`, shared by concurrent callers and kept for a minute. */
export function latestQuote(symbol: string): Promise<MarketDataAnswer<MarketQuote>> {
  const registry = marketData();
  return memosOf(registry).quotes.get(symbol, () => registry.quote(symbol));
}

/** The registry's dividends for `symbol` within `range`, kept for 12 hours. */
export function dividendsInRange(symbol: string, range: Required<DateRange>): Promise<MarketDataAnswer<DividendEvent[]>> {
  const registry = marketData();
  return memosOf(registry).dividends.get(`${symbol}\n${range.from}\n${range.to}`, () => registry.dividends(symbol, range));
}

/* Both charts on a ticker page read one report, including on simultaneous first loads. */
export function companyReports(symbol: string): Promise<SavedReport> {
  const registry = marketData();
  const key = symbol.trim().toUpperCase();
  return memosOf(registry).reports.get(key, () => loadCompanyReport(key));
}

/** Forget every memo (tests). */
export function clearMarketDataMemos(): void {
  memosByRegistry = new WeakMap();
}
