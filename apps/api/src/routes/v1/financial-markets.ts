import express from 'express';

import {
  getCompanyInformation,
  getEarnings,
  getFinancials,
  getFundamentals,
  getHistoricalDividend,
  getHistoricalPrice,
  getKnownTicker,
  getNews,
  getQuote,
  searchTicker,
} from '@controller/financial-markets';
import { addToWatchlist, getWatchlist, removeFromWatchlist } from '@controller/watchlist';
import { marketDataRateLimit } from '@middleware/rate-limit';
import { cacheJson, createResponseCache, keyFromSchema } from '@middleware/response-cache';
import {
  getCompanyInfoRequestSchema,
  getHistoricalDividendRequestSchema,
  getHistoricalPriceRequestSchema,
  getQuoteRequestSchema,
  searchTickerRequestSchema,
} from '@validators/financial-markets';

const router = express.Router();
// Vendor-cost budget for the routes that can reach EODHD, and for the ticker lookup that takes
// the search's place on a server without a provider. The shared helper keys on the
// verified better-auth user (falling back to IP), never on one shared 'anonymous' bucket.
const marketDataLimiter = marketDataRateLimit();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * One in-process cache for every market-data route, shared by all households (the answers
 * are public market data). Only 2xx responses are stored, so a provider failure (rate limit,
 * timeout, bad key) is never replayed for the route's TTL. Each key is the route plus the
 * validated values its handler reads, so a parameter the handler ignores never adds an entry;
 * the caps bound what distinct tickers and search terms can hold.
 */
export const MARKET_DATA_CACHE_LIMITS = { maxBytes: 32 * 1024 * 1024, maxEntries: 500 };
const marketCache = createResponseCache('market-data', MARKET_DATA_CACHE_LIMITS);

const byTicker = (route: string, schema: typeof getQuoteRequestSchema) => keyFromSchema(route, schema, ({ params }) => [params.ticker]);

const searchKey = keyFromSchema('search', searchTickerRequestSchema, ({ query }) => [query.searchTerm]);
const historicalPriceKey = keyFromSchema('historical-price', getHistoricalPriceRequestSchema, ({ params, query }) => [
  params.ticker,
  query.from ?? null,
  query.to ?? null,
  query.includeDividends,
]);

// Watchlist is per-user data — never cached. Auth/tenant/demo-guard/subscription are
// already applied to this router at its mount in app.ts.
router.get('/watchlist', getWatchlist);
router.put('/watchlist/:symbol', addToWatchlist);
router.delete('/watchlist/:symbol', removeFromWatchlist);

router.get('/ticker/search', marketDataLimiter, cacheJson(marketCache, 3 * DAY, searchKey), searchTicker);
router.get('/ticker/known', marketDataLimiter, getKnownTicker);
// 1 hour — matches the /quote cache below. This endpoint's DTO carries a
// real-time-quote-derived price/changePercentage snapshot alongside the
// company profile, so a longer TTL than /quote would let the two surfaces
// (Explorer, which reads this endpoint, and Watchlist, which reads /quote)
// drift apart for up to a day at a time.
router.get('/ticker/:ticker/info', marketDataLimiter, cacheJson(marketCache, HOUR, byTicker('info', getCompanyInfoRequestSchema)), getCompanyInformation);
router.get('/ticker/:ticker/historical-price', marketDataLimiter, cacheJson(marketCache, 12 * HOUR, historicalPriceKey), getHistoricalPrice);
router.get('/ticker/:ticker/historical-dividend', marketDataLimiter, cacheJson(marketCache, 3 * DAY, byTicker('historical-dividend', getHistoricalDividendRequestSchema)), getHistoricalDividend);
router.get('/ticker/:ticker/quote', marketDataLimiter, cacheJson(marketCache, HOUR, byTicker('quote', getQuoteRequestSchema)), getQuote);
// Both read the same per-symbol cache in companyReports.
router.get('/ticker/:ticker/financials', marketDataLimiter, getFinancials);
router.get('/ticker/:ticker/earnings', marketDataLimiter, getEarnings);
router.get('/ticker/:ticker/fundamentals', marketDataLimiter, getFundamentals);
router.get('/ticker/:ticker/news', marketDataLimiter, getNews);
// No screener route: EODHD serves `/screener` only on the "All World Extended"
// tier and up, and the `eodhd` client folds that 403 into `auth_error`, which
// would surface as a 500 "credentials are invalid" and page Sentry.

export default router;
