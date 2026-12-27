import type { SecurityMatch } from './providers/types';
import type { MarketDataRegistry } from './registry';

function normalize(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

/** The clients pass only the symbol on selection. Preserve the exchange in that value,
 * keeping the existing bare US tickers and crypto pairs. */
export function listingSymbol(row: SecurityMatch): string {
  const code = normalize(row.Code);
  const exchange = normalize(row.Exchange);
  if (!code || !exchange || exchange === 'US' || exchange === 'CC' || code.endsWith(`.${exchange}`)) return code;
  return `${code}.${exchange}`;
}

function splitSymbol(symbol: string) {
  const ticker = normalize(symbol);
  const dot = ticker.lastIndexOf('.');
  return dot > 0 ? { code: ticker.slice(0, dot), exchange: ticker.slice(dot + 1) } : { code: ticker, exchange: undefined };
}

/** A bare symbol can match more than one exchange. A qualified one must match both fields. */
export function findListing(results: SecurityMatch[], symbol: string): SecurityMatch | undefined {
  const matches = matchingListings(results, symbol);
  // Prefer the US listing for bare tickers regardless of the order of the matches.
  return matches.find((row) => normalize(row.Exchange) === 'US') ?? matches[0];
}

export function matchingListings(results: SecurityMatch[], symbol: string): SecurityMatch[] {
  const { code, exchange } = splitSymbol(symbol);
  return results.filter((row) => {
    const rowCode = normalize(row.Code);
    if (!exchange) return rowCode === code;
    return normalize(row.Exchange) === exchange && (rowCode === code || rowCode === `${code}.${exchange}`);
  });
}

/** Search takes the exchange as a filter, whereas pricing takes CODE.EXCHANGE. */
export function searchListings(registry: MarketDataRegistry, symbol: string) {
  const { code, exchange } = splitSymbol(symbol);
  return registry.search(code, exchange);
}
