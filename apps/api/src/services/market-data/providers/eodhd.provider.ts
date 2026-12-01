import type { EodhdTypes } from '@wondermoney/shared';

import eodhd from '../eodhd.service';

import type { MarketDataProvider } from './types';

/**
 * EODHD, the default provider: every call goes to the same lazily built `@wondermoney/shared`
 * client as before the registry, with the same arguments, and its answer comes back untouched.
 * Without `EODHD_API_KEY` each call throws `feature_disabled`, which the registry reads as "not
 * set up here" and moves on.
 *
 * It covers every symbol: EODHD answers for an exchange it does not list with a 404, which the
 * registry treats like any other failure. A caret index symbol (`^GSPC`, the form benchmarks use)
 * becomes EODHD's `.INDX` suffix (`GSPC.INDX`).
 */
export function createEodhdProvider(): MarketDataProvider {
  // The detail page asks several routes for sections of this same provider payload.
  // Coalesce those reads, and keep only successful data for at most an hour.
  const cached = new Map<string, { data: EodhdTypes.FundamentalsData; expiresAt: number }>();
  const pending = new Map<string, Promise<EodhdTypes.FundamentalsData>>();
  const fundamentals = async (symbol: string): Promise<EodhdTypes.FundamentalsData> => {
    const key = eodhdIndexSymbol(symbol).toUpperCase();
    const saved = cached.get(key);
    if (saved && saved.expiresAt > Date.now()) return saved.data;
    cached.delete(key);
    const active = pending.get(key);
    if (active) return active;
    const request = eodhd
      .getFundamentals(key, {
        filter: 'General,Highlights,Valuation,SharesStats,Technicals,Earnings,Financials::Income_Statement',
      })
      .then((data) => {
        if (hasFundamentals(data)) {
          if (cached.size >= 128) {
            const oldest = cached.keys().next().value;
            if (oldest !== undefined) cached.delete(oldest);
          }
          cached.set(key, { data, expiresAt: Date.now() + 60 * 60 * 1000 });
        }
        return data;
      })
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
  return {
    capabilities: ['search', 'quote', 'dailyHistory', 'dividends', 'splits', 'fundamentals'],
    covers: () => true,
    dailyHistory: (symbol, range) => eodhd.getEndOfDayPrices(eodhdIndexSymbol(symbol), range),
    dividends: (symbol, range) => (range ? eodhd.getDividends(symbol, range) : eodhd.getDividends(symbol)),
    fundamentals,
    id: 'eodhd',
    isConfigured: () => Boolean(process.env['EODHD_API_KEY']?.trim()),
    label: 'EODHD',
    quote: (symbol) => eodhd.getQuote(symbol),
    search: (query) => eodhd.search(query),
    splits: (symbol, range) => (range ? eodhd.getSplits(symbol, range) : eodhd.getSplits(symbol)),
  };
}

function eodhdIndexSymbol(symbol: string): string {
  return symbol.startsWith('^') ? `${symbol.slice(1)}.INDX` : symbol;
}

function hasFundamentals(value: unknown): value is EodhdTypes.FundamentalsData {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
}
