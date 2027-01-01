import api from "../api";
import type { Ticker } from "./useTickerSearch";

/** A listing the server has already, with what identifies it. */
export interface KnownTicker extends Ticker {
  financialAssetId: number;
  isin?: string;
}

interface KnownTickerResponseDto {
  results: {
    currency: string | null;
    exchange: string | null;
    financialAssetId: number;
    isin: string | null;
    name: string | null;
    symbol: string;
  }[];
}

// What the API takes as a ticker. Anything else is no ticker, so there is nothing to ask.
const TICKER = /^[A-Z0-9][\w.:\-/]{0,19}$/i;

/**
 * The listings of a typed ticker among the assets the server has: what a server without market
 * data can show instead of search results.
 */
export async function getKnownTicker(typed: string): Promise<KnownTicker[]> {
  const symbol = typed.trim();
  if (!TICKER.test(symbol)) return [];
  const { data } = await api.get<KnownTickerResponseDto>(
    "/v1/financial-markets/ticker/known",
    { params: { symbol } },
  );
  return data.results.map((result) => ({
    currency: result.currency ?? "",
    exchange: result.exchange ?? "",
    financialAssetId: result.financialAssetId,
    isin: result.isin ?? undefined,
    name: result.name ?? "",
    symbol: result.symbol,
  }));
}
